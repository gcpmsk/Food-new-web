import pg from 'pg';
pg.types.setTypeParser(20, (value) => Number(value));
import { AppError } from '../server/validation.mjs';
import { store } from '../server/store.mjs';

export async function onRequest({ request, env, waitUntil }) {
  const headers = new Headers({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  const reply = (value, status = 200) => Response.json(value, { status, headers });
  if (
    request.method !== 'POST' ||
    request.headers.get('Origin') !== new URL(request.url).origin ||
    request.headers.get('Content-Type')?.split(';')[0] !== 'application/json'
  )
    return reply({ error: { message: 'Invalid request' } }, 403);
  let db;
  try {
    const reader = request.body?.getReader();
    if (!reader) throw new AppError('Empty request');
    const decoder = new TextDecoder();
    let body = '',
      bytes = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 3500000) throw new AppError('Upload smaller images', 413);
      body += decoder.decode(value, { stream: true });
    }
    const input = JSON.parse(body + decoder.decode());
    if (!env.HYPERDRIVE?.connectionString)
      throw new AppError('Database binding missing. Contact store support.', 503);
    db = new pg.Client({ connectionString: env.HYPERDRIVE.connectionString, connectionTimeoutMillis: 5000 });
    await db.connect();
    const data = await store(db, input, env, request.headers, headers);
    return reply({ data }, 200);
  } catch (error) {
    if (error instanceof AppError) return reply({ error: { message: error.message } }, error.status);
    if (error.code === '23505')
      return reply({ error: { message: 'Duplicate entry. Check phone or receipt number.' } }, 409);
    console.error('Store request failed', error.code || error.name);
    return reply({ error: { message: 'Service unavailable. Please retry or contact the store.' } }, 503);
  } finally {
    if (db) waitUntil(db.end().catch(() => {}));
  }
}
