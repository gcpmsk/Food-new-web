// Phone.Email sends the store tab here after the OTP is verified in its own window.
// The single-use token is handed to the page the customer came from; nothing is rendered or logged.
export function onRequestGet() {
  const nonce = crypto.randomUUID();
  return new Response(
    `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>Satyam Gold</title>
    <p style="font:16px sans-serif;text-align:center;margin-top:30vh">Login ho raha hai…</p>
    <script nonce="${nonce}">
      // A literal plus in a provider token is not a form-space.
      const read=part=>new URLSearchParams(part.slice(1).replaceAll('+','%2B')).get('access_token');
      const token=read(location.search)||read(location.hash);
      let path='/';
      try {
        const resume=JSON.parse(sessionStorage.getItem('sg_login_resume')||'null');
        // Same-site paths only: never follow a stored absolute or protocol-relative URL.
        if(resume&&typeof resume.path==='string'&&/^\\/(?![\\/\\\\])/.test(resume.path)&&!resume.path.startsWith('/phone-callback')) path=resume.path;
        if(token) sessionStorage.setItem('sg_phone_token',JSON.stringify(token));
      } catch {}
      location.replace(path);
    </script>`,
    {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Satyam-Callback': 'phone-v3',
        'Referrer-Policy': 'no-referrer',
        'X-Frame-Options': 'DENY',
        'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; frame-ancestors 'none'`,
      },
    },
  );
}
