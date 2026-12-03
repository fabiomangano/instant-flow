const {randomBytes} = require('node:crypto');
const amqp = require('amqplib');

function createChannelPublisher(channel, queueName) {
  const pending = new Map();
  let queueDeclaration;

  channel.on('return', ({properties}) => {
    queueDeclaration = undefined;
    const reject = pending.get(properties.messageId);
    if (reject) {
      pending.delete(properties.messageId);
      reject(new Error(`Resize job could not be routed to queue ${queueName}`));
    }
  });

  channel.once('close', () => {
    const error = new Error('Resize publisher channel closed before confirmation');
    pending.forEach(reject => reject(error));
    pending.clear();
  });

  return async function publish(job) {
    if (!queueDeclaration) {
      queueDeclaration = channel.assertQueue(queueName, {durable: true}).catch(err => {
        queueDeclaration = undefined;
        throw err;
      });
    }
    await queueDeclaration;

    const content = Buffer.from(JSON.stringify(job));
    const messageId = randomBytes(16).toString('hex');
    return new Promise((resolve, reject) => {
      pending.set(messageId, reject);
      try {
        channel.sendToQueue(queueName, content, {
          messageId,
          mandatory: true,
          persistent: true,
        }, err => {
          pending.delete(messageId);
          if (err) reject(err);
          else resolve();
        });
      } catch (err) {
        pending.delete(messageId);
        reject(err);
      }
    });
  };
}

async function connectPublisher(url, queueName, invalidate) {
  const connection = await amqp.connect(url);
  let closing = false;

  async function closeConnection() {
    if (closing) return;
    closing = true;
    try {
      await connection.close();
    } catch (err) {
      console.error('Could not close resize publisher connection', err);
    }
  }

  connection.on('error', err => console.error('Resize publisher connection error', err));
  connection.once('close', () => {
    closing = true;
    invalidate();
  });

  try {
    const channel = await connection.createConfirmChannel();
    channel.on('error', err => console.error('Resize publisher channel error', err));
    const publish = createChannelPublisher(channel, queueName);
    channel.once('close', () => {
      invalidate();
      setImmediate(closeConnection);
    });
    return {publish, close: closeConnection};
  } catch (err) {
    await closeConnection();
    throw err;
  }
}

function createResizeJobPublisher(url, queueName) {
  let publisher;
  let closed = false;

  async function publishResizeJob(job) {
    if (closed) throw new Error('Resize publisher is closed');

    if (!publisher) {
      const invalidate = () => {
        if (publisher === opening) publisher = undefined;
      };
      const opening = connectPublisher(url, queueName, invalidate).catch(err => {
        invalidate();
        throw err;
      });
      publisher = opening;
    }

    const {publish} = await publisher;
    if (closed) throw new Error('Resize publisher is closed');
    return publish(job);
  }

  async function close() {
    closed = true;
    if (!publisher) return;

    const active = await publisher.catch(() => undefined);
    if (active) await active.close();
  }

  return {publish: publishResizeJob, close};
}

module.exports = createResizeJobPublisher;
