const createConnection = require('./connection');
const Instant = require('../models/instant');
const {
  PUBLIC_PHOTO_FOLDER,
  INSTANT_STATUS,
  DEFAULT_RESIZED_WIDTH,
  DEFAULT_RESIZED_HEIGHT,
} = require('../config');
const {
  resizeImage,
} = require('../utils');

const STATUS_RETRY_DELAY_MS = 1000;
const RECONNECT_DELAY_MS = 5000;

function parseResizeJob(msg) {
  const {id, uploadedPath, filename} = JSON.parse(msg.content.toString());
  if (
    typeof id !== 'string' || !/^[a-f0-9]{24}$/i.test(id) ||
    typeof uploadedPath !== 'string' || !uploadedPath ||
    typeof filename !== 'string' || !filename
  ) {
    throw new Error('Invalid resize job payload');
  }
  return {id, uploadedPath, filename};
}

async function resizePendingInstant({id, uploadedPath, filename}, serverUrl, redelivered) {
  const pendingInstant = {_id: id, status: INSTANT_STATUS.PENDING};
  if (!await Instant.exists(pendingInstant)) return {ack: true};

  let thumbnailFilename;
  try {
    thumbnailFilename = await resizeImage({uploadedPath, filename});
  } catch (err) {
    console.error(`Could not resize photo for instant ${id}`, err);
    if (!redelivered) return {ack: false, requeue: true};

    await Instant.updateOne(pendingInstant, {$set: {status: INSTANT_STATUS.FAILED}});
    return {ack: false, requeue: false};
  }

  await Instant.updateOne(pendingInstant, {
    $set: {
      url: `${serverUrl}/${PUBLIC_PHOTO_FOLDER}/${thumbnailFilename}`,
      status: INSTANT_STATUS.DONE,
      height: DEFAULT_RESIZED_HEIGHT,
      width: DEFAULT_RESIZED_WIDTH,
    },
  });
  return {ack: true};
}

function createResizeConsumer(serverUrl, channel) {
  return async function consumeResizeJob(msg) {
    let job;
    try {
      job = parseResizeJob(msg);
    } catch (err) {
      console.error('Rejecting invalid resize job', err);
      channel.nack(msg, false, false);
      return;
    }

    let outcome;
    try {
      outcome = await resizePendingInstant(job, serverUrl, msg.fields.redelivered);
    } catch (err) {
      console.error(`Could not access resize status for instant ${job.id}`, err);
      await new Promise(resolve => setTimeout(resolve, STATUS_RETRY_DELAY_MS));
      channel.nack(msg, false, true);
      return;
    }

    if (outcome.ack) {
      channel.ack(msg);
    } else {
      channel.nack(msg, false, outcome.requeue);
    }
  };
}

function run(url, queueName, serverUrl) {
  let stopped = false;
  let timer;
  let closeConnection;

  async function connect() {
    let reconnectScheduled = false;
    let connection;

    function reconnect() {
      if (stopped || reconnectScheduled) return;
      reconnectScheduled = true;
      timer = setTimeout(connect, RECONNECT_DELAY_MS).unref();
    }

    try {
      connection = await createConnection(url, queueName, reconnect);
      const {channel, close} = connection;
      if (stopped) {
        await close();
        return;
      }

      closeConnection = close;
      await channel.prefetch(1);
      const consumeResizeJob = createResizeConsumer(serverUrl, channel);
      await channel.consume(queueName, msg => {
        if (!msg) {
          reconnect();
          return close();
        }
        return consumeResizeJob(msg).catch(err => {
          console.error('Could not settle resize job delivery', err);
        });
      });
    } catch (err) {
      if (connection) connection.close();
      if (stopped) return;
      console.error('Could not start resize consumer', err);
      reconnect();
    }
  }

  connect();
  return async function stop() {
    stopped = true;
    clearTimeout(timer);
    if (closeConnection) await closeConnection();
  };
}

module.exports = {
  run,
};
