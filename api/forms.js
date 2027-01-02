// Receives the contact form and the newsletter form, then POSTs JSON to
// the GoHighLevel inbound webhook in HMBC_GHL_WEBHOOK_URL.
// The URL is read per request. A missing value returns 500 and does not
// throw while the project is built.
// Spam checks run only on this POST. Page GET requests are never challenged.

const {
  originAllowed,
  clientIp,
  verifyFormToken,
  tokenErrorMessage,
  turnstileTokenFromBody,
  verifyTurnstile,
  isDuplicateSubmission,
  rememberSubmission,
  forgetSubmission
} = require('../lib/form-protection');

const MAX_BODY = 20000;
const SUCCESS = {
  contact: "Thanks! We'll be in touch soon.",
  newsletter: "Almost done! Check your inbox to confirm your email."
};

module.exports = async function handler(req, res) {
  try {
    await route(req, res);
  } catch (err) {
    const status = err && err.statusCode ? err.statusCode : 500;
    logSafe('Form route failed', err, process.env.HMBC_GHL_WEBHOOK_URL);
    if (res.headersSent) return;
    let error = 'Something went wrong. Please try again.';
    if (status === 413) error = 'That form is too long.';
    if (status === 400) error = 'That form could not be read.';
    send(req, res, status, { ok: false, error: error });
  }
};

async function route(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    send(req, res, 405, { ok: false, error: 'Method not allowed.' });
    return;
  }

  if (!originAllowed(req)) {
    send(req, res, 403, {
      ok: false,
      error: 'This form can only be sent from the Homemade By Colleen website. Call (412) 998-8404 if you need help.'
    });
    return;
  }

  const body = await readBody(req);
  if (honeypotFilled(body)) {
    console.error('Dropped a form submission that filled the honeypot.');
    send(req, res, 200, { ok: true, message: successMessage(body.form_type) });
    return;
  }

  const timing = verifyFormToken(body && body.token);
  if (!timing.ok) {
    send(req, res, 400, { ok: false, error: tokenErrorMessage(timing.reason) });
    return;
  }

  const turnstile = await verifyTurnstile(turnstileTokenFromBody(body), clientIp(req));
  if (!turnstile.ok) {
    send(req, res, 400, {
      ok: false,
      error: 'Please complete the check and try again. You can also call (412) 998-8404.'
    });
    return;
  }

  const parsed = parseSubmission(body, req.headers.referer || req.headers.referrer || '');
  if (parsed.error) {
    send(req, res, 400, { ok: false, error: parsed.error });
    return;
  }

  if (isDuplicateSubmission(parsed.payload.form_type, parsed.payload.email)) {
    send(req, res, 200, { ok: true, message: SUCCESS[parsed.payload.form_type] });
    return;
  }

  const webhookUrl = String(process.env.HMBC_GHL_WEBHOOK_URL || '').trim();
  if (!webhookUrl) {
    console.error('HMBC_GHL_WEBHOOK_URL is not set');
    send(req, res, 500, { ok: false, error: 'HMBC_GHL_WEBHOOK_URL is not set' });
    return;
  }
  if (!isHttpUrl(webhookUrl)) {
    console.error('HMBC_GHL_WEBHOOK_URL is not an http(s) URL');
    send(req, res, 500, { ok: false, error: 'HMBC_GHL_WEBHOOK_URL is not an http(s) URL' });
    return;
  }

  rememberSubmission(parsed.payload.form_type, parsed.payload.email);

  let response;
  try {
    response = await fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(parsed.payload),
      signal: AbortSignal.timeout(8000)
    });
  } catch (err) {
    forgetSubmission(parsed.payload.form_type, parsed.payload.email);
    logSafe('Webhook request failed', err, webhookUrl);
    send(req, res, 502, { ok: false, error: 'Could not deliver the form. Please try again.' });
    return;
  }

  if (!response.ok) {
    forgetSubmission(parsed.payload.form_type, parsed.payload.email);
    console.error('Webhook returned HTTP ' + response.status);
    send(req, res, 502, { ok: false, error: 'Could not deliver the form. Please try again.' });
    return;
  }

  send(req, res, 200, { ok: true, message: SUCCESS[parsed.payload.form_type] });
}

