// Only the initiating same-origin parent receives the short-lived verification result.
export function onRequestGet() {
  const nonce = crypto.randomUUID();
  return new Response(
    `<!doctype html><meta charset="utf-8"><title>Satyam Gold</title>
    <script nonce="${nonce}">
      // A literal plus in a provider token is not a form-space.
      const read=part=>new URLSearchParams(part.slice(1).replaceAll('+','%2B')).get('access_token');
      const token=read(location.search)||read(location.hash);
      try { history.replaceState(null,'',location.pathname); } catch {}

      if(parent!==window) parent.postMessage({type:'sg-phone',token},location.origin);
    </script>`,
    {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Satyam-Callback': 'phone-v2',
        'Referrer-Policy': 'no-referrer',
        'X-Frame-Options': 'SAMEORIGIN',
        'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; frame-ancestors 'self'`,
      },
    },
  );
}
