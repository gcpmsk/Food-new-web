export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const token = url.searchParams.get('access_token') || '';
  const origin = url.origin;

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>Verifying…</title>
</head>
<body style="font-family:sans-serif;text-align:center;padding:40px;">
  <p>Mobile verify ho gaya hai. Yeh window band ho rahi hai…</p>
  <script>
    (function () {
      const token = ${JSON.stringify(token)};
      const origin = ${JSON.stringify(origin)};
      const msg = { type: 'sg-phone', token };
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(msg, origin);
          window.close();
          return;
        }
      } catch (e) {}
      try {
        if (window.parent && window.parent !== window) {
          window.parent.postMessage(msg, origin);
          return;
        }
      } catch (e) {}
      location.replace('/');
    })();
  </script>
</body>
</html>`;

  return new Response(html, {
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
}
