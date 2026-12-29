import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const read = (path) => readFileSync('public/' + path, 'utf8');

test('Guest and retail menus hide My Khata; shopkeeper sees statement and bori preview', async (t) => {
  const { window: w } = new JSDOM(read('index.html'), {
    url: 'https://store.test/',
    runScripts: 'outside-only',
  });
  t.after(() => w.close());
  await new Promise((resolve) => w.addEventListener('load', resolve));
  const d = w.document;
  const customer = { name: 'Raj', phone: '9000000000' };
  let shop = null;
  let user = null;
  w.matchMedia = () => ({ matches: false });
  w.eval(read('js/config.js'));
  w.SG.getCustomer = () => user;
  w.SG.getShop = () => shop;
  w.getCachedSettings = async () => ({});
  for (const file of ['icons', 'pickup', 'main']) w.eval(read(`js/${file}.js`));
  await w.renderHeader();
  assert.equal(d.querySelector('#khataBtn'), null);
  user = customer;
  await w.renderHeader();
  assert.equal(d.querySelector('#khataBtn'), null);
  shop = { phone: customer.phone };
  await w.renderHeader();
  assert.equal(d.querySelector('#khataBtn').textContent, 'My Khata');
  const card = d.createElement('div');
  w.SG.setCart([{ id: 1, qty: 9 }]);
  card.innerHTML = w.SGPickup.shopActionsHTML({ id: 1, price: 50 });
  w.SGPickup.handleQty('q-chip', card, card.querySelector('[data-n="10"]'));
  assert.equal(w.SG.cartCount(), 19);
  w.SGPickup.handleQty('q-dec', card);
  assert.equal(w.SG.cartCount(), 18);
  w.SGPickup.handleQty('q-reset', card);
  assert.equal(w.SG.cartCount(), 0);
  w.SGPickup.handleQty('q-chip', card, card.querySelector('[data-n="20"]'));
  w.SGPickup.handleQty('q-inc', card);
  assert.equal(w.SG.cartCount(), 21);
  assert.equal(w.SG.cartTotal(), 1050);
  w.renderKhata(card, [
    { order_number: 'SG-1', total: 100, paid: 25.25 },
    { order_number: 'SG-2', total: 100, paid: 0, excluded: true },
  ]);
  assert.equal(card.querySelector('.khata-summary div:last-child strong').textContent, '₹74.75');
});

test('Phone.Email callback stores the token and returns to a same-site page only', async () => {
  const { onRequestGet } = await import('../functions/phone-callback.js');
  const response = onRequestGet();
  assert.equal(response.headers.get('x-satyam-callback'), 'phone-v3');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const code = (await response.text()).match(/<script[^>]*>([\s\S]*?)<\/script>/)[1];
  const run = (suffix, resume) => {
    const saved = new Map(resume === undefined ? [] : [['sg_login_resume', JSON.stringify(resume)]]);
    const sessionStorage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v) };
    const location = new URL('https://store.test/phone-callback' + suffix);
    let target;
    location.replace = (path) => (target = path);
    new Function('location', 'sessionStorage', code)(location, sessionStorage);
    return { target, token: saved.has('sg_phone_token') ? JSON.parse(saved.get('sg_phone_token')) : null };
  };
  // Literal and escaped plus signs survive, from the query or the fragment.
  assert.deepEqual(run('?access_token=a+b%2Bc%3D', { path: '/pages/track.html?o=SG-1' }), {
    target: '/pages/track.html?o=SG-1',
    token: 'a+b+c=',
  });
  assert.deepEqual(run('#access_token=a%2Bb+c%3D'), { target: '/', token: 'a+b+c=' });
  // Never leave the site, never loop, never store a missing token.
  for (const path of ['//evil.test/', '/\\evil.test', 'https://evil.test/', '/phone-callback?x=1', 5])
    assert.equal(run('?access_token=t', { path }).target, '/');
  assert.deepEqual(run(''), { target: '/', token: null });
});

