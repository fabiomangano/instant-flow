const bodyParser = require('body-parser');
const express = require('express');

const {
  PUBLIC_PHOTO_FOLDER,
  RESIZED_PHOTO_FOLDER,
  PUBLIC_ORIGINAL_PHOTO_FOLDER,
  UPLOADS_FOLDER,
} = require('./config');

const createInstantsRouter = require('./routes/instants');
const {HttpError, handleHttpError} = require('./routes/httpErrors');

function createApp({serverUrl, resizeJobs}) {
  const app = express();

  // Parse application/json and look for raw text
  app.use(bodyParser.json());
  app.use(bodyParser.urlencoded({extended: true}));

  // Expose directory "instants" under the public folder "photos" to get saved photos
  app.use(`/${PUBLIC_PHOTO_FOLDER}`, express.static(`${__dirname}/${RESIZED_PHOTO_FOLDER}`));
  app.use(`/${PUBLIC_ORIGINAL_PHOTO_FOLDER}`, express.static(`${__dirname}/${UPLOADS_FOLDER}`));

  // Use instants routes on app
  app.use('/api/v1/instants', createInstantsRouter(resizeJobs, serverUrl));
  app.use('/api/v1', (req, res, next) => next(new HttpError(404, 'ROUTE_NOT_FOUND', 'API route not found.')));
  app.use(handleHttpError);

  return app;
}

module.exports = createApp;
