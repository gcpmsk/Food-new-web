// The server cookie is the session. Only display data lives in memory.
let sessionVersion = 0;
window.SGAuth = {
  async refreshCustomer() {
    const version = ++sessionVersion;
    const { data, error } = await api('session');
    if (version !== sessionVersion) return SG.getCustomer();
    if (error) return null;
    const next = data?.customer || null,
      shop = data?.shop || null;
    if (JSON.stringify([SG.getCustomer(), SG.getShop()]) !== JSON.stringify([next, shop]))
      SG.setCustomer(next, shop);
    return next;
  },
  async logout() {
    const { error } = await api('logout');
    if (error) {
      SG.toast(error.message, 'error');
      return false;
    }
    sessionVersion++;
    SG.setCustomer(null);
    SG.setCart([]);
    return true;
  },
};
SGAuth.ready = SGAuth.refreshCustomer();
window.addEventListener('pageshow', (e) => {
  if (e.persisted) SGAuth.refreshCustomer();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) SGAuth.refreshCustomer();
});
setInterval(() => {
  if (!document.hidden && SG.getCustomer()) SGAuth.refreshCustomer();
}, 60000);

window.openLoginModal = async function () {
  if (document.querySelector('.sg-login')) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'khata sg-login';
  dialog.setAttribute('aria-label', 'Satyam Gold login');
  dialog.innerHTML = `<header><h3>Satyam Gold</h3><button aria-label="Close">&times;</button></header>
    <section><p role="status">Phone.Email verification load ho raha hai…</p>
    <iframe title="Phone.Email OTP verification" hidden sandbox="allow-scripts allow-same-origin allow-forms" referrerpolicy="origin"></iframe>
    <button type="button" class="sg-btn sg-btn-outline">Retry verification</button>
    <form hidden><label>Aapka naam<input required maxlength="80" autocomplete="name"></label><button class="sg-btn sg-btn-primary">Continue</button></form></section>`;
  const frame = dialog.querySelector('iframe'),
    note = dialog.querySelector('p'),
    form = dialog.querySelector('form'),
    retry = dialog.querySelector('section button');
  let busy = false;
  dialog.querySelector('header button').onclick = () => dialog.close();
  dialog.onclose = () => {
    removeEventListener('message', receive);
    dialog.remove();
    if (dialog.returnValue !== 'done') {
      SG.pendingAdd = null;
      if (!form.hidden) SGAuth.refreshCustomer();
    }
  };
  document.body.append(dialog);
  dialog.showModal();
  function finish(data) {
    sessionVersion++;
    dialog.close('done');
    SG.setCustomer(data.customer, data.shop);
    SG.toast('Namaste ' + data.customer.name, 'success');
    SG.afterLogin?.();
  }
  async function receive(e) {
    if (
      !dialog.open ||
      busy ||
      e.origin !== location.origin ||
      e.source !== frame.contentWindow ||
      e.data?.type !== 'sg-phone'
    )
      return;
    if (!e.data.token) {
      frame.hidden = true;
      note.textContent = 'Phone.Email se confirmation nahi mila. Retry verification dabayein.';
      return;
    }
    busy = true;
    retry.disabled = true;
    frame.hidden = true;
    note.textContent = 'Mobile verify ho raha hai…';
    let { data, error } = await api('verify', { values: { token: e.data.token } });
    // Confirm that the browser accepted the HttpOnly cookie before showing a logged-in account.
    if (!error) {
      const session = await api('session');
      if (session.error || !session.data?.customer || session.data.customer.phone !== data?.customer?.phone) {
        error = session.error || {
          message: 'Verification complete, lekin login save nahi hua. Site cookies allow karke retry karein.',
        };
      } else data = session.data;
    }
    if (!dialog.open) return SGAuth.refreshCustomer();
    if (error) {
      busy = false;
      retry.disabled = false;
      note.textContent = error.message;
      return;
    }
    if (data.customer.name) return finish(data);
    note.textContent = 'Mobile verified';
    retry.hidden = true;
    form.hidden = false;
    sessionVersion++;
    form.querySelector('input').focus();
  }
  form.onsubmit = async (e) => {
    e.preventDefault();
    const { data, error } = await api('name', { values: { name: form.querySelector('input').value.trim() } });
    if (error) note.textContent = error.message;
    else if (dialog.open) finish(data);
  };
  retry.onclick = async () => {
    retry.disabled = true;
    frame.hidden = true;
    note.textContent = 'Phone.Email verification load ho raha hai…';
    const [config, callback] = await Promise.all([
      api('phone.config'),
      fetch('/phone-callback', { cache: 'no-store', redirect: 'error' }).catch(() => null),
    ]);
    if (!dialog.open) return;
    const { data, error } = config;
    retry.disabled = false;
    if (error) {
      note.textContent = error.message;
      return;
    }
    if (!callback?.ok || callback.headers.get('X-Satyam-Callback') !== 'phone-v2') {
      note.textContent =
        'Login callback unavailable. Store admin: Cloudflare domain aur deployment check karein.';
      return;
    }
    const url = new URL('https://www.phone.email/auth/log-in');
    url.searchParams.set('client_id', data.clientId);
    url.searchParams.set('redirect_url', location.origin + '/phone-callback');
    note.textContent =
      'Sirf sabse naya OTP daalein. SMS dekhne ke baad isi form mein laut kar submit karein. Retry se verification dobara shuru hoga.';
    frame.hidden = false;
    frame.src = url.href;
  };
  addEventListener('message', receive);
  retry.click();
};

// Cached settings
let _settingsCache = null;
window.getCachedSettings = async function (forceRefresh = false) {
  if (_settingsCache && !forceRefresh) return _settingsCache;
  const { data } = await api('settings');
  const obj = {};
  (data || []).forEach((r) => (obj[r.setting_key] = r.setting_value));
  _settingsCache = obj;
  return obj;
};
