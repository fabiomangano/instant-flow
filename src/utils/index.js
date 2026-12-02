const Jimp = require('jimp');

const {
  RESIZED_PHOTO_FOLDER,
  MAX_THUMBNAIL_WIDTH,
  MAX_THUMBNAIL_HEIGHT,
} = require('../config');

async function resizeImage({uploadedPath, filename}) {
  const image = await Jimp.read(uploadedPath);
  const {width: originalWidth, height: originalHeight} = image.bitmap;
  const scale = Math.min(1, MAX_THUMBNAIL_WIDTH / originalWidth, MAX_THUMBNAIL_HEIGHT / originalHeight);
  if (scale < 1) {
    image.resize(
      Math.max(1, Math.round(originalWidth * scale)),
      Math.max(1, Math.round(originalHeight * scale)),
    );
  }

  const thumbnailFilename = filename.toLowerCase().endsWith('.gif') ? `${filename}.png` : filename;
  await image.writeAsync(`src/${RESIZED_PHOTO_FOLDER}/${thumbnailFilename}`);
  const {width, height} = image.bitmap;
  return {filename: thumbnailFilename, width, height};
}

module.exports = {
  resizeImage,
};
