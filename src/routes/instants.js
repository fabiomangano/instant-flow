const express = require('express');

const {
  getInstants,
  postInstant,
  getInstant,
} = require('./controllers');

function createInstantsRouter(resizeJobs, serverUrl) {
  const router = express.Router();
  router.get('/', getInstants);
  router.post('/', (req, res) => postInstant(req, res, resizeJobs, serverUrl));
  router.get('/:id', getInstant);
  return router;
}

module.exports = createInstantsRouter;