function parseSubmission(body, referer) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'That form could not be read.' };
  }

  const formType = body.form_type;
  if (formType !== 'contact' && formType !== 'newsletter') {
    return { error: 'Unknown form.' };
  }

  const email = normalizeEmail(body.email);
  const pageUrl = httpUrl(body.page_url) || httpUrl(referer);

  if (formType === 'newsletter') {
    const firstName = clip(body.first_name || body.first || body.name, 80);
    if (!firstName) return { error: 'First name and email are required.' };
    if (!email) return { error: 'Enter a valid email address.' };
    return {
      payload: {
        form_type: formType,
        first_name: firstName,
        last_name: '',
        email: email,
        phone: '',
        message: '',
        page_url: pageUrl,
        submitted_at: new Date().toISOString()
      }
    };
  }

  let firstName = clip(body.first_name || body.first, 80);
  let lastName = clip(body.last_name || body.last, 80);
  if (!firstName && !lastName) {
    const split = splitName(clip(body.name, 160));
    firstName = split.first_name;
    lastName = split.last_name;
  } else if (!lastName && /\s/.test(firstName)) {
    const split = splitName(firstName);
    firstName = split.first_name;
    lastName = split.last_name;
  }

  const phone = clip(body.phone, 40);
  const message = clip(body.message, 4000, true);

  if (!firstName && !lastName) {
    return { error: 'Name and email are required.' };
  }
  if (!email) return { error: 'Enter a valid email address.' };

  return {
    payload: {
      form_type: formType,
      first_name: firstName,
      last_name: lastName,
      email: email,
      phone: phone,
      message: message,
      page_url: pageUrl,
      submitted_at: new Date().toISOString()
    }
  };
}

function splitName(full) {
  const parts = String(full || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { first_name: '', last_name: '' };
  return {
    first_name: parts[0].slice(0, 80),
    last_name: parts.slice(1).join(' ').slice(0, 80)
  };
}

function honeypotFilled(body) {
  if (!body || typeof body !== 'object') return false;
  return clip(body.company_website, 200).length > 0;
}

function successMessage(formType) {
  return SUCCESS[formType] || SUCCESS.contact;
}

function normalizeEmail(value) {
  const email = clip(value, 254).toLowerCase();
  if (!email || email.length > 254) return '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return '';
  return email;
}

function clip(value, max, keepNewlines) {
  return stripControls(value, keepNewlines).trim().slice(0, max);
}

function stripControls(value, keepNewlines) {
  return String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f]/g, function (ch) {
    if (keepNewlines && (ch === '\n' || ch === '\r' || ch === '\t')) return ch;
    return '';
  });
}

function httpUrl(value) {
  const text = clip(value, 2000);
  if (!text || !isHttpUrl(text)) return '';
  const url = new URL(text);
  url.username = '';
  url.password = '';
  return url.toString().slice(0, 2000);
}

function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch (err) {
    return false;
  }
}

async function readBody(req) {
  if (req.body != null && req.body !== '') {
    if (typeof req.body === 'string' || Buffer.isBuffer(req.body)) {
      return parseRaw(req.body.toString('utf8'), req.headers['content-type']);
    }
    return req.body;
  }

  const raw = await readRaw(req);
  if (!raw) return {};
  return parseRaw(raw, req.headers['content-type']);
}

function readRaw(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        const err = new Error('payload too large');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function parseRaw(raw, contentType) {
  const type = String(contentType || '');
  const text = String(raw || '');
  if (!text) return {};
  if (type.includes('application/x-www-form-urlencoded')) {
    return Object.fromEntries(new URLSearchParams(text));
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    const error = new Error('invalid json');
    error.statusCode = 400;
    throw error;
  }
}

function wantsHtml(req) {
  const type = String(req.headers['content-type'] || '');
  const accept = String(req.headers.accept || '');
  return type.includes('application/x-www-form-urlencoded') && !accept.includes('application/json');
}

function send(req, res, status, payload) {
  const html = wantsHtml(req);
  res.statusCode = status;
  res.setHeader('Cache-Control', 'no-store');
  if (html) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(renderHtml(status, payload));
    return;
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function renderHtml(status, payload) {
  const title = status === 200 ? 'Received' : 'Please try again';
  const message = escapeHtml(payload.error || payload.message || 'Please try again.');
  return '<!DOCTYPE html>\n' +
    '<html lang="en">\n' +
    '<head>\n' +
    '<meta charset="utf-8">\n' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    '<title>' + title + ' | Homemade By Colleen</title>\n' +
    '<link rel="stylesheet" href="/styles.css">\n' +
    '</head>\n' +
    '<body>\n' +
    '<main id="main" class="band band--paper pad">\n' +
    '<div class="shell shell--narrow">\n' +
    '<h1>Homemade By Colleen</h1>\n' +
    '<p>' + message + '</p>\n' +
    '<p><a href="/">Back to Homemade By Colleen</a></p>\n' +
    '</div>\n' +
    '</main>\n' +
    '</body>\n' +
    '</html>\n';
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function logSafe(label, err, secret) {
  let message = err && err.message ? err.message : 'unknown error';
  if (secret) message = message.split(secret).join('[webhook]');
  console.error(label + ': ' + message);
}
