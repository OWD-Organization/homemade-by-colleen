const { EventEmitter } = require('events');

function createReq(options) {
  const req = new EventEmitter();
  const opts = options || {};
  req.method = opts.method || 'POST';
  req.headers = Object.assign({
    'content-type': 'application/json',
    accept: 'application/json'
  }, opts.headers || {});
  req.body = opts.body;
  process.nextTick(function () {
    req.emit('end');
  });
  return req;
}

function createRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: '',
    headersSent: false,
    setHeader: function (key, value) {
      this.headers[String(key).toLowerCase()] = value;
    },
    end: function (chunk) {
      this.headersSent = true;
      this.body = chunk == null ? '' : String(chunk);
    }
  };
  return res;
}

function parseJson(res) {
  return JSON.parse(res.body || '{}');
}

function allowedHeaders(extra) {
  return Object.assign({
    origin: 'https://www.homemadebycolleen.com',
    referer: 'https://www.homemadebycolleen.com/'
  }, extra || {});
}

module.exports = {
  createReq: createReq,
  createRes: createRes,
  parseJson: parseJson,
  allowedHeaders: allowedHeaders
};
