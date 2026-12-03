const assert = require('node:assert');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const chai = require('chai');
const chaiHttp = require('chai-http');
const Jimp = require('jimp');
const createApp = require('../../src/app');
const Instant = require('../../src/features/instants/model');

chai.use(chaiHttp);

const endpoint = '/api/v1/instants';
const id = '5dd032b0d54554007a3ed2e6';
const gif = Buffer.from('R0lGODlhAQABAIABAP///wAAACwAAAAAAQABAAACAkQBADs=', 'base64');
const originalFindById = Instant.findById;
const originalLogError = console.error;

function assertError(response, status, code) {
  assert.strictEqual(response.status, status);
  assert.strictEqual(response.body.code, code);
  assert.strictEqual(typeof response.body.message, 'string');
  assert(/^application\/json/.test(response.type));
}

describe('instants HTTP contract', function() {
  let app;
  let saved;
  let saveError;
  let originalDirectory;
  let directory;
  let png;

  function upload() {
    return chai.request(app).post(endpoint).field('name', ' Photo ').field('createdBy', ' Test ');
  }

  before(async function() {
    originalDirectory = process.cwd();
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'instants-http-'));
    await fs.mkdir(path.join(directory, 'src', 'uploads'), {recursive: true});
    const image = new Jimp(2, 2, 0xffffffff);
    png = await image.getBufferAsync(Jimp.MIME_PNG);
    process.chdir(directory);
  });

  beforeEach(function() {
    saved = [];
    saveError = null;
    console.error = () => {};
    app = createApp({
      serverUrl: 'http://example.test',
      resizeJobs: {
        async saveAndPublish(data) {
          saved.push(data);
          if (saveError) throw saveError;
          return new Instant(data);
        },
      },
    });
  });

  afterEach(async function() {
    Instant.findById = originalFindById;
    console.error = originalLogError;
    const uploads = path.join(directory, 'src', 'uploads');
    const files = await fs.readdir(uploads);
    await Promise.all(files.map(file => fs.unlink(path.join(uploads, file))));
  });

  after(async function() {
    process.chdir(originalDirectory);
    await fs.rmdir(path.join(directory, 'src', 'uploads'));
    await fs.rmdir(path.join(directory, 'src'));
    await fs.rmdir(directory);
  });

  it('distinguishes malformed, missing and existing instant IDs', async function() {
    let queries = 0;
    Instant.findById = async() => {
      queries++;
      return queries === 1 ? null : {_id: id, name: 'Photo'};
    };

    assertError(await chai.request(app).get(`${endpoint}/invalid`), 400, 'INVALID_INSTANT_ID');
    assert.strictEqual(queries, 0);
    assertError(await chai.request(app).get(`${endpoint}/${id}`), 404, 'INSTANT_NOT_FOUND');
    const response = await chai.request(app).get(`${endpoint}/${id}`);
    assert.strictEqual(response.status, 200);
    assert.deepStrictEqual(response.body, {_id: id, name: 'Photo'});
  });

  it('returns JSON for parser errors, unknown API routes and database failures', async function() {
    Instant.findById = async() => { throw new Error('Backend connection details'); };
    const malformed = await chai.request(app).post(endpoint).type('json').send('{');
    assertError(malformed, 400, 'INVALID_REQUEST');
    assertError(await chai.request(app).get('/api/v1/unknown'), 404, 'ROUTE_NOT_FOUND');
    const failed = await chai.request(app).get(`${endpoint}/${id}`);
    assertError(failed, 500, 'INTERNAL_ERROR');
    assert.strictEqual(failed.body.message, 'Internal server error.');
  });

  it('rejects a missing image, non-multipart requests and invalid text fields', async function() {
    assertError(await upload(), 400, 'IMAGE_REQUIRED');
    assertError(await chai.request(app).post(endpoint).send({name: 'Photo'}), 400, 'INVALID_MULTIPART');
    const missingAuthor = await chai.request(app).post(endpoint).field('name', 'Photo').attach('file', png, 'a.png');
    assertError(missingAuthor, 400, 'INVALID_FIELD');
    const blankName = await chai.request(app).post(endpoint)
      .field('name', '  ').field('createdBy', 'Test').attach('file', png, 'a.png');
    assertError(blankName, 400, 'INVALID_FIELD');
    assert.deepStrictEqual(saved, []);
    assert.deepStrictEqual(await fs.readdir('src/uploads'), []);
  });

  it('rejects unsupported, corrupt and oversized files before saving', async function() {
    const unsupported = await upload().attach('file', Buffer.from('not an image'), 'a.jpg');
    assertError(unsupported, 415, 'UNSUPPORTED_IMAGE_TYPE');
    const corrupt = await upload().attach('file', png.subarray(0, 24), 'a.png');
    assertError(corrupt, 400, 'INVALID_IMAGE');
    const largeFile = await upload().attach('file', Buffer.alloc(10 * 1024 * 1024 + 1), 'a.jpg');
    assertError(largeFile, 413, 'FILE_TOO_LARGE');
    const largeImage = Buffer.from(png);
    largeImage.writeUInt32BE(5001, 16);
    largeImage.writeUInt32BE(5000, 20);
    assertError(await upload().attach('file', largeImage, 'a.png'), 413, 'IMAGE_TOO_LARGE');
    assert.deepStrictEqual(saved, []);
    assert.deepStrictEqual(await fs.readdir('src/uploads'), []);
  });

  it('accepts JPEG, PNG and GIF by content and gives simultaneous uploads unique filenames', async function() {
    const image = new Jimp(2, 2, 0xffffffff);
    const jpeg = await image.getBufferAsync(Jimp.MIME_JPEG);
    const inputs = [[jpeg, 'jpg'], [png, 'png'], [gif, 'gif']];
    const responses = await Promise.all(inputs.map(([buffer]) => upload().attach('file', buffer, 'a.jpg')));

    assert.strictEqual(saved.length, 3);
    for (let index = 0; index < responses.length; index++) {
      const {status, body} = responses[index];
      const [buffer, extension] = inputs[index];
      assert.strictEqual(status, 200);
      const instant = body.savedInstant;
      const filename = path.basename(instant.uploaded);
      assert(new RegExp(`^photo-[a-f0-9]{32}\\.${extension}$`).test(filename));
      assert.deepStrictEqual(await fs.readFile(path.join('src', 'uploads', filename)), buffer);
      assert.strictEqual(instant.name, 'Photo');
      assert.strictEqual(instant.createdBy, 'Test');
      assert.strictEqual(instant.weight, buffer.length);
      assert.strictEqual(instant.latitude, undefined);
      assert.strictEqual(instant.longitude, undefined);
      assert.strictEqual(instant.uploadFilename, undefined);
    }
    assert.strictEqual(new Set(saved.map(instant => instant.uploadFilename)).size, 3);
  });

  it('retains the original when publishing fails so the job can be recovered', async function() {
    saveError = new Error('Broker offline');
    assertError(await upload().attach('file', png, 'a.png'), 500, 'INTERNAL_ERROR');
    assert.strictEqual(saved.length, 1);
    const original = await fs.readFile(path.join('src', 'uploads', saved[0].uploadFilename));
    assert.deepStrictEqual(original, png);
  });
});
