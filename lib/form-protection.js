// Shared form spam protection for OWD Vercel sites.
// Checks run only on POST /api/forms. Page GET requests are never challenged.

const crypto = require('crypto');

const MIN_FILL_MS = 2000;
const MAX_FILL_MS = 2 * 60 * 60 * 1000;
const DUPLICATE_TTL_MS = 5 * 60 * 1000;
const PREVIEW_TOKEN_FALLBACK = 'owd-form-token-preview-fallback';
const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

const ALLOWED_HOSTS = {
  'homemadebycolleen.com': true,
  'www.homemadebycolleen.com': true,
  localhost: true,
  '127.0.0.1': true
};

const duplicateStore = new Map();

function tokenSecret() {
  const fromEnv = String(process.env.FORM_TOKEN_SECRET || '').trim();
  if (fromEnv) return fromEnv;
  return PREVIEW_TOKEN_FALLBACK;
}

function createFormToken(now) {
  const issuedAt = String(now == null ? Date.now() : now);
  const signature = crypto.createHmac('sha256', tokenSecret()).update(issuedAt).digest('hex');
  return issuedAt + '.' + signature;
}

function verifyFormToken(token, now) {
  const current = now == null ? Date.now() : now;
  if (token == null || token === '') {
    return { ok: false, reason: 'missing' };
  }
  const value = String(token);
  const parts = value.split('.');
  if (parts.length !== 2) {
    return { ok: false, reason: 'forged' };
  }
  const issuedAt = parts[0];
  const signature = parts[1];
  if (!/^\d+$/.test(issuedAt) || !/^[0-9a-f]+$/i.test(signature)) {
    return { ok: false, reason: 'forged' };
  }

  const expected = crypto.createHmac('sha256', tokenSecret()).update(issuedAt).digest('hex');
  const given = Buffer.from(signature, 'hex');
  const want = Buffer.from(expected, 'hex');
  if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) {
    return { ok: false, reason: 'forged' };
  }

  const age = current - Number(issuedAt);
  if (age < MIN_FILL_MS) {
    return { ok: false, reason: 'too-fast' };
  }
  if (age > MAX_FILL_MS) {
    return { ok: false, reason: 'expired' };
  }
  return { ok: true };
}

function requestHost(req) {
  const origin = headerValue(req, 'origin');
  const referer = headerValue(req, 'referer') || headerValue(req, 'referrer');
  const candidate = origin || referer;
  if (!candidate) return '';
  try {
    return new URL(candidate).hostname.toLowerCase();
  } catch (err) {
    return '';
  }
}

function originAllowed(req) {
  const host = requestHost(req);
  if (!host) return false;
  if (ALLOWED_HOSTS[host]) return true;
  if (host.endsWith('.vercel.app')) return true;
  return false;
}

function clientIp(req) {
  const forwarded = headerValue(req, 'x-forwarded-for');
  if (forwarded) {
    return forwarded.split(',')[0].trim();
  }
  return headerValue(req, 'x-real-ip');
}

function turnstileSecret() {
  return String(process.env.TURNSTILE_SECRET_KEY || '').trim();
}

function turnstileSiteKey() {
  return String(process.env.TURNSTILE_SITE_KEY || '');
}

function turnstileTokenFromBody(body) {
  if (!body || typeof body !== 'object') return '';
  const token = body.turnstile_token || body['cf-turnstile-response'] || body.turnstileToken || '';
  return String(token).trim();
}

async function verifyTurnstile(token, ip) {
  const secret = turnstileSecret();
  if (!secret) {
    return { ok: true, skipped: true };
  }
  if (!token) {
    return { ok: false, reason: 'missing' };
  }

  const params = new URLSearchParams();
  params.set('secret', secret);
  params.set('response', token);
  if (ip) params.set('remoteip', ip);

  let response;
  try {
    response = await fetch(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json'
      },
      body: params.toString(),
      signal: AbortSignal.timeout(8000)
    });
  } catch (err) {
    return { ok: false, reason: 'unavailable' };
  }

  if (!response.ok) {
    return { ok: false, reason: 'unavailable' };
  }

  let payload;
  try {
    payload = await response.json();
  } catch (err) {
    return { ok: false, reason: 'invalid' };
  }

  if (payload && payload.success === true) {
    return { ok: true };
  }
  return { ok: false, reason: 'invalid' };
}

function duplicateKey(formType, email) {
  return String(formType || '') + ':' + String(email || '');
}

function pruneDuplicates(now) {
  const current = now == null ? Date.now() : now;
  duplicateStore.forEach(function (expiresAt, key) {
    if (expiresAt <= current) duplicateStore.delete(key);
  });
}

function isDuplicateSubmission(formType, email, now) {
  pruneDuplicates(now);
  const key = duplicateKey(formType, email);
  return duplicateStore.has(key);
}

function rememberSubmission(formType, email, now) {
  const current = now == null ? Date.now() : now;
  duplicateStore.set(duplicateKey(formType, email), current + DUPLICATE_TTL_MS);
}

function forgetSubmission(formType, email) {
  duplicateStore.delete(duplicateKey(formType, email));
}

function resetDuplicateStore() {
  duplicateStore.clear();
}

function headerValue(req, name) {
  if (!req || !req.headers) return '';
  const value = req.headers[name] || req.headers[name.toLowerCase()];
  if (Array.isArray(value)) return String(value[0] || '').trim();
  return String(value || '').trim();
}

function tokenErrorMessage(reason) {
  if (reason === 'too-fast') {
    return 'Please wait a moment and try again.';
  }
  if (reason === 'expired') {
    return 'This form expired. Refresh the page and try again.';
  }
  return 'Please refresh the page and try again. You can also call (412) 998-8404.';
}

module.exports = {
  MIN_FILL_MS: MIN_FILL_MS,
  MAX_FILL_MS: MAX_FILL_MS,
  DUPLICATE_TTL_MS: DUPLICATE_TTL_MS,
  PREVIEW_TOKEN_FALLBACK: PREVIEW_TOKEN_FALLBACK,
  TURNSTILE_VERIFY_URL: TURNSTILE_VERIFY_URL,
  tokenSecret: tokenSecret,
  createFormToken: createFormToken,
  verifyFormToken: verifyFormToken,
  originAllowed: originAllowed,
  clientIp: clientIp,
  turnstileSecret: turnstileSecret,
  turnstileSiteKey: turnstileSiteKey,
  turnstileTokenFromBody: turnstileTokenFromBody,
  verifyTurnstile: verifyTurnstile,
  isDuplicateSubmission: isDuplicateSubmission,
  rememberSubmission: rememberSubmission,
  forgetSubmission: forgetSubmission,
  resetDuplicateStore: resetDuplicateStore,
  tokenErrorMessage: tokenErrorMessage
};
