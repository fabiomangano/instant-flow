require('dotenv').config();

const createApp = require('./createApp');
const mongoose = require('./mongoose/init');
const RMQConsumer = require('./rabbitmq/client');
const createResizeJobPublisher = require('./rabbitmq/createResizeJobPublisher');
const createResizeJobs = require('./services/resizeJobs');

const {
  SERVER_PORT,
  MONGODB_SERVER_URL,
  RABBITMQ_SERVER_URL,
  RESIZE_IMAGE_QUEUE_NAME,
  SERVER_URL,
} = process.env;

const resizeJobs = createResizeJobs(createResizeJobPublisher(RABBITMQ_SERVER_URL, RESIZE_IMAGE_QUEUE_NAME));
const app = createApp({serverUrl: SERVER_URL, resizeJobs});

mongoose.run(MONGODB_SERVER_URL);
const stopConsumer = RMQConsumer.run(RABBITMQ_SERVER_URL, RESIZE_IMAGE_QUEUE_NAME, SERVER_URL);
const stopRecovery = resizeJobs.startRecovery();

const PORT = SERVER_PORT || 3000;

const server = app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
server.once('close', () => {
  stopRecovery();
  stopConsumer();
});

module.exports = app;
