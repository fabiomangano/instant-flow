const path = require('path');
const {URL} = require('url');
const Instant = require('../models/instant');
const {INSTANT_STATUS, PUBLIC_ORIGINAL_PHOTO_FOLDER, UPLOADS_FOLDER} = require('../config');

const PUBLISH_LEASE_MS = 60 * 1000;
const RECOVERY_INTERVAL_MS = 10 * 1000;
const RECOVERY_BATCH_SIZE = 25;

function legacyUploadFilename(uploaded) {
  try {
    const {pathname} = new URL(uploaded, 'http://localhost');
    const {base: filename, dir} = path.posix.parse(pathname);
    if (path.posix.basename(dir) === PUBLIC_ORIGINAL_PHOTO_FOLDER &&
        /^photo-\d+\.(jpe?g|png|gif)$/i.test(filename)) {
      return filename;
    }
  } catch (err) {
    return undefined;
  }
}

function createResizeJobs(publishResizeJob) {
  async function publishClaimedJob(instant, leaseUntil) {
    const filter = {_id: instant._id, resizePublishAt: leaseUntil};
    const filename = instant.uploadFilename || legacyUploadFilename(instant.uploaded);
    if (!filename) {
      await Instant.updateOne({...filter, status: INSTANT_STATUS.PENDING}, {
        $set: {status: INSTANT_STATUS.FAILED},
      });
      console.error(`Could not recover upload filename for instant ${instant._id}`);
      return;
    }

    await publishResizeJob({
      id: String(instant._id),
      filename,
      uploadedPath: path.join('src', UPLOADS_FOLDER, filename),
    });

    try {
      await Instant.updateOne(filter, {$set: {resizePublishAt: null}});
    } catch (err) {
      console.error(`Could not record resize publication for instant ${instant._id}`, err);
    }
  }

  async function saveAndPublish(data) {
    const leaseUntil = new Date(Date.now() + PUBLISH_LEASE_MS);
    const instant = await Instant.create({...data, resizePublishAt: leaseUntil});
    await publishClaimedJob(instant, leaseUntil);
    return instant;
  }

  async function recoverPending(shouldStop = () => false) {
    for (let count = 0; count < RECOVERY_BATCH_SIZE && !shouldStop(); count++) {
      const now = new Date();
      const leaseUntil = new Date(now.getTime() + PUBLISH_LEASE_MS);
      // Missing means a legacy upload. Null means RabbitMQ confirmed publication.
      const instant = await Instant.findOneAndUpdate({
        status: INSTANT_STATUS.PENDING,
        $or: [
          {resizePublishAt: {$exists: false}},
          {resizePublishAt: {$lte: now}},
        ],
      }, {$set: {resizePublishAt: leaseUntil}}, {
        sort: {resizePublishAt: 1, _id: 1},
        useFindAndModify: false,
      }).select('+uploadFilename').lean();
      if (!instant) return;

      await publishClaimedJob(instant, leaseUntil);
    }
  }

  function startRecovery() {
    let timer;
    let stopped = false;
    let active = recover();

    async function recover() {
      try {
        if (Instant.db.readyState === 1) await recoverPending(() => stopped);
      } catch (err) {
        console.error('Could not recover pending resize jobs', err);
      }

      if (!stopped) {
        timer = setTimeout(() => { active = recover(); }, RECOVERY_INTERVAL_MS).unref();
      }
    }

    return async function stopRecovery() {
      stopped = true;
      clearTimeout(timer);
      await active;
    };
  }

  return {saveAndPublish, recoverPending, startRecovery};
}

module.exports = createResizeJobs;
