const amqp = require('amqplib');

async function openConsumerConnection(url, queueName, onDisconnect) {
  const connection = await amqp.connect(url);
  let closing = false;

  async function close() {
    if (closing) return;
    closing = true;
    try {
      await connection.close();
    } catch (err) {
      console.error('Could not close resize consumer connection', err);
    }
  }

  connection.on('error', err => console.error('Resize consumer connection error', err));
  connection.once('close', () => {
    closing = true;
    onDisconnect();
  });

  try {
    const channel = await connection.createChannel();
    channel.on('error', err => console.error('Resize consumer channel error', err));
    channel.once('close', () => {
      onDisconnect();
      setImmediate(close);
    });
    await channel.assertQueue(queueName);
    return {channel, close};
  } catch (err) {
    close();
    throw err;
  }
}

module.exports = openConsumerConnection;
