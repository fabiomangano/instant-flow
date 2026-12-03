const express = require('express');
const createInstantsController = require('./controller');
const createInstantsService = require('./service');
const {parseUpload} = require('./upload');

function asyncRoute(handler) {
  return (req, res, next) => handler(req, res).catch(next);
}

function createInstantsRouter({resizeJobs, serverUrl}) {
  const instants = createInstantsService({resizeJobs, serverUrl});
  const {listInstants, getInstantById, createInstant} = createInstantsController(instants);
  const router = express.Router();
  router.get('/', asyncRoute(listInstants));
  router.post('/', parseUpload, asyncRoute(createInstant));
  router.get('/:id', asyncRoute(getInstantById));
  return router;
}

module.exports = createInstantsRouter;
