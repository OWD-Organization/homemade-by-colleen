# Homemade By Colleen

Static site for Homemade By Colleen, deployed on Vercel.

## Form spam protection

The contact and newsletter forms post to `/api/forms`. Spam checks run only on that submission. Page loads are not challenged.

Setup, env vars, and the rollout steps for other OWD Vercel sites are in [docs/form-spam-protection.md](docs/form-spam-protection.md).

Required Vercel env vars before production:

- `HMBC_GHL_WEBHOOK_URL`
- `TURNSTILE_SITE_KEY`
- `TURNSTILE_SECRET_KEY`
- `FORM_TOKEN_SECRET`

## Tests

```
npm test
```
