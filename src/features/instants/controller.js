const {isObjectIdOrHexString} = require('mongoose');
const {HttpError} = require('../../http/errors');
const {saveUpload} = require('./upload');

function readRequiredField(body, field) {
  const value = body[field];
  if (typeof value !== 'string' || !value.trim()) {
    throw new HttpError(400, 'INVALID_FIELD', `${field} must be a non-empty string.`);
  }
  return value.trim();
}

function createInstantsController(instants) {
  return {
    async listInstants(req, res) {
      res.json(await instants.listInstants());
    },

    async getInstantById(req, res) {
      const {id} = req.params;
      if (!isObjectIdOrHexString(id)) {
        throw new HttpError(400, 'INVALID_INSTANT_ID', 'The instant ID must contain 24 hexadecimal characters.');
      }

      const instant = await instants.findInstantById(id);
      if (!instant) {
        throw new HttpError(404, 'INSTANT_NOT_FOUND', 'Instant not found.');
      }
      res.json(instant);
    },

    async createInstant(req, res) {
      const {file, body} = req;
      if (!file) {
        throw new HttpError(400, 'IMAGE_REQUIRED', 'Please select an image to upload.');
      }
      const name = readRequiredField(body, 'name');
      const createdBy = readRequiredField(body, 'createdBy');
      const photo = await saveUpload(file.buffer);

      const savedInstant = await instants.createInstant({...photo, name, createdBy, weight: file.size});
      res.json({message: 'Instant successfully added!', savedInstant});
    },
  };
}

module.exports = createInstantsController;
