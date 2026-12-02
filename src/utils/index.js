const Jimp = require('jimp');

const {
  RESIZED_PHOTO_FOLDER,
  DEFAULT_RESIZED_WIDTH,
  DEFAULT_RESIZED_HEIGHT,
} = require('../config');

async function resizeImage({uploadedPath, filename}) {
  const image = await Jimp.read(uploadedPath);
  const thumbnailFilename = filename.toLowerCase().endsWith('.gif') ? `${filename}.png` : filename;
  await image
    .cover(DEFAULT_RESIZED_WIDTH, DEFAULT_RESIZED_HEIGHT)
    .writeAsync(`src/${RESIZED_PHOTO_FOLDER}/${thumbnailFilename}`);
  return thumbnailFilename;
}

module.exports = {
  resizeImage,
};
