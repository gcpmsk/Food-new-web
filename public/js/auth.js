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

// Phone.Email keeps the OTP in its own session cookie. Browsers drop that cookie inside a
// cross-site iframe (the form then always answers "Wrong code"), so the hosted form must run
// in its own window, as the provider documents. After verification the provider sends this
// tab to /phone-callback, which returns here with a single-use token.
const LOGIN_RESUME = 'sg_login_resume',
  LOGIN_TOKEN = 'sg_phone_token';
const loginStore = {
  get(key) {
    try {
      return JSON.parse(sessionStorage.getItem(key) || 'null');
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  },
  remove(key) {
    try {
      sessionStorage.removeItem(key);
    } catch {}
  },
};

window.openLoginModal = async function (token) {
  if (document.querySelector('.sg-login')) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'khata sg-login';
  dialog.setAttribute('aria-label', 'Satyam Gold login');
  dialog.innerHTML = `<header><h3>Login</h3><button aria-label="Close">&times;</button></header>
    <section>
    <img class="login-logo" alt="" />
    <h2>Welcome to Satyam Gold</h2>
    <div class="login-subtitle">Login with your mobile number to continue</div>
    <p role="status">Login taiyaar ho raha hai…</p>
    <button type="button" class="login-start" disabled>${window.SGIcons?.phone || ''}<span>Sign in With Phone</span></button>
    <div class="login-provider" hidden>
      <svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" fill="none"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/></svg>
      Secured by Phone.Email &middot; SMS OTP
    </div>
    <form hidden class="profile"><label>Aapka naam<input required maxlength="80" autocomplete="name"></label><button class="sg-btn sg-btn-primary">Continue</button></form>
    <form hidden class="sms">
      <label>Mobile number (+91)<input name="phone" type="tel" autocomplete="tel-national" required pattern="[6-9][0-9]{9}" maxlength="10"></label>
      <label hidden>SMS OTP<input name="code" inputmode="numeric" autocomplete="one-time-code" required pattern="[0-9]{6}" maxlength="6" disabled></label>
      <button class="sg-btn sg-btn-primary">OTP bhejein</button>
      <button type="button" hidden>OTP dobara bhejein</button>
      <button type="button" hidden>Number badlein</button>
    </form></section>`;
  const note = dialog.querySelector('p'),
    form = dialog.querySelector('form'),
    start = dialog.querySelector('section > button');
  const logo = dialog.querySelector('.login-logo');
  logo.onerror = () => {
    logo.onerror = null;
    logo.src = '/logo.png?v=4';
  };
  logo.src = document.querySelector('.sg-logo img')?.src || '/logo.png?v=4';
  const provider = dialog.querySelector('.login-provider');
  const buttonLabel = start.querySelector('span');
  const sms = dialog.querySelector('.sms');
  const { phone, code } = sms.elements;
  const [submit, resend, edit] = sms.querySelectorAll('button');
  let timer, retryAt = 0;
  function countdown() {
    const left = Math.ceil((retryAt - Date.now()) / 1000);
    resend.disabled = left > 0 || submit.disabled;
    resend.textContent = left > 0 ? `OTP dobara bhejein (${left}s)` : 'OTP dobara bhejein';
    if (left <= 0) clearInterval(timer);
  }
  function smsStep(sent) {
    phone.readOnly = sent;
    code.disabled = code.parentElement.hidden = resend.hidden = edit.hidden = !sent;
    code.value = '';
    submit.textContent = sent ? 'OTP verify karein' : 'OTP bhejein';
    note.textContent = sent ? 'SMS ka 6 digit OTP daalein.' : 'Apna 10 digit mobile number daalein.';
    (sent ? code : phone).focus();
  }
  edit.onclick = () => smsStep(false);
  resend.onclick = () => sendOrCheck(false);
  sms.onsubmit = (event) => {
    event.preventDefault();
    return sendOrCheck(!code.disabled);
  };
  async function sendOrCheck(checkCode) {
    if (submit.disabled) return;
    submit.disabled = edit.disabled = resend.disabled = phone.disabled = true;
    code.readOnly = true;
    if (checkCode) {
      await verify({ phone: phone.value, code: code.value });
    } else {
      note.textContent = 'OTP bhej rahe hain…';
      const { error } = await api('otp.send', { values: { phone: phone.value } });
      if (!dialog.open) return;
      if (error) note.textContent = error.message;
      else {
        smsStep(true);
        retryAt = Date.now() + 60000;
        clearInterval(timer);
        timer = setInterval(countdown, 1000);
      }
    }
    submit.disabled = edit.disabled = phone.disabled = code.readOnly = false;
    countdown();
  }
  let popupWatch, authUrl = null,
    popup = null;
  dialog.querySelector('header button').onclick = () => dialog.close();
  dialog.onclose = () => {
    clearInterval(timer);
    clearInterval(popupWatch);
    dialog.remove();
    if (dialog.returnValue !== 'done') {
      SG.pendingAdd = null;
      loginStore.remove(LOGIN_RESUME);
      try {
        popup?.close();
      } catch {}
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
  async function prepare() {
    start.disabled = true;
    note.textContent = 'Login taiyaar ho raha hai…';
    const config = await api('phone.config');
    if (!dialog.open) return;
    buttonLabel.textContent = 'Retry';
    if (config.error) {
      start.disabled = false;
      note.textContent = config.error.message;
      return;
    }
    if (config.data.inline) {
      start.hidden = true;
      sms.hidden = false;
      return smsStep(false);
    }
    const callback = await fetch('/phone-callback', { cache: 'no-store', redirect: 'error' }).catch(() => null);
    if (!dialog.open) return;
    start.disabled = false;
    if (!callback?.ok || callback.headers.get('X-Satyam-Callback') !== 'phone-v3') {
      note.textContent =
        'Login callback unavailable. Store admin: Cloudflare domain aur latest deployment check karein.';
      return;
    }
    const url = new URL('https://www.phone.email/auth/log-in');
    url.searchParams.set('client_id', config.data.clientId);
    url.searchParams.set('redirect_url', location.origin + '/phone-callback');
    authUrl = url.href;
    provider.hidden = false;
    showPhonePrompt();
  }
  function showPhonePrompt() {
    buttonLabel.textContent = 'Sign in With Phone';
    note.textContent = 'Verify your number with an SMS OTP in the Phone.Email window.';
  }
  async function verify(values) {
    start.hidden = true;
    note.textContent = 'Mobile verify ho raha hai…';
    let { data, error } = await api('verify', { values });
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
      if (!sms.hidden) {
        code.value = '';
        note.textContent = error.message;
        code.focus();
        return;
      }
      start.hidden = false;
      await prepare();
      if (dialog.open) note.textContent = error.message + ' Dobara login karein.';
      return;
    }
    sms.hidden = true;
    code.value = '';
    if (data.customer.name) return finish(data);
    note.textContent = 'Mobile verified';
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
  // window.open must run directly inside the tap, otherwise mobile browsers block it.
  start.onclick = () => {
    if (!authUrl) return prepare();
    // A second tap must not reload the active OTP challenge.
    if (popup && !popup.closed) {
      popup.focus();
      return;
    }
    if (
      !loginStore.set(LOGIN_RESUME, {
        path: location.pathname + location.search + location.hash,
        pendingAdd: SG.pendingAdd || null,
        at: Date.now(),
      })
    ) {
      note.textContent = 'Browser storage band hai. Private/incognito mode band karke dobara try karein.';
      return;
    }
    const left = Math.max(0, (screen.width - 500) / 2),
      top = Math.max(0, (screen.height - 600) / 2);
    popup = window.open(
      authUrl,
      'peLoginWindow',
      `toolbar=0,scrollbars=1,location=0,statusbar=0,menubar=0,resizable=1,width=500,height=600,top=${top},left=${left}`,
    );
    if (!popup) {
      note.textContent =
        'Verification window block ho gayi. Browser mein is site ke liye pop-ups allow karein (ya Chrome mein site kholein) aur button dobara dabayein.';
      return;
    }
    buttonLabel.textContent = 'Return to verification';
    clearInterval(popupWatch);
    popupWatch = setInterval(() => {
      if (popup && !popup.closed) return;
      clearInterval(popupWatch);
      showPhonePrompt();
    }, 1000);
    note.textContent =
      'Khuli hui window mein mobile number aur sabse naya OTP daalein. Verify hote hi yeh page apne aap login ho jayega. Is page ko band na karein.';
  };
  if (token) await verify({ token });
  else await prepare();
};

// Returned from /phone-callback: finish the login that was started before the redirect.
document.addEventListener('DOMContentLoaded', async () => {
  const token = loginStore.get(LOGIN_TOKEN),
    resume = loginStore.get(LOGIN_RESUME);
  loginStore.remove(LOGIN_TOKEN);
  if (typeof token !== 'string' || !token) return;
  loginStore.remove(LOGIN_RESUME);
  await SGAuth.ready;
  if (resume?.pendingAdd && Date.now() - resume.at < 900000) SG.pendingAdd = resume.pendingAdd;
  openLoginModal(token);
});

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
