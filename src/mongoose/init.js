const mongoose = require('mongoose');

function connect(url) {
  return mongoose.connect(url, {useNewUrlParser: true, useUnifiedTopology: true});
}

function disconnect() {
  return mongoose.disconnect();
}

module.exports = {connect, disconnect};
