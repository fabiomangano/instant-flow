const express = require('express');
const {parseUpload} = require('./upload');

const {
  getInstants,
  postInstant,
  getInstant,
} = require('./controllers');

function asyncRoute(handler) {
  return (req, res, next) => handler(req, res).catch(next);
}

function createInstantsRouter(resizeJobs, serverUrl) {
  const router = express.Router();
  router.get('/', asyncRoute(getInstants));
  router.post('/', parseUpload, asyncRoute((req, res) => postInstant(req, res, resizeJobs, serverUrl)));
  router.get('/:id', asyncRoute(getInstant));
  return router;
}

module.exports = createInstantsRouter;
