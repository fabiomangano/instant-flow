const {once} = require('events');
const createApp = require('./createApp');
const mongoose = require('./mongoose/init');
const RMQConsumer = require('./rabbitmq/client');
const createResizeJobPublisher = require('./rabbitmq/createResizeJobPublisher');
const createResizeJobs = require('./services/resizeJobs');

const STARTUP_TIMEOUT_MS = 30 * 1000;
const SHUTDOWN_TIMEOUT_MS = 8 * 1000;

function closeHttpServer(server) {
  return new Promise((resolve, reject) => {
    server.close(err => {
      if (err && err.code !== 'ERR_SERVER_NOT_RUNNING') reject(err);
      else resolve();
    });
  });
}

function startServer({port, mongoUrl, rabbitmqUrl, queueName, serverUrl}) {
  const publisher = createResizeJobPublisher(rabbitmqUrl, queueName);
  const resizeJobs = createResizeJobs(publisher.publish);
  const app = createApp({serverUrl, resizeJobs});
  let server;
  let consumer;
  let stopRecovery;
  let shutdown;
  const mongoReady = Promise.resolve().then(() => mongoose.connect(mongoUrl));

  async function closeResources() {
    const drained = await Promise.allSettled([
      server && closeHttpServer(server),
      stopRecovery && stopRecovery(),
      consumer && consumer.stop(),
    ]);
    await mongoReady.catch(() => {});
    const closed = await Promise.allSettled([publisher.close(), mongoose.disconnect()]);
    const failure = [...drained, ...closed].find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
  }

  function stop() {
    if (!shutdown) shutdown = closeResources();
    return shutdown;
  }

  async function listen() {
    await mongoReady;
    if (shutdown) return;

    consumer = RMQConsumer.run(rabbitmqUrl, queueName, serverUrl);
    await consumer.ready;
    if (shutdown) return;

    server = app.listen(port);
    await Promise.race([once(server, 'listening'), once(server, 'close')]);
    if (shutdown) return;

    stopRecovery = resizeJobs.startRecovery();
    return server;
  }

  const ready = listen().catch(async err => {
    try {
      await stop();
    } catch (closeError) {
      console.error('Could not close resources after a startup error', closeError);
    }
    throw err;
  });
  return {ready, stop};
}

function readConfig(env) {
  const required = ['MONGODB_SERVER_URL', 'RABBITMQ_SERVER_URL', 'RESIZE_IMAGE_QUEUE_NAME', 'SERVER_URL'];
  const missing = required.filter(key => !env[key] || !env[key].trim());
  if (missing.length) throw new Error(`Missing server configuration: ${missing.join(', ')}`);

  const port = Number(env.SERVER_PORT || 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid SERVER_PORT');

  return {
    port,
    mongoUrl: env.MONGODB_SERVER_URL,
    rabbitmqUrl: env.RABBITMQ_SERVER_URL,
    queueName: env.RESIZE_IMAGE_QUEUE_NAME,
    serverUrl: env.SERVER_URL,
  };
}

function main() {
  require('dotenv').config();
  const {ready, stop} = startServer(readConfig(process.env));
  let shutdownStarted = false;

  const startupTimer = setTimeout(() => {
    console.error('Server startup timed out');
    process.exitCode = 1;
    shutdown();
  }, STARTUP_TIMEOUT_MS);

  async function shutdown() {
    if (shutdownStarted) return;
    shutdownStarted = true;
    clearTimeout(startupTimer);
    const deadline = setTimeout(() => {
      console.error('Server shutdown timed out');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);

    try {
      await stop();
    } catch (err) {
      console.error('Could not shut down the server', err);
      process.exitCode = 1;
    } finally {
      clearTimeout(deadline);
    }
  }

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  ready.then(server => {
    if (server) console.log(`Server running on port ${server.address().port}`);
  }).catch(err => {
    console.error('Could not start the server', err);
    process.exitCode = 1;
  }).finally(() => clearTimeout(startupTimer));
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error('Could not start the server', err);
    process.exitCode = 1;
  }
}

module.exports = startServer;
