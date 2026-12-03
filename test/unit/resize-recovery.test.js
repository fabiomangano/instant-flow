const assert = require('node:assert');
const Instant = require('../../src/features/instants/model');
const createResizeJobs = require('../../src/features/instants/resize-jobs');

const originalCreate = Instant.create;
const originalFindOneAndUpdate = Instant.findOneAndUpdate;
const originalUpdateOne = Instant.updateOne;
const originalLogError = console.error;

const upload = {
  name: 'Photo',
  createdBy: 'Test',
  uploaded: 'http://example.test/photos-original/photo-100.jpg',
};

describe('resize job recovery', function() {
  let records;
  let published;
  let resizeJobs;
  let publish;

  function storeInstant(data) {
    const instant = new Instant({...upload, ...data});
    records.push(instant.toObject());
    return instant;
  }

  beforeEach(function() {
    records = [];
    published = [];
    publish = async() => {};
    resizeJobs = createResizeJobs(async(job) => {
      published.push(job);
      await publish(job);
    });

    Instant.create = async data => storeInstant(data);
    Instant.findOneAndUpdate = (filter, update) => ({
      select(fields) {
        assert.strictEqual(fields, '+uploadFilename');
        return this;
      },
      async lean() {
        const [legacy, expired] = filter.$or;
        const record = records.find(instant => instant.status === filter.status && (
          (legacy.resizePublishAt.$exists === false && instant.resizePublishAt === undefined) ||
          (instant.resizePublishAt instanceof Date && instant.resizePublishAt <= expired.resizePublishAt.$lte)
        ));
        if (!record) return null;

        const claimed = {...record};
        Object.assign(record, update.$set);
        return claimed;
      },
    });
    Instant.updateOne = async(filter, update) => {
      const record = records.find(instant => instant._id.equals(filter._id) &&
        Number(instant.resizePublishAt) === Number(filter.resizePublishAt) &&
        (!filter.status || instant.status === filter.status));
      if (record) Object.assign(record, update.$set);
    };
    console.error = () => {};
  });

  afterEach(function() {
    Instant.create = originalCreate;
    Instant.findOneAndUpdate = originalFindOneAndUpdate;
    Instant.updateOne = originalUpdateOne;
    console.error = originalLogError;
  });

  it('saves recovery data before publishing and hides it from the API response', async function() {
    publish = async() => {
      assert(records[0].resizePublishAt > new Date());
      assert.strictEqual(records[0].uploadFilename, 'photo-100.jpg');
    };
    const saved = await resizeJobs.saveAndPublish({...upload, uploadFilename: 'photo-100.jpg'});

    assert.deepStrictEqual(published, [{
      id: saved.id,
      filename: 'photo-100.jpg',
      uploadedPath: 'src/uploads/photo-100.jpg',
    }]);
    assert.strictEqual(records[0].resizePublishAt, null);
    const response = saved.toJSON();
    assert.strictEqual(response.uploaded, upload.uploaded);
    assert.strictEqual(response.status, 'Pending');
    assert.strictEqual(response.uploadFilename, undefined);
    assert.strictEqual(response.resizePublishAt, undefined);
  });

  it('recovers an upload after a publish failure and skips it once confirmed', async function() {
    publish = async() => { throw new Error('Broker offline'); };
    await assert.rejects(resizeJobs.saveAndPublish({...upload, uploadFilename: 'photo-100.jpg'}), /Broker offline/);
    const [record] = records;
    assert.strictEqual(record.status, 'Pending');

    const recovered = [];
    const restarted = createResizeJobs(async(job) => recovered.push(job));
    await restarted.recoverPending();
    assert.deepStrictEqual(recovered, []);

    record.resizePublishAt = new Date(0);
    await restarted.recoverPending();
    await restarted.recoverPending();
    assert.deepStrictEqual(recovered, published);
    assert.strictEqual(record.resizePublishAt, null);
  });

  it('keeps an acknowledged job recoverable if saving the confirmation fails', async function() {
    const updateOne = Instant.updateOne;
    Instant.updateOne = async() => { throw new Error('MongoDB unavailable'); };
    const saved = await resizeJobs.saveAndPublish({...upload, uploadFilename: 'photo-100.jpg'});
    const [record] = records;
    assert.strictEqual(published[0].id, saved.id);
    assert(record.resizePublishAt > new Date());

    Instant.updateOne = updateOne;
    record.resizePublishAt = new Date(0);
    await resizeJobs.recoverPending();
    assert.deepStrictEqual(published[1], published[0]);
    assert.strictEqual(record.resizePublishAt, null);
  });

  it('recovers only pending legacy uploads and handles an unusable legacy URL', async function() {
    storeInstant({status: 'Done'});
    storeInstant({status: 'Failed'});
    storeInstant({uploaded: 'https://example.test/photos-original/not-an-upload.jpg'});
    const legacy = storeInstant({uploaded: 'http://example.test/site/photos-original/photo-200.JPG?key=1'});

    await resizeJobs.recoverPending();

    assert.deepStrictEqual(published, [{
      id: legacy.id,
      filename: 'photo-200.JPG',
      uploadedPath: 'src/uploads/photo-200.JPG',
    }]);
    assert.deepStrictEqual(records.map(instant => instant.status), ['Done', 'Failed', 'Failed', 'Pending']);
    assert.strictEqual(records[3].resizePublishAt, null);
  });

  it('allows only one recovery attempt while the lease is active', async function() {
    storeInstant({});
    let confirm;
    publish = () => new Promise(resolve => { confirm = resolve; });
    const recovery = resizeJobs.recoverPending();
    await new Promise(resolve => setImmediate(resolve));

    await resizeJobs.recoverPending();
    assert.strictEqual(published.length, 1);
    confirm();
    await recovery;
    assert.strictEqual(records[0].resizePublishAt, null);
  });

  it('leaves a newer claim intact when a previous publisher receives a late confirmation', async function() {
    storeInstant({resizePublishAt: new Date(0)});
    const confirmations = [];
    publish = () => new Promise(resolve => confirmations.push(resolve));
    const first = resizeJobs.recoverPending();
    await new Promise(resolve => setImmediate(resolve));

    const [record] = records;
    const firstLease = record.resizePublishAt.getTime();
    // Let the first lease expire and claim again with a distinct clock value.
    record.resizePublishAt = new Date(0);
    await new Promise(resolve => setTimeout(resolve, 5));
    const second = resizeJobs.recoverPending();
    await new Promise(resolve => setImmediate(resolve));
    const currentLease = record.resizePublishAt.getTime();
    assert(currentLease > firstLease);

    confirmations[0]();
    await first;
    assert.strictEqual(record.resizePublishAt.getTime(), currentLease);
    confirmations[1]();
    await second;
    assert.strictEqual(record.resizePublishAt, null);
  });

  it('waits for the active publication on shutdown without claiming another job', async function() {
    storeInstant({});
    storeInstant({});
    let confirm;
    publish = () => new Promise(resolve => { confirm = resolve; });
    Object.defineProperty(Instant.db, 'readyState', {configurable: true, value: 1});
    const stop = resizeJobs.startRecovery();

    try {
      await new Promise(resolve => setImmediate(resolve));
      let drained = false;
      const stopping = stop().then(() => { drained = true; });
      await new Promise(resolve => setImmediate(resolve));
      assert.strictEqual(drained, false);

      confirm();
      await stopping;
      assert.strictEqual(published.length, 1);
      assert.strictEqual(records[0].resizePublishAt, null);
      assert.strictEqual(records[1].resizePublishAt, undefined);
    } finally {
      if (confirm) confirm();
      await stop();
      delete Instant.db.readyState;
    }
  });
});
