const assert = require('node:assert');
const EventEmitter = require('node:events');
const amqp = require('amqplib');
const createResizeJobPublisher = require('../../src/infrastructure/rabbitmq/resize-job-publisher');

const originalConnect = amqp.connect;
const queueName = 'resize';
const job = {id: 'instant-1', filename: 'photo.jpg', uploadedPath: 'src/uploads/photo.jpg'};

function waitForPublishes() {
  return new Promise(resolve => setImmediate(resolve));
}

describe('resize publisher', function() {
  let connections;
  let publish;
  let close;

  beforeEach(function() {
    connections = [];
    amqp.connect = async() => {
      const channel = new EventEmitter();
      const connection = new EventEmitter();
      const broker = {connection, channel, declarations: [], messages: [], closeCalls: 0};

      channel.assertQueue = async(name, options) => {
        broker.declarations.push({name, options});
      };
      channel.sendToQueue = (name, content, options, confirm) => {
        broker.messages.push({name, content, options, confirm});
        return false;
      };
      connection.createConfirmChannel = async() => channel;
      connection.close = async() => {
        broker.closeCalls++;
        channel.emit('close');
        connection.emit('close');
      };

      connections.push(broker);
      return connection;
    };
    const publisher = createResizeJobPublisher('amqp://test', queueName);
    publish = publisher.publish;
    close = publisher.close;
  });

  afterEach(async function() {
    await close();
    amqp.connect = originalConnect;
  });

  it('shares one channel across concurrent publishes and waits for each confirmation', async function() {
    const confirmed = [];
    const first = publish(job).then(() => confirmed.push('first'));
    const secondJob = {...job, id: 'instant-2'};
    const second = publish(secondJob).then(() => confirmed.push('second'));
    await waitForPublishes();

    assert.strictEqual(connections.length, 1);
    const {declarations, messages} = connections[0];
    assert.deepStrictEqual(declarations, [{name: queueName, options: {durable: true}}]);
    assert.deepStrictEqual(messages.map(({name}) => name), [queueName, queueName]);
    assert.deepStrictEqual(messages.map(({content}) => JSON.parse(content)), [job, secondJob]);
    assert(messages.every(({options}) => options.mandatory && options.persistent));
    assert.notStrictEqual(messages[0].options.messageId, messages[1].options.messageId);
    assert.deepStrictEqual(confirmed, []);

    messages[1].confirm(null);
    await second;
    assert.deepStrictEqual(confirmed, ['second']);
    messages[0].confirm(null);
    await first;
    assert.deepStrictEqual(confirmed, ['second', 'first']);
  });

  it('rejects a negative broker confirmation without reopening a healthy channel', async function() {
    const failed = assert.rejects(publish(job), /message nacked/);
    await waitForPublishes();
    connections[0].messages[0].confirm(new Error('message nacked'));
    await failed;

    const next = publish(job);
    await waitForPublishes();
    connections[0].messages[1].confirm(null);
    await next;
    assert.strictEqual(connections.length, 1);
  });

  it('rejects an unroutable message even when it receives a confirmation', async function() {
    const failed = assert.rejects(publish(job), /could not be routed/);
    const sent = publish(job);
    await waitForPublishes();

    const {channel, declarations, messages} = connections[0];
    channel.emit('return', {properties: {messageId: messages[0].options.messageId}});
    messages[0].confirm(null);
    messages[1].confirm(null);
    await Promise.all([failed, sent]);

    const next = publish(job);
    await waitForPublishes();
    assert.strictEqual(declarations.length, 2);
    messages[2].confirm(null);
    await next;
  });

  it('rejects outstanding publishes on channel close and reconnects on the next job', async function() {
    const first = assert.rejects(publish(job), /channel closed/);
    const second = assert.rejects(publish(job), /channel closed/);
    await waitForPublishes();
    connections[0].channel.emit('close');
    await Promise.all([first, second]);

    const next = publish(job);
    await waitForPublishes();
    assert.strictEqual(connections[0].closeCalls, 1);
    assert.strictEqual(connections.length, 2);
    connections[1].messages[0].confirm(null);
    await next;
  });

  it('lets later requests reopen the publisher after a shared connection failure', async function() {
    const connect = amqp.connect;
    let attempts = 0;
    amqp.connect = async(url) => {
      attempts++;
      if (attempts === 1) throw new Error('Broker offline');
      return connect(url);
    };
    await Promise.all([
      assert.rejects(publish(job), /Broker offline/),
      assert.rejects(publish(job), /Broker offline/),
    ]);
    assert.strictEqual(attempts, 1);

    const next = publish(job);
    await waitForPublishes();
    connections[0].messages[0].confirm(null);
    await next;
    assert.strictEqual(attempts, 2);
  });

  it('closes the live channel and rejects future publishes', async function() {
    const publishing = assert.rejects(publish(job), /channel closed/);
    await waitForPublishes();
    await close();
    await publishing;

    await assert.rejects(publish(job), /publisher is closed/);
    assert.strictEqual(connections.length, 1);
    assert.strictEqual(connections[0].closeCalls, 1);
  });
});
