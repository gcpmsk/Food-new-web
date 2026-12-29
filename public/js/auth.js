// The server cookie is the session. Only display data lives in memory.
window.SGAuth = {
  async refreshCustomer() {
    const { data, error } = await api('session');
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
    <form hidden><label>Aapka naam<input required maxlength="80" autocomplete="name"></label><button class="sg-btn   sg-btn-primary">Continue</button></form></section>`;
  const frame = dialog.querySelector('iframe'),
    note = dialog.querySelector('p'),
    form = dialog.querySelector('form'),
    retry = dialog.querySelector('section button');
  let busy = false;
  dialog.querySelector('header button').onclick = () => dialog.close();
  dialog.onclose = () => {
    removeEventListener('message', receive);
    dialog.remove();
    if (dialog.returnValue !== 'done') SG.pendingAdd = null;
  };
  document.body.append(dialog);
  dialog.showModal();
  function finish(data) {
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
    busy = true;
    retry.disabled = true;
    frame.hidden = true;
    note.textContent = 'Mobile verify ho raha hai…';
    const { data, error } = await api('verify', { values: { token: e.data.token } });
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
    const { data, error } = await api('phone.config');
    retry.disabled = false;
    if (error) {
      note.textContent = error.message;
      return;
    }
    const url = new URL('https://www.phone.email/auth/log-in');
    url.searchParams.set('client_id', data.clientId);
    url.searchParams.set('redirect_url', location.origin + '/phone-callback');
    note.textContent =
      'Mobile aur OTP neeche verify karein. Form na khule to Retry karein ya store se sampark karein.';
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
