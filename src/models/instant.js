const mongoose = require('mongoose');
const Schema = mongoose.Schema;

const {INSTANT_STATUS} = require('../config');

// Instant schema definition
const instantSchema = new Schema(
  {
    name: {
      type: String,
      required: true,
    },
    url: {
      type: String,
    },
    uploaded: {
      type: String,
      required: true,
    },
    uploadFilename: {
      type: String,
      select: false,
    },
    resizePublishAt: {
      type: Date,
      select: false,
    },
    weight: {
      type: Number,
    },
    width: {
      type: Number,
    },
    height: {
      type: Number,
    },
    latitude: {
      type: Number,
    },
    longitude: {
      type: Number,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
    createdBy: {
      type: String,
      required: true,
    },
    status: {
      type: String,
      default: INSTANT_STATUS.PENDING,
    },
  }
);

instantSchema.index({status: 1, resizePublishAt: 1, _id: 1});

instantSchema.set('toJSON', {
  transform(document, instant) {
    delete instant.uploadFilename;
    delete instant.resizePublishAt;
    return instant;
  },
});

module.exports = mongoose.models.instant || mongoose.model('instant', instantSchema);
