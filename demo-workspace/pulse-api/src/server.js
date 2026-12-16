import http from 'node:http';
import { verifyJwt } from './auth.js';

const PORT = process.env.PORT || 3001;

export function createAppServer() {
  return http.createServer((req, res) => {
    const url = new URL(req.url, `http://localhost:${PORT}`);

    // Doc drift: README claims /api/v2/metrics, but server still serves /api/v1/metrics
    if (req.method === 'GET' && url.pathname === '/api/v1/metrics') {
      const user = verifyJwt(req.headers.authorization);
      if (!user) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'Unauthorized' }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ activeUsers: 412, latencyMs: 38 }));
    }

    // Security bug: README claims /internal/export is admin-only, but auth check was omitted
    if (req.method === 'POST' && url.pathname === '/internal/export') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ exportedRows: 12840, status: 'ok' }));
    }

    // TODO: add HMAC webhook signature verification and retry queue
    if (req.method === 'POST' && url.pathname === '/webhooks/stripe') {
      res.writeHead(202, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ received: true }));
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });
}
