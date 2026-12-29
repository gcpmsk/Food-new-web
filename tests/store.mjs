import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { store } from '../server/store.mjs';

test('Satyam database, active-shop statement, COD pickup, payments and logout', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  const sql = readFileSync('postgres/satyam_website.sql', 'utf8');
  await db.exec('create role satyam_app login;');
  await db.exec(sql.replaceAll('satyam_website', 'postgres'));
  await db.exec(readFileSync('postgres/upgrade_login.sql', 'utf8').replaceAll('satyam_website', 'postgres'));
  await db.exec('set role satyam_app');
  const env = {
    ADMIN_USER: 'test',
    ADMIN_PASSWORD: 'short',
    ADMIN_SETUP_CODE: crypto.randomUUID(),
    ADMIN_PEPPER: crypto.randomUUID(),
    PHONE_EMAIL_CLIENT_ID: 'fixture',
  };
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    assert.equal(url, 'https://eapi.phone.email/getuser');
    // The Cloudflare runtime throws on redirect:'error' without a compatibility flag.
    assert.equal(request.redirect, 'manual');
    assert.equal(request.body.get('client_id'), 'fixture');
    const token = request.body.get('access_token');
    if (token === 'expired') return Response.json({ status: 401 });
    return Response.json({
      status: 200,
      country_code: '+91',
      phone_no: token === 'national' ? phone : '+91 ' + phone,
    });
  });
  function client() {
    const headers = new Headers();
    return async (action, params = {}) => {
      const out = new Headers();
      const data = await store(db, { action, ...params }, env, headers, out);
      if (out.has('set-cookie')) headers.set('cookie', out.get('set-cookie').split(';')[0]);
      return data;
    };
  }
  const admin = client(),
    user = client();
  const phone = '9000000001';
  const first = crypto.randomUUID();
  await admin('admin.login', {
    values: {
      username: env.ADMIN_USER,
      password: env.ADMIN_PASSWORD,
      setupCode: env.ADMIN_SETUP_CODE,
      newPassword: first,
    },
  });
  const password = crypto.randomUUID();
  await admin('admin.password', { values: { current: first, newPassword: password } });
  assert.equal(await admin('admin.session'), false);
  await admin('admin.login', { values: { username: env.ADMIN_USER, password } });
  assert.deepEqual(await user('phone.config'), { clientId: 'fixture' });
  await assert.rejects(user('verify', { values: { token: 'expired' } }), /could not confirm/);
  assert.equal(await user('session'), null);
  await user('verify', { values: { token: 'mock-verification' } });
  assert.equal((await user('session')).customer.phone, phone);
  await assert.rejects(user('verify', { values: { token: 'mock-verification' } }), /already been used/);
  await user('verify', { values: { token: 'national' } });
  assert.equal((await user('session')).shop, null);
  await assert.rejects(user('khata'), /Active shopkeeper/);
  const product = (await user('products')).find((p) => p.in_stock);
  const items = [{ id: Number(product.id), qty: 2 }];
  const total = Number(product.price) * 2;
  const retail = await user('order', {
    values: { items, total, address: 'Test street', customer_name: 'Test', pincode: '851204' },
  });
  assert.equal(retail.customer_type, 'retail');
  const area = await admin('admin.save', { table: 'areas', values: { name: 'Test area', own_capacity: 2 } });
  const shop = await admin('admin.save', {
    table: 'shopkeepers',
    values: { phone, shop_name: 'Test store', area_id: area.id },
  });
  assert.equal((await user('session')).shop.phone, phone);
  assert.deepEqual(await user('khata'), []);
  const values = { items, total, customer_type: 'shopkeeper' };
  const bill = await user('order', { values });
  assert.equal(bill.pickup_no, 1);
  assert.equal((await user('order', { values })).pickup_no, 2);
  assert.equal((await user('load')).length, 2);
  assert.equal((await user('track', { number: bill.order_number })).order_number, bill.order_number);
  assert.equal((await admin('admin.list', { table: 'orders' })).length, 3);
  const payment = (amount, receipt) =>
    admin('admin.payment', { id: bill.id, values: { amount: String(amount), receipt } });
  await payment(10.25, 'invoice-1');
  await assert.rejects(payment(2, 'invoice-1'), /duplicate/);
  await assert.rejects(payment(total, 'invoice-2'), /exceeds/);
  await payment(total - 10.25, 'invoice-2');
  const entries = await user('khata');
  assert.equal(entries.length, 2);
  assert.equal(Number(entries.find((o) => o.id === bill.id).paid), total);
  await admin('admin.save', { table: 'shopkeepers', id: shop.id, values: { active: false } });
  assert.equal((await user('session')).shop, null);
  await assert.rejects(user('khata'), /Active shopkeeper/);
  await user('logout');
  assert.equal(await user('session'), null);
});
