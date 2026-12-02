const Instant = require('../models/instant');
const {PUBLIC_ORIGINAL_PHOTO_FOLDER} = require('../config');
const {HttpError} = require('./httpErrors');
const {saveUpload} = require('./upload');

function readRequiredField(body, field) {
  const value = body[field];
  if (typeof value !== 'string' || !value.trim()) {
    throw new HttpError(400, 'INVALID_FIELD', `${field} must be a non-empty string.`);
  }
  return value.trim();
}

async function getInstants(req, res) {
  const instants = await Instant.find().sort({createdAt: 'desc'}).exec();
  res.json(instants);
}

async function getInstant(req, res) {
  const {id} = req.params;
  if (!/^[a-f0-9]{24}$/i.test(id)) {
    throw new HttpError(400, 'INVALID_INSTANT_ID', 'The instant ID must contain 24 hexadecimal characters.');
  }

  const instant = await Instant.findById(id);
  if (!instant) {
    throw new HttpError(404, 'INSTANT_NOT_FOUND', 'Instant not found.');
  }
  res.json(instant);
}

async function postInstant(req, res, resizeJobs, serverUrl) {
  const {file, body} = req;
  if (!file) {
    throw new HttpError(400, 'IMAGE_REQUIRED', 'Please select an image to upload.');
  }
  const name = readRequiredField(body, 'name');
  const createdBy = readRequiredField(body, 'createdBy');
  const {filename, latitude, longitude} = await saveUpload(file.buffer);

  const savedInstant = await resizeJobs.saveAndPublish({
    uploaded: `${serverUrl}/${PUBLIC_ORIGINAL_PHOTO_FOLDER}/${filename}`,
    uploadFilename: filename,
    name,
    createdBy,
    latitude,
    longitude,
    weight: file.size,
  });

  res.json({message: 'Instant successfully added!', savedInstant});
}

module.exports = {
  getInstants,
  getInstant,
  postInstant,
};
