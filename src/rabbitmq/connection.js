const amqp = require('amqplib');

async function connection(url, queueName, reconnect) {
  const conn = await amqp.connect(url);
  let closing = false;

  async function close() {
    if (closing) return;
    closing = true;
    try {
      await conn.close();
    } catch (err) {
      console.error('Could not close resize consumer connection', err);
    }
  }

  conn.on('error', err => console.error('Resize consumer connection error', err));
  conn.once('close', () => {
    closing = true;
    reconnect();
  });

  try {
    const channel = await conn.createChannel();
    channel.on('error', err => console.error('Resize consumer channel error', err));
    channel.once('close', () => {
      reconnect();
      setImmediate(close);
    });
    await channel.assertQueue(queueName);
    return {channel, close};
  } catch (err) {
    close();
    throw err;
  }
}

module.exports = connection;
