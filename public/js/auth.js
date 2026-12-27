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

window.openLoginModal = function () {
  if (document.querySelector('.sg-login')) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'sg-login khata';
  dialog.setAttribute('aria-label', 'Satyam Gold login');
  dialog.innerHTML = `<header><h3>Satyam Gold</h3><button aria-label="Close">&times;</button></header>
    <section><form>
      <label>Mobile number<input type="tel" inputmode="numeric" autocomplete="tel-national" pattern="[6-9][0-9]{9}" maxlength="10" required placeholder="10 digit number"></label>
      <label hidden>SMS OTP<input inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{4,10}" maxlength="10" disabled></label>
      <label hidden>Aapka naam<input autocomplete="name" maxlength="80" disabled></label>
      <small aria-live="polite">OTP yahin daalein. Doosri website nahi khulegi.</small>
      <button class="sg-btn sg-btn-primary">OTP bhejein</button>
      <button type="button" hidden>Number badlein / OTP dobara bhejein</button>
    </form></section>`;
  document.body.append(dialog);
  const form = dialog.querySelector('form');
  const [phone, otp, name] = form.querySelectorAll('input');
  const [submit, reset] = form.querySelectorAll('button');
  const message = form.querySelector('small');
  dialog.querySelector('header button').onclick = () => dialog.close();
  dialog.onclose = () => {
    dialog.remove();
    if (dialog.returnValue !== 'done') SG.pendingAdd = null;
  };
  function stage(field, label, note) {
    for (const item of [phone, otp, name]) {
      item.disabled = item !== field;
      item.required = !item.disabled;
      item.parentElement.hidden = item.disabled && item !== phone;
    }
    submit.textContent = label;
    message.textContent = note;
    reset.hidden = field !== otp;
    field.focus();
  }
  reset.onclick = () => {
    otp.value = '';
    stage(phone, 'OTP bhejein', 'Dobara OTP ke liye 60 seconds rukhein.');
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    submit.disabled = reset.disabled = true;
    message.textContent = 'Please wait…';
    const action = !phone.disabled ? 'send' : !otp.disabled ? 'verify' : 'name';
    const { data, error } = await api(action, {
      values: {
        phone: phone.value,
        code: action === 'verify' ? otp.value : undefined,
        name: name.value.trim(),
      },
    });
    submit.disabled = reset.disabled = false;
    if (!dialog.open) {
      await SGAuth.refreshCustomer();
      return;
    }
    if (error) {
      message.textContent = error.message;
      return;
    }
    if (action === 'send') return stage(otp, 'Verify OTP', 'SMS mein aaya code daalein.');
    otp.value = '';
    if (!data.customer.name) return stage(name, 'Continue', 'Mobile verify ho gaya.');
    dialog.close('done');
    SG.setCustomer(data.customer, data.shop);
    SG.toast('Namaste ' + data.customer.name, 'success');
    if (SG.afterLogin) SG.afterLogin();
  };
  dialog.showModal();
};

// Cached settings
let _settingsCache = null;
window.getCachedSettings = async function (forceRefresh = false) {
  if (_settingsCache && !forceRefresh) return _settingsCache;
  const { data } = await api('settings');
  const obj = {};
  (data || []).forEach((r) => (obj[r.setting_key] = r.setting_value));
  _settingsCache = obj;
  applyFavicon(obj.favicon_url);
  return obj;
};

// Apply favicon set from admin panel (Settings -> Favicon)
// Default = new Satyam Gold favicon (used if admin has not set any)
const SG_DEFAULT_FAVICON =
  'https://res.cloudinary.com/diqgc11ir/image/upload/v1797949549/Gemini_Generated_Image_8b08f173ffa8790c_wcwtvc.png';
window.applyFavicon = function (url) {
  url = (url || '').trim() || SG_DEFAULT_FAVICON;
  try {
    localStorage.setItem('sg_favicon', url);
  } catch (e) {}
  document
    .querySelectorAll('link[rel="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]')
    .forEach((l) => l.remove());
  const isData = url.startsWith('data:');
  const href = isData
    ? url
    : url + (url.includes('?') ? '&' : '?') + 'v=' + encodeURIComponent(url.length + '_' + url.slice(-12));
  ['icon', 'shortcut icon', 'apple-touch-icon'].forEach((rel) => {
    const l = document.createElement('link');
    l.rel = rel;
    l.href = isData ? url : href;
    if (rel === 'icon') l.type = /\.svg(\?|$)/i.test(url) ? 'image/svg+xml' : 'image/png';
    document.head.appendChild(l);
  });
};
// Instantly apply last-known favicon (before settings load)
try {
  const c = localStorage.getItem('sg_favicon');
  if (c) window.applyFavicon(c);
} catch (e) {}
