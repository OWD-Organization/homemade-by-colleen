# Form spam protection

This is the OWD standard for Vercel client sites. Homemade By Colleen is the reference implementation.

Protection runs only when a visitor submits a form (`POST /api/forms`). Page loads stay ordinary `GET` requests. There is no bot challenge, no middleware gate, and no `robots.txt` change. Googlebot and AI crawlers can still read every public page.

## What changed

1. `GET /api/form-token` returns `{ token, turnstileSiteKey }` with `Cache-Control: no-store`.
2. `forms.js` fetches that token on pages that already have a form, then loads Cloudflare Turnstile only when a site key is present.
3. `POST /api/forms` checks Origin or Referer, the honeypot, the signed timing token, Turnstile (when configured), and duplicate submissions before it forwards JSON to GoHighLevel.
4. The GoHighLevel payload shape is unchanged. Timing tokens and Turnstile tokens stay on this server.

## Vercel environment variables

Set these on the Vercel project for Production and Preview. Do not hardcode keys in HTML.

| Variable | Where it is used | Notes |
|---|---|---|
| `HMBC_GHL_WEBHOOK_URL` | `POST /api/forms` | Existing GoHighLevel inbound webhook. Server only. |
| `TURNSTILE_SITE_KEY` | `GET /api/form-token` | Public site key. Returned to the browser. Leave empty to skip the widget. |
| `TURNSTILE_SECRET_KEY` | `POST /api/forms` | Server only. When set, missing or invalid Turnstile tokens are rejected and not forwarded. |
| `FORM_TOKEN_SECRET` | token issue and verify | Server only. HMAC-SHA256 secret for the timing token. Production must set a long random value. If unset, preview and local use a deterministic fallback so forms still work. |

Turnstile keys come from the Cloudflare dashboard: Turnstile, Add widget, Managed mode. Add `homemadebycolleen.com`, `www.homemadebycolleen.com`, and the Vercel preview host.

Set `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` together. A secret without a site key will reject real browser submissions.

## Checks on POST /api/forms

Order:

1. `Origin`, or `Referer` if Origin is missing, must match `homemadebycolleen.com`, `www.homemadebycolleen.com`, a `*.vercel.app` preview host, or `localhost` / `127.0.0.1`.
2. Honeypot field `company_website`. A filled value returns the normal success message and does not call GoHighLevel.
3. Signed timing token. HMAC-SHA256 of the issue timestamp. Fill time must be at least 2 seconds and at most 2 hours.
4. Turnstile, only when `TURNSTILE_SECRET_KEY` is set. The server POSTs `secret`, `response`, and the client IP from `x-forwarded-for` to `https://challenges.cloudflare.com/turnstile/v0/siteverify`.
5. Existing field validation and the existing GoHighLevel payload.
6. Duplicate suppression for the same `(formType, normalizedEmail)` for 5 minutes, in memory on that serverless instance.

User-facing errors stay short. Responses never include secrets or stack traces.

## Browser behavior

- The Turnstile script loads from `https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit` with `async` and `defer`, and only after `/api/form-token` returns a site key.
- The widget uses managed mode with `appearance: interaction-only` and `size: flexible`, so it stays out of the layout until Cloudflare asks for a check.
- If JavaScript, the token request, or Turnstile fails, the form shows a short fallback that uses the existing phone number `(412) 998-8404`.
- A `<noscript>` note on each form uses the same phone number.

## Rollout steps for another OWD Vercel site

1. Copy `lib/form-protection.js`, `api/form-token.js`, the new checks in `api/forms.js`, the client flow in `forms.js`, and the form CSS.
2. Change the allowed hosts in `originAllowed` to that client's production domains. Keep `*.vercel.app` and localhost for preview and local work.
3. Keep every existing form field and the existing CRM payload. Add only `token` and `turnstile_token` on the way to `/api/forms`. Strip those fields before the CRM webhook.
4. Load Turnstile only when `/api/form-token` returns a site key. Never put the site key in HTML.
5. Add the fallback phone number that already appears on that site. Do not invent contact details.
6. Set `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, and `FORM_TOKEN_SECRET` in Vercel for Production and Preview. Keep the existing CRM webhook variable.
7. Run `npm test`. Confirm a real submission on the preview URL, then confirm a direct `POST /api/forms` without a token is rejected.
8. Do not add GET challenges, bot middleware, or `robots.txt` rules as part of this work.

## Tests

```
npm test
```

The suite covers a valid submission, the honeypot, missing / too-fast / expired / forged timing tokens, an invalid Origin, duplicate suppression, and Turnstile pass / fail with mocked `fetch`.

## Before merging to production

Set these three values on the Vercel project, then redeploy:

- `TURNSTILE_SITE_KEY`
- `TURNSTILE_SECRET_KEY`
- `FORM_TOKEN_SECRET`

`HMBC_GHL_WEBHOOK_URL` must already be set, as it is today.

The privacy policy on this site now says that Cloudflare Turnstile checks a form submission and receives the technical information a browser normally sends, such as an IP address.
