require('dotenv').config();
const {randomBytes} = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const {setTimeout: delay} = require('node:timers/promises');
const amqp = require('amqplib');
const chai = require('chai');
const chaiHttp = require('chai-http');
const Jimp = require('jimp');
const mongoose = require('mongoose');
const createApp = require('../../src/app');
const Instant = require('../../src/features/instants/model');
const createResizeJobs = require('../../src/features/instants/resize-jobs');
const {startResizeWorker} = require('../../src/features/instants/resize-worker');
const createResizeJobPublisher = require('../../src/infrastructure/rabbitmq/resize-job-publisher');

const {expect} = chai;
chai.use(chaiHttp);

describe('Instant API with MongoDB', function() {
  let app;
  let dbName;

  before(async function() {
    this.timeout(15000);
    const url = process.env.TEST_MONGODB_SERVER_URL;
    if (!url) this.skip();

    dbName = `instants_test_${randomBytes(8).toString('hex')}`;
    await mongoose.connect(url, {dbName, serverSelectionTimeoutMS: 10000});
    app = createApp({serverUrl: 'http://example.test', resizeJobs: {}});
  });

  after(async function() {
    if (!dbName) return;
    try {
      if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    } finally {
      await mongoose.disconnect();
    }
  });

  it('returns an empty feed for a new database', async function() {
    const response = await chai.request(app).get('/api/v1/instants');
    expect(response).to.have.status(200);
    expect(response.body).to.deep.equal([]);
  });

  it('rejects a creation request without a file', async function() {
    const response = await chai.request(app).post('/api/v1/instants').send({name: 'Photo', createdBy: 'Test'});
    expect(response).to.have.status(400);
    expect(response.body).to.have.property('message');
  });

  it('returns an instant saved in MongoDB', async function() {
    const saved = await Instant.create({
      status: 'Done',
      uploaded: 'http://example.test/photos-original/photo-1574427664032.jpg',
      name: 'Photo',
      createdBy: 'Test',
      weight: 73159,
      height: 140,
      width: 140,
    });

    const response = await chai.request(app).get(`/api/v1/instants/${saved._id}`);
    expect(response).to.have.status(200);
    expect(response.body).to.include({_id: saved.id, name: 'Photo', status: 'Done'});
  });

  it('publishes an upload, processes it and serves its thumbnail using RabbitMQ and MongoDB', async function() {
    this.timeout(20000);
    const url = process.env.TEST_RABBITMQ_SERVER_URL;
    if (!url) this.skip();

    const queueName = dbName;
    const serverUrl = 'http://example.test';
    const publisher = createResizeJobPublisher(url, queueName);
    const resizeJobs = createResizeJobs(publisher.publish);
    const broker = await amqp.connect(url, {timeout: 5000});
    let admin;
    let worker;
    let requests;
    let filename;

    try {
      admin = await broker.createChannel();
      worker = startResizeWorker(url, queueName, serverUrl);
      await worker.ready;
      const application = createApp({
        serverUrl,
        resizeJobs: {
          saveAndPublish(data) {
            filename = data.uploadFilename;
            return resizeJobs.saveAndPublish(data);
          },
        },
      });
      requests = chai.request(application).keepOpen();
      const image = await new Jimp(280, 140, 0x112233ff).getBufferAsync(Jimp.MIME_JPEG);
      const created = await requests.post('/api/v1/instants')
        .field('name', 'Landscape').field('createdBy', 'Integration test')
        .attach('file', image, 'landscape.jpg');
      expect(created).to.have.status(200);
      const id = created.body.savedInstant._id;

      const deadline = Date.now() + 5000;
      let instant;
      do {
        const response = await requests.get(`/api/v1/instants/${id}`);
        expect(response).to.have.status(200);
        instant = response.body;
        if (instant.status !== 'Pending') break;
        await delay(50);
      } while (Date.now() < deadline);

      expect(instant).to.include({status: 'Done', width: 140, height: 70});
      const thumbnail = await requests.get(`/photos/${filename}`);
      expect(thumbnail).to.have.status(200);
      expect(thumbnail.type).to.equal('image/jpeg');
      const written = await Jimp.read(path.join('src', 'instants', filename));
      expect(written.bitmap).to.include({width: 140, height: 70});
      const stored = await Instant.findById(id).select('+resizePublishAt');
      expect(stored.resizePublishAt).to.equal(null);
    } finally {
      if (requests) requests.close();
      await Promise.allSettled([worker && worker.stop(), publisher.close()]);
      try {
        if (admin) await admin.deleteQueue(queueName);
      } finally {
        await broker.close();
        if (filename) {
          await Promise.all([fs.rm(path.join('src', 'uploads', filename), {force: true}),
            fs.rm(path.join('src', 'instants', filename), {force: true})]);
        }
      }
    }
  });
});
