const assert = require('node:assert');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const Jimp = require('jimp');
const {resizeImage} = require('../../src/features/instants/resize-image');

const uploadedPath = path.join(__dirname, '../../ext_resource/test.jpg');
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

  it('writes proportionate thumbnails without enlarging small originals', async function() {
    const cwd = process.cwd();
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'instants-resize-'));
    const output = path.join(directory, 'src', 'instants');
    await fs.mkdir(output, {recursive: true});

    try {
      process.chdir(directory);
      const sizes = [
        [280, 140, 140, 70],
        [120, 400, 42, 140],
        [80, 60, 80, 60],
        [140, 140, 140, 140],
        [500, 1, 140, 1],
        [1, 500, 1, 140],
      ];
      for (const [width, height, expectedWidth, expectedHeight] of sizes) {
        await new Jimp(width, height, 0x112233ff).writeAsync('original.png');
        const thumbnail = await resizeImage({uploadedPath: 'original.png', filename: 'thumbnail.png'});
        const written = await Jimp.read(path.join(output, thumbnail.filename));

        assert.deepStrictEqual(thumbnail, {filename: 'thumbnail.png', width: expectedWidth, height: expectedHeight});
        assert.deepStrictEqual([written.bitmap.width, written.bitmap.height], [expectedWidth, expectedHeight]);
      }

      const gif = Buffer.from('R0lGODlhAQABAIABAP///wAAACwAAAAAAQABAAACAkQBADs=', 'base64');
      await fs.writeFile('original.gif', gif);
      const thumbnail = await resizeImage({uploadedPath: 'original.gif', filename: 'original.gif'});
      const written = await Jimp.read(path.join(output, thumbnail.filename));
      assert.deepStrictEqual(thumbnail, {filename: 'original.gif.png', width: 1, height: 1});
      assert.strictEqual(written.getMIME(), Jimp.MIME_PNG);
    } finally {
      process.chdir(cwd);
      const outputs = await fs.readdir(output);
      await Promise.all(outputs.map(file => fs.unlink(path.join(output, file))));
      const originals = await fs.readdir(directory, {withFileTypes: true});
      await Promise.all(originals.filter(entry => entry.isFile()).map(entry => fs.unlink(path.join(directory, entry.name))));
      await fs.rmdir(output);
      await fs.rmdir(path.dirname(output));
      await fs.rmdir(directory);
    }
  });
});
