const {randomBytes} = require('node:crypto');
const {writeFile} = require('node:fs/promises');
const path = require('node:path');
const Jimp = require('jimp');
const exifParser = require('exif-parser');
const multer = require('multer');
const {UPLOADS_FOLDER} = require('../../config');
const {HttpError} = require('../../http/errors');

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 25 * 1000 * 1000;
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 8, parts: 9, fieldSize: 1024},
}).single('file');

function parseUpload(req, res, next) {
  if (!req.is('multipart/form-data')) {
    return next(new HttpError(400, 'INVALID_MULTIPART', 'Use multipart/form-data to upload an image.'));
  }

  upload(req, res, err => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') {
      return next(new HttpError(413, 'FILE_TOO_LARGE', 'The image exceeds the 10 MiB upload limit.'));
    }
    return next(new HttpError(400, 'INVALID_MULTIPART', 'The upload form is invalid.'));
  });
}

function readImageHeader(buffer) {
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    const metadata = exifParser.create(buffer).parse();
    return {extension: 'jpg', size: metadata.getImageSize(), tags: metadata.tags};
  }

  if (buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    const size = buffer.length >= 24 && buffer.toString('ascii', 12, 16) === 'IHDR'
      ? {width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20)} : null;
    return {extension: 'png', size};
  }

  const signature = buffer.toString('latin1', 0, 6);
  if (signature === 'GIF87a' || signature === 'GIF89a') {
    const size = buffer.length >= 10
      ? {width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8)} : null;
    return {extension: 'gif', size};
  }

  return null;
}

async function saveUpload(buffer) {
  const invalidImage = new HttpError(400, 'INVALID_IMAGE', 'The image data could not be read.');
  let header;
  try {
    header = readImageHeader(buffer);
  } catch (err) {
    throw invalidImage;
  }

  if (!header) {
    throw new HttpError(415, 'UNSUPPORTED_IMAGE_TYPE', 'Upload a JPEG, PNG or GIF image.');
  }
  const {extension, size, tags = {}} = header;
  if (!size || !size.width || !size.height) throw invalidImage;
  if (size.width * size.height > MAX_IMAGE_PIXELS) {
    throw new HttpError(413, 'IMAGE_TOO_LARGE', 'The image exceeds the 25 megapixel limit.');
  }

  try {
    await Jimp.read(buffer);
  } catch (err) {
    throw invalidImage;
  }

  const filename = `photo-${randomBytes(16).toString('hex')}.${extension}`;
  await writeFile(path.join('src', UPLOADS_FOLDER, filename), buffer, {flag: 'wx'});

  const {GPSLatitude, GPSLongitude} = tags;
  return {
    filename,
    latitude: Number.isFinite(GPSLatitude) && Math.abs(GPSLatitude) <= 90 ? GPSLatitude : undefined,
    longitude: Number.isFinite(GPSLongitude) && Math.abs(GPSLongitude) <= 180 ? GPSLongitude : undefined,
  };
}

module.exports = {parseUpload, saveUpload};
