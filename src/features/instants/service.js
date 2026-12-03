const {PUBLIC_ORIGINAL_PHOTO_FOLDER} = require('../../config');
const Instant = require('./model');

function createInstantsService({resizeJobs, serverUrl}) {
  return {
    listInstants() {
      return Instant.find().sort({createdAt: 'desc'}).exec();
    },

    findInstantById(id) {
      return Instant.findById(id);
    },

    createInstant({filename, name, createdBy, latitude, longitude, weight}) {
      return resizeJobs.saveAndPublish({
        uploaded: `${serverUrl}/${PUBLIC_ORIGINAL_PHOTO_FOLDER}/${filename}`,
        uploadFilename: filename,
        name,
        createdBy,
        latitude,
        longitude,
        weight,
      });
    },
  };
}

module.exports = createInstantsService;
