// Issues a signed timing token and the public Turnstile site key.
// GET only. Cache-Control is no-store so tokens are never reused from a cache.

const { createFormToken, turnstileSiteKey } = require('../lib/form-protection');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.statusCode = 405;
    res.end(JSON.stringify({ ok: false, error: 'Method not allowed.' }));
    return;
  }

  res.statusCode = 200;
  res.end(JSON.stringify({
    token: createFormToken(),
    turnstileSiteKey: turnstileSiteKey()
  }));
};
