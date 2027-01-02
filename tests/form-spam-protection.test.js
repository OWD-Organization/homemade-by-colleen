const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const {
  createFormToken,
  resetDuplicateStore,
  TURNSTILE_VERIFY_URL
} = require('../lib/form-protection');
const formsHandler = require('../api/forms');
const tokenHandler = require('../api/form-token');
const { createReq, createRes, parseJson, allowedHeaders } = require('./helpers');

const WEBHOOK = 'https://example.test/ghl-webhook';

function newsletterBody(extra) {
  return Object.assign({
    form_type: 'newsletter',
    first_name: 'Pat',
    email: 'pat@example.com',
    company_website: '',
    page_url: 'https://www.homemadebycolleen.com/',
    token: createFormToken(Date.now() - 3000)
  }, extra || {});
}

function mockFetch(handlers) {
  const calls = [];
  global.fetch = async function (url, options) {
    const href = String(url);
    calls.push({ url: href, options: options || {} });
    if (handlers[href]) return handlers[href](url, options);
    if (href === WEBHOOK) {
      return {
        ok: true,
        status: 200,
        json: async function () { return { ok: true }; }
      };
    }
    throw new Error('unexpected fetch: ' + href);
  };
  return calls;
}

describe('GET /api/form-token', function () {
  const originalEnv = { ...process.env };

  afterEach(function () {
    process.env = { ...originalEnv };
  });

  it('returns a signed token, the site key, and no-store', async function () {
    process.env.TURNSTILE_SITE_KEY = 'site-key-from-env';
    process.env.FORM_TOKEN_SECRET = 'test-secret';
    const req = createReq({ method: 'GET', headers: { accept: 'application/json' } });
    const res = createRes();
    await tokenHandler(req, res);
    const json = parseJson(res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(json.turnstileSiteKey, 'site-key-from-env');
    assert.match(json.token, /^\d+\.[0-9a-f]+$/);
  });

  it('returns an empty site key when TURNSTILE_SITE_KEY is unset', async function () {
    delete process.env.TURNSTILE_SITE_KEY;
    const req = createReq({ method: 'GET' });
    const res = createRes();
    await tokenHandler(req, res);
    const json = parseJson(res);
    assert.equal(json.turnstileSiteKey, '');
    assert.ok(json.token);
  });
});

describe('POST /api/forms spam protection', function () {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;

  beforeEach(function () {
    process.env = { ...originalEnv };
    process.env.HMBC_GHL_WEBHOOK_URL = WEBHOOK;
    process.env.FORM_TOKEN_SECRET = 'test-secret';
    delete process.env.TURNSTILE_SECRET_KEY;
    delete process.env.TURNSTILE_SITE_KEY;
    resetDuplicateStore();
  });

  afterEach(function () {
    process.env = { ...originalEnv };
    global.fetch = originalFetch;
    resetDuplicateStore();
  });

  it('forwards a valid submission to the webhook', async function () {
    const calls = mockFetch({});
    const req = createReq({
      headers: allowedHeaders(),
      body: newsletterBody()
    });
    const res = createRes();
    await formsHandler(req, res);
    const json = parseJson(res);
    assert.equal(res.statusCode, 200);
    assert.equal(json.ok, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, WEBHOOK);
    const payload = JSON.parse(calls[0].options.body);
    assert.equal(payload.form_type, 'newsletter');
    assert.equal(payload.first_name, 'Pat');
    assert.equal(payload.email, 'pat@example.com');
    assert.equal(payload.token, undefined);
    assert.equal(payload.turnstile_token, undefined);
  });

  it('does not forward when the honeypot is filled', async function () {
    const calls = mockFetch({});
    const req = createReq({
      headers: allowedHeaders(),
      body: newsletterBody({ company_website: 'https://spam.example' })
    });
    const res = createRes();
    await formsHandler(req, res);
    const json = parseJson(res);
    assert.equal(res.statusCode, 200);
    assert.equal(json.ok, true);
    assert.equal(calls.length, 0);
  });

  it('rejects a missing timing token', async function () {
    const calls = mockFetch({});
    const body = newsletterBody();
    delete body.token;
    const req = createReq({ headers: allowedHeaders(), body: body });
    const res = createRes();
    await formsHandler(req, res);
    assert.equal(res.statusCode, 400);
    assert.equal(parseJson(res).ok, false);
    assert.equal(calls.length, 0);
  });

  it('rejects a too-fast timing token', async function () {
    const calls = mockFetch({});
    const req = createReq({
      headers: allowedHeaders(),
      body: newsletterBody({ token: createFormToken(Date.now()) })
    });
    const res = createRes();
    await formsHandler(req, res);
    assert.equal(res.statusCode, 400);
    assert.match(parseJson(res).error, /wait a moment/i);
    assert.equal(calls.length, 0);
  });

  it('rejects an expired timing token', async function () {
    const calls = mockFetch({});
    const req = createReq({
      headers: allowedHeaders(),
      body: newsletterBody({ token: createFormToken(Date.now() - (3 * 60 * 60 * 1000)) })
    });
    const res = createRes();
    await formsHandler(req, res);
    assert.equal(res.statusCode, 400);
    assert.match(parseJson(res).error, /expired/i);
    assert.equal(calls.length, 0);
  });

  it('rejects a forged timing token', async function () {
    const calls = mockFetch({});
    const req = createReq({
      headers: allowedHeaders(),
      body: newsletterBody({ token: String(Date.now() - 3000) + '.deadbeef' })
    });
    const res = createRes();
    await formsHandler(req, res);
    assert.equal(res.statusCode, 400);
    assert.equal(parseJson(res).ok, false);
    assert.equal(calls.length, 0);
  });

  it('rejects an invalid Origin', async function () {
    const calls = mockFetch({});
    const req = createReq({
      headers: allowedHeaders({ origin: 'https://evil.example', referer: 'https://evil.example/' }),
      body: newsletterBody()
    });
    const res = createRes();
    await formsHandler(req, res);
    assert.equal(res.statusCode, 403);
    assert.equal(parseJson(res).ok, false);
    assert.equal(calls.length, 0);
  });

  it('suppresses a duplicate submission within 5 minutes', async function () {
    const calls = mockFetch({});
    const first = createReq({ headers: allowedHeaders(), body: newsletterBody() });
    const firstRes = createRes();
    await formsHandler(first, firstRes);
    assert.equal(firstRes.statusCode, 200);
    assert.equal(calls.length, 1);

    const second = createReq({
      headers: allowedHeaders(),
      body: newsletterBody({ token: createFormToken(Date.now() - 4000) })
    });
    const secondRes = createRes();
    await formsHandler(second, secondRes);
    assert.equal(secondRes.statusCode, 200);
    assert.equal(parseJson(secondRes).ok, true);
    assert.equal(calls.length, 1);
  });

  it('forwards when Turnstile verification passes', async function () {
    process.env.TURNSTILE_SECRET_KEY = 'turnstile-secret';
    const calls = mockFetch({
      [TURNSTILE_VERIFY_URL]: async function (url, options) {
        const params = new URLSearchParams(options.body);
        assert.equal(params.get('secret'), 'turnstile-secret');
        assert.equal(params.get('response'), 'ok-token');
        assert.equal(params.get('remoteip'), '203.0.113.10');
        return {
          ok: true,
          status: 200,
          json: async function () { return { success: true }; }
        };
      }
    });
    const req = createReq({
      headers: allowedHeaders({ 'x-forwarded-for': '203.0.113.10, 10.0.0.1' }),
      body: newsletterBody({ turnstile_token: 'ok-token' })
    });
    const res = createRes();
    await formsHandler(req, res);
    assert.equal(res.statusCode, 200);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, TURNSTILE_VERIFY_URL);
    assert.equal(calls[1].url, WEBHOOK);
  });

  it('rejects when Turnstile verification fails', async function () {
    process.env.TURNSTILE_SECRET_KEY = 'turnstile-secret';
    const calls = mockFetch({
      [TURNSTILE_VERIFY_URL]: async function () {
        return {
          ok: true,
          status: 200,
          json: async function () { return { success: false }; }
        };
      }
    });
    const req = createReq({
      headers: allowedHeaders(),
      body: newsletterBody({ turnstile_token: 'bad-token' })
    });
    const res = createRes();
    await formsHandler(req, res);
    assert.equal(res.statusCode, 400);
    assert.equal(parseJson(res).ok, false);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, TURNSTILE_VERIFY_URL);
  });

  it('rejects a missing Turnstile token when the secret is configured', async function () {
    process.env.TURNSTILE_SECRET_KEY = 'turnstile-secret';
    const calls = mockFetch({});
    const req = createReq({
      headers: allowedHeaders(),
      body: newsletterBody()
    });
    const res = createRes();
    await formsHandler(req, res);
    assert.equal(res.statusCode, 400);
    assert.equal(calls.length, 0);
  });
});
