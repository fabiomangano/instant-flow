const {once} = require('node:events');
const createApp = require('./app');
const {readServerConfig} = require('./config');
const createResizeJobs = require('./features/instants/resize-jobs');
const resizeWorker = require('./features/instants/resize-worker');
const mongo = require('./infrastructure/mongo');
const createResizeJobPublisher = require('./infrastructure/rabbitmq/resize-job-publisher');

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
  const mongoReady = Promise.resolve().then(() => mongo.connect(mongoUrl));

  async function closeResources() {
    const drained = await Promise.allSettled([
      server && closeHttpServer(server),
      stopRecovery && stopRecovery(),
      consumer && consumer.stop(),
    ]);
    await mongoReady.catch(() => {});
    const closed = await Promise.allSettled([publisher.close(), mongo.disconnect()]);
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

    consumer = resizeWorker.startResizeWorker(rabbitmqUrl, queueName, serverUrl);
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

function main() {
  require('dotenv').config();
  const {ready, stop} = startServer(readServerConfig(process.env));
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
