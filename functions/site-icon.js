import pg from 'pg';
export async function onRequest({ env, request, waitUntil }) {
  const db = new pg.Client({
    connectionString: env.HYPERDRIVE.connectionString,
    connectionTimeoutMillis: 4000,
  });
  const fallback = new URL('/icon-512.png?v=4', request.url);
  try {
    await db.connect();
    const { rows } = await db.query(
      "select setting_value from site_settings where setting_key='brand_icon'",
    );
    const value = rows[0]?.setting_value || '';
    if (value.startsWith('data:image/png;base64,')) {
      const bytes = Uint8Array.from(atob(value.split(',')[1]), (c) => c.charCodeAt(0));
      return new Response(bytes, {
        headers: {
          'Content-Type': 'image/png',
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'public,max-age=300',
        },
      });
    }
    if (value.startsWith('https://') && new URL(value).pathname !== '/site-icon')
      return Response.redirect(value, 302);
  } catch {
    /* Keep a local icon available during maintenance. */
  } finally {
    waitUntil(db.end().catch(() => {}));
  }
  return Response.redirect(fallback.href, 302);
}
