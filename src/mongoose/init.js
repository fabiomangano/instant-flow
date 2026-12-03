const mongoose = require('mongoose');

function connect(url) {
  return mongoose.connect(url);
}

function disconnect() {
  return mongoose.disconnect();
}

module.exports = {connect, disconnect};
