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
