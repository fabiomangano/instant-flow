const UPLOADS_FOLDER = 'uploads';
const RESIZED_PHOTO_FOLDER = 'instants';

const PUBLIC_PHOTO_FOLDER = 'photos';
const PUBLIC_ORIGINAL_PHOTO_FOLDER = 'photos-original';

function readServerConfig(env) {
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

module.exports = {
  PUBLIC_PHOTO_FOLDER,
  RESIZED_PHOTO_FOLDER,
  UPLOADS_FOLDER,
  PUBLIC_ORIGINAL_PHOTO_FOLDER,
  readServerConfig,
};
