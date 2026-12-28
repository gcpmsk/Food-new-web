// Only the initiating same-origin parent receives the short-lived verification result.
export function onRequestGet() {
  const nonce = crypto.randomUUID();
  return new Response(
    `<!doctype html><meta charset="utf-8"><title>Satyam Gold</title>
    <script nonce="${nonce}">
      const token=new URLSearchParams(location.search).get('access_token');
      history.replaceState(null,'',location.pathname);
      if(parent!==window) parent.postMessage({type:'sg-phone',token},location.origin);
    </script>`,
    {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Frame-Options': 'SAMEORIGIN',
        'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; frame-ancestors 'self'`,
      },
    },
  );
}
