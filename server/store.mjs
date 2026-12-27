import { checkout, manage } from './orders.mjs';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import { AppError, check, text } from './validation.mjs';
const hash = (s) => createHash('sha256').update(s).digest();
const active = "status in ('Pending','Accepted','Packed')";
const settings =
  `site_name site_logo hero_tagline footer_tagline footer_text phone_number whatsapp_number email_address business_address gstin favicon_url legal_entity map_embed_url facebook_url instagram_url youtube_url whatsapp_chat_url festival_mode festival_message show_made_with made_with_text primary_color`.split(
    ' ',
  );

async function verifySMS(env, phone, code) {
  const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: secret, TWILIO_VERIFY_SID: service } = env;
  check(sid && secret && service, 'SMS setup pending', 503);
  const body = new URLSearchParams({ To: '+91' + phone, ...(code ? { Code: code } : { Channel: 'sms' }) });
  const url = `https://verify.twilio.com/v2/Services/${service}/${code ? 'VerificationCheck' : 'Verifications'}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { Authorization: 'Basic ' + btoa(sid + ':' + secret) },
    body,
    signal: AbortSignal.timeout(10000),
  });
  const result = await response.json();
  check(
    response.ok && result.status === (code ? 'approved' : 'pending'),
    code ? 'Invalid or expired OTP' : 'SMS could not be sent. Please retry later.',
  );
}

export async function store(db, input, env, headers, out) {
  const { action, values: v = {}, id } = input;
  const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
  const one = async (...args) => (await rows(...args))[0] || null;
  async function transaction(work) {
    await rows('BEGIN');
    try {
      const result = await work();
      await rows('COMMIT');
      return result;
    } catch (e) {
      await rows('ROLLBACK');
      throw e;
    }
  }
  // Database-backed windows work across Cloudflare isolates. No OTPs stored.
  const ip = headers.get('CF-Connecting-IP') || 'local';
  async function limit(key, max, seconds = 600) {
    const { hits } = await one(
      `insert into web_limits as w(bucket,hits,expires) values($1,1,now()+$2*interval '1 second')
      on conflict(bucket) do update set hits=case when w.expires<=now() then 1 else w.hits+1 end,
      expires=case when w.expires<=now() then excluded.expires else w.expires end returning hits`,
      [hash(key).toString('hex'), seconds],
    );
    check(hits <= max, 'Too many attempts. Please wait.', 429);
  }
  const admin = action.startsWith('admin.');
  const cookie = admin ? '__Host-sg_admin' : '__Host-sg_user';
  const token = headers
    .get('cookie')
    ?.split(/;\s*/)
    .find((s) => s.startsWith(cookie + '='))
    ?.slice(cookie.length + 1);
  const digest = (t) => hash(t + (admin ? env.ADMIN_PASSWORD : '')).toString('hex');
  function setCookie(value, seconds) {
    out.set(
      'Set-Cookie',
      `${cookie}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${seconds}`,
    );
  }
  async function issue(phone) {
    const value = randomBytes(32).toString('hex');
    const seconds = admin ? 14400 : 604800;
    await rows('delete from web_sessions where expires<=now() or digest=$1', [digest(token || '')]);
    await rows('delete from web_limits where expires<=now()');
    await rows(`insert into web_sessions values($1,$2,$3,now()+$4*interval '1 second')`, [
      digest(value),
      phone,
      admin,
      seconds,
    ]);
    setCookie(value, seconds);
  }
  async function profile(phone) {
    const customer = await one('select * from customers where phone=$1', [phone]);
    const shop = await one(
      'select id,shop_name,owner_name,phone,address,area_id,pincode,ward from shopkeepers where active and phone=$1',
      [phone],
    );
    return { customer, shop };
  }
  switch (action) {
    case 'settings':
      return rows('select setting_key,setting_value from site_settings where setting_key=any($1::text[])', [
        settings,
      ]);
    case 'products':
      return rows('select * from products order by sort_order,id');
    case 'slides':
      return rows('select * from hero_slides where active order by sort_order,id');
    case 'policy':
      return one('select * from policy_pages where page_key=$1', [input.key]);
    case 'contact': {
      await limit('contact' + ip, 6);
      const name = text(v.name),
        message = text(v.message, 3000);
      check(name && message);
      await rows('insert into contact_messages(name,phone,email,message) values($1,$2,$3,$4)', [
        name,
        text(v.phone, 20),
        text(v.email),
        message,
      ]);
      return true;
    }
    case 'send':
    case 'verify': {
      const phone = text(v.phone, 10);
      check(/^[6-9]\d{9}$/.test(phone), 'Enter a valid mobile number');
      const send = action === 'send';
      await limit(action + ip, send ? 8 : 20);
      await limit(action + phone, send ? 3 : 7);
      if (send) await limit('sms' + phone, 1, 60);
      else check(typeof v.code === 'string' && /^\d{4,10}$/.test(v.code), 'Invalid OTP');
      await verifySMS(env, phone, send ? null : v.code);
      if (send) return true;
      await rows(
        `insert into customers(phone,name) values($1,(select coalesce(nullif(owner_name,''),shop_name) from shopkeepers where active and phone=$1))
        on conflict(phone) do update set last_login=now()`,
        [phone],
      );
      await issue(phone);
      return profile(phone);
    }
    case 'admin.login':
      await limit('admin' + ip, 8);
      check(
        env.ADMIN_USER &&
          env.ADMIN_PASSWORD?.length >= 20 &&
          typeof v.password === 'string' &&
          timingSafeEqual(hash(v.password), hash(env.ADMIN_PASSWORD)) &&
          v.username === env.ADMIN_USER,
        'Invalid credentials',
        401,
      );
      await issue(null);
      return true;
    case 'logout':
    case 'admin.logout':
      if (token) await rows('delete from web_sessions where digest=$1', [digest(token)]);
      setCookie('', 0);
      return true;
  }
  const session =
    token &&
    (await one('select phone from web_sessions where digest=$1 and admin=$2 and expires>now()', [
      digest(token),
      admin,
    ]));
  if (action === 'session') return session ? profile(session.phone) : null;
  if (action === 'admin.session') return !!session;
  check(session, 'Please login again', 401);
  if (admin) return manage(input, { one, rows, transaction }, settings);
  const phone = session.phone;
  switch (action) {
    case 'profile':
      return one(
        `update customers set name=$2,email=coalesce($3,email),default_address=$4,default_pincode=$5,
       default_ward=$6,default_alt_phone=$7 where phone=$1 returning *`,
        [
          phone,
          text(v.name),
          v.email == null ? null : text(v.email),
          text(v.default_address, 500),
          text(v.default_pincode, 8),
          text(v.default_ward),
          text(v.default_alt_phone, 20),
        ],
      );
    case 'name': {
      const name = text(v.name, 80);
      check(name);
      await rows('update customers set name=$1 where phone=$2', [name, phone]);
      return profile(phone);
    }
    case 'history':
    case 'track': {
      const list = await rows(
        `select order_number,items,created_at,status,total,payment_method,payment_status,address,pincode,customer_name,customer_phone,updated_at
        from orders where customer_phone=$1 and ($2::text is null or order_number=$2) order by created_at desc`,
        [phone, action === 'track' ? text(input.number) : null],
      );
      return action === 'track' ? list[0] || null : list;
    }
    case 'likes':
      return rows('select product_id from product_loves where customer_phone=$1', [phone]);
    case 'like':
      return transaction(async () => {
        const changed = await rows(
          input.add
            ? 'insert into product_loves(product_id,customer_phone) values($1,$2) on conflict do nothing returning id'
            : 'delete from product_loves where product_id=$1 and customer_phone=$2 returning id',
          [id, phone],
        );
        return one(
          'update products set loved_by_real=greatest(0,loved_by_real+$2) where id=$1 returning loved_by_real',
          [id, changed.length * (input.add ? 1 : -1)],
        );
      });
    case 'khata': {
      check(
        await one('select id from shopkeepers where phone=$1 and active', [phone]),
        'Active shopkeeper only',
        403,
      );
      return rows(
        'select * from shop_statement where customer_phone=$1 and exists (select 1 from shopkeepers where active and phone=$1) order by created_at desc,id desc',
        [phone],
      );
    }
    case 'area':
    case 'load': {
      const area = await one(
        `select a.*,row_to_json(r) pickup_routes from shopkeepers s join areas a on a.id=s.area_id and a.active
        left join pickup_routes r on r.id=a.route_id and r.active where s.phone=$1 and s.active`,
        [phone],
      );
      if (action === 'area') return area;
      check(area, 'Area unavailable', 403);
      return rows(
        `select (case when area_id=$1 then area_id end) area_id,bags,
        (select json_agg(json_build_object('name',i->>'name','qty',i->>'qty','load_units',i->>'load_units')) from jsonb_array_elements(items) i) items
        from orders where ${active} and (route_id=$2 or ($2 is null and route_id is null and area_id=$1)) order by created_at`,
        [area.id, area.pickup_routes?.id || null],
      );
    }
    case 'order':
      await limit('order' + phone, 20);
      return transaction(() => checkout(phone, v, { one, rows }));
    default:
      throw new AppError('Unknown action');
  }
}
