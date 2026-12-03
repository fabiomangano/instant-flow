const assert = require('node:assert');
const EventEmitter = require('node:events');
const express = require('express');
const mongo = require('../../src/infrastructure/mongo');
const resizeWorker = require('../../src/features/instants/resize-worker');
const startServer = require('../../src/server');

const config = {
  port: 0,
  mongoUrl: 'mongodb://test',
  rabbitmqUrl: 'amqp://test',
  queueName: 'resize',
  serverUrl: 'http://example.test',
};
const originalConnect = mongo.connect;
const originalDisconnect = mongo.disconnect;
const originalStartResizeWorker = resizeWorker.startResizeWorker;
const originalListen = express.application.listen;

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return {promise, resolve, reject};
}

function waitTurn() {
  return new Promise(resolve => setImmediate(resolve));
}

describe('server lifecycle', function() {
  let events;
  let mongoReady;
  let consumerReady;
  let httpDrained;
  let consumerDrained;
  let server;
  let runtime;
  let bindError;

  beforeEach(function() {
    events = [];
    mongoReady = deferred();
    consumerReady = deferred();
    httpDrained = deferred();
    consumerDrained = deferred();
    server = new EventEmitter();
    runtime = undefined;
    bindError = undefined;

    mongo.connect = url => {
      events.push(['connect MongoDB', url]);
      return mongoReady.promise;
    };
    mongo.disconnect = async() => { events.push('disconnect MongoDB'); };
    resizeWorker.startResizeWorker = (url, queue, serverUrl) => {
      events.push(['subscribe RabbitMQ', url, queue, serverUrl]);
      return {
        ready: consumerReady.promise,
        stop() {
          events.push('stop consumer');
          consumerReady.resolve();
          return consumerDrained.promise;
        },
      };
    };
    server.close = callback => {
      events.push('close HTTP');
      httpDrained.promise.then(() => {
        server.emit('close');
        callback();
      });
    };
    express.application.listen = port => {
      events.push(['listen', port]);
      setImmediate(() => {
        if (bindError) server.emit('error', bindError);
        else server.emit('listening');
      });
      return server;
    };
  });

  afterEach(async function() {
    mongoReady.resolve();
    consumerReady.resolve();
    consumerDrained.resolve();
    httpDrained.resolve();
    if (runtime) await runtime.stop();
    mongo.connect = originalConnect;
    mongo.disconnect = originalDisconnect;
    resizeWorker.startResizeWorker = originalStartResizeWorker;
    express.application.listen = originalListen;
  });

  it('listens only after MongoDB connects and RabbitMQ subscribes', async function() {
    runtime = startServer(config);
    await waitTurn();
    assert.deepStrictEqual(events, [['connect MongoDB', config.mongoUrl]]);

    mongoReady.resolve();
    await waitTurn();
    assert.deepStrictEqual(events, [
      ['connect MongoDB', config.mongoUrl],
      ['subscribe RabbitMQ', config.rabbitmqUrl, config.queueName, config.serverUrl],
    ]);

    consumerReady.resolve();
    assert.strictEqual(await runtime.ready, server);
    assert.deepStrictEqual(events[2], ['listen', 0]);
  });

  it('waits for HTTP and the consumer before disconnecting MongoDB', async function() {
    mongoReady.resolve();
    consumerReady.resolve();
    runtime = startServer(config);
    await runtime.ready;

    const stopping = runtime.stop();
    assert.strictEqual(runtime.stop(), stopping);
    await waitTurn();
    assert.deepStrictEqual(events.slice(3), ['close HTTP', 'stop consumer']);
    httpDrained.resolve();
    await waitTurn();
    assert.deepStrictEqual(events.slice(3), ['close HTTP', 'stop consumer']);
    consumerDrained.resolve();
    await stopping;
    assert.strictEqual(events[5], 'disconnect MongoDB');
  });

  it('stops during RabbitMQ startup without opening the HTTP port', async function() {
    mongoReady.resolve();
    consumerDrained.resolve();
    runtime = startServer(config);
    await waitTurn();
    await runtime.stop();
    assert.strictEqual(await runtime.ready, undefined);
    assert.deepStrictEqual(events.slice(2), ['stop consumer', 'disconnect MongoDB']);
  });

  it('cleans up when the HTTP port cannot be opened', async function() {
    bindError = new Error('address already in use');
    mongoReady.resolve();
    consumerReady.resolve();
    consumerDrained.resolve();
    httpDrained.resolve();
    runtime = startServer(config);

    await assert.rejects(runtime.ready, /address already in use/);
    assert.deepStrictEqual(events.slice(3), ['close HTTP', 'stop consumer', 'disconnect MongoDB']);
  });

  it('fails startup if MongoDB cannot connect', async function() {
    runtime = startServer(config);
    mongoReady.reject(new Error('MongoDB unavailable'));

    await assert.rejects(runtime.ready, /MongoDB unavailable/);
    assert.deepStrictEqual(events, [['connect MongoDB', config.mongoUrl], 'disconnect MongoDB']);
  });
});
