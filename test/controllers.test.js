require('dotenv').config();
const {randomBytes} = require('crypto');
const chai = require('chai');
const chaiHttp = require('chai-http');
const mongoose = require('mongoose');
const createApp = require('../src/createApp');
const Instant = require('../src/models/instant');

const {expect} = chai;
chai.use(chaiHttp);

describe('Instant API with MongoDB', function() {
  let app;
  let dbName;

  before(async function() {
    const url = process.env.TEST_MONGODB_SERVER_URL;
    if (!url) this.skip();

    dbName = `instants_test_${randomBytes(8).toString('hex')}`;
    await mongoose.connect(url, {dbName, useNewUrlParser: true, useUnifiedTopology: true});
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
});
