const {isObjectIdOrHexString} = require('mongoose');
const {PUBLIC_PHOTO_FOLDER} = require('../../config');
const openConsumerConnection = require('../../infrastructure/rabbitmq/consumer-connection');
const Instant = require('./model');
const {resizeImage} = require('./resize-image');
const {INSTANT_STATUS} = require('./status');

const STATUS_RETRY_DELAY_MS = 1000;
const RECONNECT_DELAY_MS = 5000;

function parseResizeJob(msg) {
  const {id, uploadedPath, filename} = JSON.parse(msg.content.toString());
  if (
    typeof id !== 'string' || !isObjectIdOrHexString(id) ||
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

  let thumbnail;
  try {
    thumbnail = await resizeImage({uploadedPath, filename});
  } catch (err) {
    console.error(`Could not resize photo for instant ${id}`, err);
    if (!redelivered) return {ack: false, requeue: true};

    await Instant.updateOne(pendingInstant, {$set: {status: INSTANT_STATUS.FAILED}});
    return {ack: false, requeue: false};
  }

  await Instant.updateOne(pendingInstant, {
    $set: {
      url: `${serverUrl}/${PUBLIC_PHOTO_FOLDER}/${thumbnail.filename}`,
      status: INSTANT_STATUS.DONE,
      height: thumbnail.height,
      width: thumbnail.width,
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

function startResizeWorker(url, queueName, serverUrl) {
  let stopped = false;
  let timer;
  let activeConnection;
  let consumerTag;
  let connecting;
  let shutdown;
  let markReady;
  const ready = new Promise(resolve => { markReady = resolve; });
  const inFlight = new Set();

  async function connect() {
    let reconnectScheduled = false;
    let connection;

    function reconnect() {
      if (stopped || reconnectScheduled) return;
      reconnectScheduled = true;
      timer = setTimeout(() => { connecting = connect(); }, RECONNECT_DELAY_MS).unref();
    }

    try {
      connection = await openConsumerConnection(url, queueName, reconnect);
      const {channel, close} = connection;
      if (stopped) {
        await close();
        return;
      }

      activeConnection = connection;
      consumerTag = undefined;
      await channel.prefetch(1);
      const consumeResizeJob = createResizeConsumer(serverUrl, channel);
      const subscription = await channel.consume(queueName, msg => {
        if (!msg) {
          if (!stopped) {
            reconnect();
            return close();
          }
          return;
        }
        if (stopped) return;
        const processing = consumeResizeJob(msg).catch(err => {
          console.error('Could not settle resize job delivery', err);
        });
        inFlight.add(processing);
        return processing.then(() => inFlight.delete(processing));
      });
      consumerTag = subscription.consumerTag;
      markReady();
    } catch (err) {
      if (connection) connection.close();
      if (stopped) return;
      console.error('Could not start resize consumer', err);
      reconnect();
    }
  }

  async function drain() {
    await connecting;
    const connection = activeConnection;
    if (connection && consumerTag) {
      try {
        await connection.channel.cancel(consumerTag);
      } catch (err) {
        console.error('Could not cancel resize consumer subscription', err);
      }
    }
    await Promise.all(inFlight);
    if (connection) await connection.close();
  }

  function stop() {
    if (shutdown) return shutdown;
    stopped = true;
    clearTimeout(timer);
    markReady();
    shutdown = drain();
    return shutdown;
  }

  connecting = connect();
  return {ready, stop};
}

module.exports = {
  startResizeWorker,
};
