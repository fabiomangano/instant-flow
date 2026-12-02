const assert = require('assert');
const path = require('path');
const Jimp = require('jimp');
const {resizeImage} = require('../src/utils');

const uploadedPath = path.join(__dirname, '../ext_resource/test.jpg');
const filename = 'thumbnail.jpg';
const originalWrite = Jimp.prototype.write;

describe('resizeImage', function() {
  afterEach(function() {
    Jimp.prototype.write = originalWrite;
  });

  it('waits for the thumbnail to be written', async function() {
    let finishWrite;
    let startWrite;
    const writing = new Promise(resolve => {
      startWrite = resolve;
    });

    Jimp.prototype.write = function(destination, callback = () => {}) {
      finishWrite = () => callback(null, this);
      startWrite(destination);
      return this;
    };

    let finished = false;
    const resizing = resizeImage({uploadedPath, filename}).then(() => {
      finished = true;
    });

    await writing;
    await new Promise(resolve => setImmediate(resolve));
    const finishedBeforeWrite = finished;
    finishWrite();
    await resizing;

    assert.strictEqual(finishedBeforeWrite, false);
  });

  it('propagates a thumbnail write error', async function() {
    const writeError = new Error('Thumbnail could not be written');
    Jimp.prototype.write = function(destination, callback = () => {}) {
      setImmediate(callback, writeError);
      return this;
    };

    await assert.rejects(resizeImage({uploadedPath, filename}), writeError);
  });
});
