# Pulse API

Core HTTP service powering the Pulse analytics dashboard.

## Endpoints
- `GET /api/v2/metrics` — Authenticated endpoint returning tenant telemetry metrics.
- `POST /internal/export` — Admin-only endpoint (requires `requireAuth` + `admin` role) to export all tenant CSV snapshots.
- `POST /webhooks/stripe` — Billing webhook receiver (HMAC verification planned).

## Environment
Requires `JWT_SECRET` and `PORT` in `.env`.
