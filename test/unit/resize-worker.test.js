const assert = require('node:assert');
const EventEmitter = require('node:events');
const amqp = require('amqplib');
const Jimp = require('jimp');
const Instant = require('../../src/features/instants/model');
const {startResizeWorker} = require('../../src/features/instants/resize-worker');

const id = '5dd032b0d54554007a3ed2e6';
const job = {id, uploadedPath: 'src/uploads/photo.jpg', filename: 'photo.jpg'};

function delivery(redelivered = false, payload = JSON.stringify(job)) {
  return {fields: {redelivered}, content: Buffer.from(payload)};
}

const originalConnect = amqp.connect;
const originalRead = Jimp.read;
const originalExists = Instant.exists;
const originalUpdateOne = Instant.updateOne;
const originalLogError = console.error;

describe('resize consumer', function() {
  let consume;
  let stop;
  let closeBrokerConnection;
  let onSubscribe;
  let instant;
  let events;
  let settlements;
  let writeError;
  let writeGate;
  let updateError;

  beforeEach(async function() {
    instant = {_id: id, status: 'Pending'};
    events = [];
    settlements = [];
    writeError = null;
    writeGate = null;
    updateError = null;
    onSubscribe = null;

    amqp.connect = async() => {
      const channel = Object.assign(new EventEmitter(), {
        assertQueue: async() => {},
        prefetch: async count => events.push(`prefetch ${count}`),
        consume: async(queue, callback) => {
          events.push(`consume ${queue}`);
          consume = callback;
          if (onSubscribe) onSubscribe();
          return {consumerTag: 'resize-consumer'};
        },
        cancel: async tag => events.push(`cancel ${tag}`),
        ack: msg => settlements.push({msg, type: 'ack', status: instant.status}),
        nack: (msg, allUpTo, requeue) => {
          settlements.push({msg, type: 'nack', allUpTo, requeue, status: instant.status});
        },
      });
      const connection = new EventEmitter();
      function disconnect() {
        channel.emit('close');
        connection.emit('close');
      }
      closeBrokerConnection = disconnect;
      connection.createChannel = async() => channel;
      connection.close = async() => {
        events.push('close connection');
        disconnect();
      };
      return connection;
    };

    Instant.exists = async filter => instant._id === filter._id && instant.status === filter.status;
    Instant.updateOne = async(filter, update) => {
      if (updateError) throw updateError;
      await new Promise(resolve => setImmediate(resolve));
      if (instant._id === filter._id && instant.status === filter.status) {
        Object.assign(instant, update.$set);
      }
    };
    Jimp.read = async() => ({
      bitmap: {width: 280, height: 210},
      resize(width, height) {
        this.bitmap = {width, height};
        return this;
      },
      async writeAsync() {
        events.push('write thumbnail');
        if (writeError) throw writeError;
        await writeGate;
      },
    });
    console.error = () => {};

    const consumer = startResizeWorker('amqp://test', 'resize', 'http://example.test');
    stop = consumer.stop;
    await consumer.ready;
  });

  afterEach(async function() {
    await stop();
    amqp.connect = originalConnect;
    Jimp.read = originalRead;
    Instant.exists = originalExists;
    Instant.updateOne = originalUpdateOne;
    console.error = originalLogError;
  });

  it('sets prefetch before subscribing and acknowledges after saving Done', async function() {
    const msg = delivery();
    await consume(msg);

    assert.deepStrictEqual(events, ['prefetch 1', 'consume resize', 'write thumbnail']);
    assert.deepStrictEqual(settlements, [{msg, type: 'ack', status: 'Done'}]);
    assert.deepStrictEqual(instant, {
      _id: id,
      status: 'Done',
      url: 'http://example.test/photos/photo.jpg',
      width: 140,
      height: 105,
    });
  });

  it('stores the PNG thumbnail URL for a GIF original', async function() {
    const gifJob = {...job, filename: 'photo.gif', uploadedPath: 'src/uploads/photo.gif'};
    const msg = delivery(false, JSON.stringify(gifJob));
    await consume(msg);

    assert.strictEqual(instant.url, 'http://example.test/photos/photo.gif.png');
    assert.deepStrictEqual(settlements, [{msg, type: 'ack', status: 'Done'}]);
  });

  it('requeues the first write failure and can complete on redelivery', async function() {
    writeError = new Error('Temporary write error');
    const first = delivery();
    await consume(first);

    writeError = null;
    const retry = delivery(true);
    await consume(retry);

    assert.deepStrictEqual(settlements, [
      {msg: first, type: 'nack', allUpTo: false, requeue: true, status: 'Pending'},
      {msg: retry, type: 'ack', status: 'Done'},
    ]);
  });

  it('saves Failed before rejecting an exhausted delivery', async function() {
    writeError = new Error('Invalid image');
    const msg = delivery(true);
    await consume(msg);

    assert.deepStrictEqual(settlements, [
      {msg, type: 'nack', allUpTo: false, requeue: false, status: 'Failed'},
    ]);
    assert.deepStrictEqual(instant, {_id: id, status: 'Failed'});
  });

  it('acknowledges a completed job without rewriting its thumbnail', async function() {
    instant.status = 'Done';
    const msg = delivery(true);
    await consume(msg);

    assert.deepStrictEqual(events, ['prefetch 1', 'consume resize']);
    assert.deepStrictEqual(settlements, [{msg, type: 'ack', status: 'Done'}]);
  });

  it('preserves Done when a concurrent delivery finishes before the failure is recorded', async function() {
    Jimp.read = async() => {
      instant.status = 'Done';
      throw new Error('Could not read the file');
    };
    const msg = delivery(true);
    await consume(msg);

    assert.deepStrictEqual(settlements, [
      {msg, type: 'nack', allUpTo: false, requeue: false, status: 'Done'},
    ]);
  });

  it('requeues an exhausted delivery if MongoDB cannot record Failed', async function() {
    this.timeout(4000);
    writeError = new Error('Invalid image');
    updateError = new Error('MongoDB unavailable');
    const msg = delivery(true);
    const processing = consume(msg);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepStrictEqual(settlements, []);
    await processing;

    assert.deepStrictEqual(settlements, [
      {msg, type: 'nack', allUpTo: false, requeue: true, status: 'Pending'},
    ]);
  });

  it('can finish on redelivery after MongoDB temporarily fails to record Done', async function() {
    this.timeout(4000);
    updateError = new Error('MongoDB unavailable');
    const first = delivery();
    await consume(first);

    updateError = null;
    const retry = delivery(true);
    await consume(retry);

    assert.deepStrictEqual(settlements, [
      {msg: first, type: 'nack', allUpTo: false, requeue: true, status: 'Pending'},
      {msg: retry, type: 'ack', status: 'Done'},
    ]);
  });

  it('rejects invalid payloads without retrying and handles consumer cancellation', async function() {
    const malformed = delivery(false, '{');
    const incomplete = delivery(false, JSON.stringify({id}));
    await consume(malformed);
    await consume(incomplete);
    await consume(null);

    assert.deepStrictEqual(events, ['prefetch 1', 'consume resize', 'close connection']);
    assert.deepStrictEqual(settlements, [
      {msg: malformed, type: 'nack', allUpTo: false, requeue: false, status: 'Pending'},
      {msg: incomplete, type: 'nack', allUpTo: false, requeue: false, status: 'Pending'},
    ]);
  });

  it('subscribes again after RabbitMQ closes the connection', async function() {
    this.timeout(8000);
    const subscribed = new Promise(resolve => { onSubscribe = resolve; });
    closeBrokerConnection();
    await subscribed;

    assert.deepStrictEqual(events, ['prefetch 1', 'consume resize', 'prefetch 1', 'consume resize']);
    const msg = delivery();
    await consume(msg);
    assert.deepStrictEqual(settlements, [{msg, type: 'ack', status: 'Done'}]);
  });

  it('cancels the subscription and waits for an active job before closing', async function() {
    let finishWrite;
    writeGate = new Promise(resolve => { finishWrite = resolve; });
    const msg = delivery();
    const active = consume(msg);
    await new Promise(resolve => setImmediate(resolve));

    const stopping = stop();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepStrictEqual(events, ['prefetch 1', 'consume resize', 'write thumbnail', 'cancel resize-consumer']);
    assert.deepStrictEqual(settlements, []);

    finishWrite();
    await Promise.all([active, stopping]);
    assert.deepStrictEqual(settlements, [{msg, type: 'ack', status: 'Done'}]);
    assert.strictEqual(events[events.length - 1], 'close connection');
  });
});
