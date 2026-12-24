import express, { type ErrorRequestHandler } from 'express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ZodError } from 'zod';
import { config } from './config.ts';
import { HttpError, requireHeader, storable } from './http.ts';
import { apps } from './apps/registry.ts';
import { api } from './routes.ts';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
    });
    // Rejecting unknown host names stops DNS-rebinding attacks on a local server.
    const host = (req.headers.host ?? '').toLowerCase().replace(/:\d+$/, '');
    if (!config.allowedHosts.includes(host)) { res.status(403).send('Host not allowed'); return; }
    next();
  });

  app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); },
    requireHeader, express.json({ limit: '2mb', reviver: storable }), api,
    () => { throw new HttpError(404, 'Not found'); });

  for (const a of apps) if (a.outside) app.use(a.outside);

  const dist = join(import.meta.dirname, '../dist');
  if (existsSync(dist)) {
    app.use(express.static(dist, { index: false }));
    app.get('/{*path}', (_req, res) => res.sendFile(join(dist, 'index.html')));
  }

  const onError: ErrorRequestHandler = (e, _req, res, _next) => {
    let status = e.status ?? 500;
    let message = e.message;
    if (e instanceof ZodError) { status = 400; message = e.issues[0].message; }
    else if (e.code === '23505') { status = 409; message = 'That already exists'; }
    else if (e.code === '23503') { status = 409; message = 'That refers to something that no longer exists'; }
    else if (e.code === '23514' || /^22/.test(e.code ?? '')) { status = 400; message = 'One of the values is not valid'; }
    if (status >= 500) { console.error(e); message = 'Something went wrong on the server'; }
    res.status(status).json({ error: message });
  };
  app.use(onError);
  return app;
}