test('Login opens the provider in its own window and finishes after the callback', async (t) => {
  const { window: w } = new JSDOM('<body></body>', { url: 'https://store.test/', runScripts: 'outside-only' });
  t.after(() => w.close());
  const d = w.document;
  w.HTMLDialogElement.prototype.showModal ??= function () {
    this.open = true;
  };
  w.HTMLDialogElement.prototype.close = function (value) {
    if (!this.open) return;
    this.open = false;
    this.returnValue = value ?? '';
    this.onclose?.();
  };
  let user = null,
    opened = [],
    verified = [];
  w.SG = {
    getCustomer: () => user,
    getShop: () => null,
    setCustomer: (c) => (user = c),
    setCart() {},
    toast() {},
  };
  w.api = async (action, params) => {
    if (action === 'phone.config') return { data: { clientId: '12468569854913964682' } };
    if (action === 'verify') {
      verified.push(params.values.token);
      user = null;
      return { data: { customer: { phone: '9000000001', name: 'Raj' } } };
    }
    if (action === 'session')
      return { data: verified.length ? { customer: { phone: '9000000001', name: 'Raj' }, shop: null } : null };
    return { data: null };
  };
  w.fetch = async () => ({ ok: true, headers: new w.Headers({ 'X-Satyam-Callback': 'phone-v3' }) });
  w.open = (url, name) => (opened.push({ url, name }), { close() {}, focus() {} });
  w.eval(read('js/auth.js'));
  await w.SGAuth.ready;

  await w.openLoginModal();
  const dialog = d.querySelector('.sg-login');
  assert.equal(dialog.querySelector('iframe'), null);
  assert.equal(opened.length, 0);
  assert.equal(dialog.querySelector('h2').textContent, 'Welcome to Satyam Gold');
  assert.equal(dialog.querySelector('.login-provider').hidden, false);
  assert.equal(dialog.querySelector('.login-start span').textContent, 'Sign in With Phone');
  const start = dialog.querySelector('section > button');
  assert.equal(start.disabled, false);
  start.click();
  start.click();
  assert.equal(opened.length, 1);
  const url = new URL(opened[0].url);
  assert.equal(url.origin + url.pathname, 'https://www.phone.email/auth/log-in');
  // The client ID is longer than a safe integer and must stay exact text.
  assert.equal(url.searchParams.get('client_id'), '12468569854913964682');
  assert.equal(url.searchParams.get('redirect_url'), 'https://store.test/phone-callback');
  assert.equal(JSON.parse(w.sessionStorage.getItem('sg_login_resume')).path, '/');
  dialog.close();
  assert.equal(w.sessionStorage.getItem('sg_login_resume'), null);

  // Back from /phone-callback with a token: verify once and sign in.
  await w.openLoginModal('tok+en');
  assert.deepEqual(verified, ['tok+en']);
  assert.equal(user.name, 'Raj');
  assert.equal(d.querySelector('.sg-login'), null);

  user = null;
  const api = w.api;
  w.api = async (action, params) => {
    if (action === 'phone.config') return { data: { inline: true } };
    if (action === 'otp.send') return { data: { sent: true } };
    if (action === 'verify' && params.values.code !== '012345') return { error: { message: 'Galat OTP' } };
    return api(action, params);
  };
  await w.openLoginModal();
  const sms = d.querySelector('.sms');
  assert.equal(sms.hidden, false);
  assert.equal(d.querySelector('.login-provider').hidden, true);
  sms.elements.phone.value = '9000000001';
  const send = () => sms.onsubmit({ preventDefault() {} });
  await send();
  assert.equal(sms.elements.code.disabled, false);
  assert.equal(sms.querySelector('[type=button]').disabled, true);
  sms.elements.code.value = '000000';
  await send();
  assert.equal(user, null);
  assert.match(d.querySelector('.sg-login p').textContent, /Galat OTP/);
  sms.elements.code.value = '012345';
  await send();
  assert.equal(user.name, 'Raj');
  assert.equal(opened.length, 1);
  assert.equal(d.querySelector('.sg-login'), null);
});
