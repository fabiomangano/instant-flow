const path = require('node:path');
const bodyParser = require('body-parser');
const express = require('express');

const {
  PUBLIC_PHOTO_FOLDER,
  RESIZED_PHOTO_FOLDER,
  PUBLIC_ORIGINAL_PHOTO_FOLDER,
  UPLOADS_FOLDER,
} = require('./config');

const createInstantsRouter = require('./features/instants/routes');
const {HttpError, handleHttpError} = require('./http/errors');

function createApp({serverUrl, resizeJobs}) {
  const app = express();

  app.use(bodyParser.json());
  app.use(bodyParser.urlencoded({extended: true}));

  app.use(`/${PUBLIC_PHOTO_FOLDER}`, express.static(path.join(__dirname, RESIZED_PHOTO_FOLDER)));
  app.use(`/${PUBLIC_ORIGINAL_PHOTO_FOLDER}`, express.static(path.join(__dirname, UPLOADS_FOLDER)));

  app.use('/api/v1/instants', createInstantsRouter({resizeJobs, serverUrl}));
  app.use('/api/v1', (req, res, next) => next(new HttpError(404, 'ROUTE_NOT_FOUND', 'API route not found.')));
  app.use(handleHttpError);

  return app;
}

module.exports = createApp;
