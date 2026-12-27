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
  await db.exec('set role satyam_app');
  const env = {
    ADMIN_USER: 'test',
    ADMIN_PASSWORD: crypto.randomUUID(),
    TWILIO_ACCOUNT_SID: 'test',
    TWILIO_AUTH_TOKEN: 'fake',
    TWILIO_VERIFY_SID: 'test',
  };
  t.mock.method(globalThis, 'fetch', async (_, request) =>
    Response.json({ status: request.body.has('Code') ? 'approved' : 'pending' }),
  );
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
  await admin('admin.login', { values: { username: env.ADMIN_USER, password: env.ADMIN_PASSWORD } });
  await user('send', { values: { phone } });
  await user('verify', { values: { phone, code: '123456' } });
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
