import { checkout, manage } from './orders.mjs';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import { AppError, check, text } from './validation.mjs';
const hash = (s) => createHash('sha256').update(s).digest();
const active = "status in ('Pending','Accepted','Packed')";
const settings =
  `site_name brand_logo hero_tagline footer_tagline footer_text phone_number whatsapp_number email_address business_address gstin brand_icon legal_entity map_embed_url facebook_url instagram_url youtube_url whatsapp_chat_url festival_mode festival_message show_made_with made_with_text primary_color`.split(
    ' ',
  );

function inlineLogin(env) {
  if (env.OTP_PROVIDER !== 'twilio') return false;
  check(/^AC[a-f0-9]{32}$/i.test(env.TWILIO_ACCOUNT_SID) && env.TWILIO_AUTH_TOKEN &&
    /^VA[a-f0-9]{32}$/i.test(env.TWILIO_VERIFY_SERVICE_SID), 'SMS login setup incomplete.', 503);
  return true;
}

async function smsRequest(env, phone, code) {
  const to = '+91' + phone;
  const endpoint = code ? 'VerificationCheck' : 'Verifications';
  const url = `https://verify.twilio.com/v2/Services/${env.TWILIO_VERIFY_SERVICE_SID}/${endpoint}`;
  let response, result;
  try {
    response = await fetch(url, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(12000),
      headers: { Authorization: 'Basic ' + btoa(env.TWILIO_ACCOUNT_SID + ':' + env.TWILIO_AUTH_TOKEN) },
      body: new URLSearchParams(code ? { To: to, Code: code } : { To: to, Channel: 'sms' }),
    });
    result = await response.json();
  } catch {
    throw new AppError('SMS service unavailable. Please retry.', 502);
  }
  check(response.status !== 429, 'Too many attempts. Please wait.', 429);
  if (code && response.status === 404 && result?.code === 20404)
    throw new AppError('OTP expire ho gaya ya use ho chuka hai. Naya OTP mangayein.');
  check(response.ok && result?.to === to && result.service_sid === env.TWILIO_VERIFY_SERVICE_SID &&
    /^VE[a-f0-9]{32}$/i.test(result.sid), 'SMS service unavailable. Please retry.', 502);
  if (code) check(result.status === 'approved', 'Galat OTP. SMS mein aaya code dobara daalein.');
  else check(result.status === 'pending', 'SMS could not be sent.', 502);
  return result.sid;
}

function clientId(env) {
  // Numeric client IDs exceed Number.MAX_SAFE_INTEGER. Never coerce them to numbers.
  const id = typeof env.PHONE_EMAIL_CLIENT_ID === 'string' && env.PHONE_EMAIL_CLIENT_ID.trim();
  check(id, 'Phone.Email client ID missing. Contact store support.', 503);
  return id;
}

async function verifiedPhone(env, token) {
  check(
    typeof token === 'string' && token.length > 0 && token.length < 4096 && !/\s/.test(token),
    'Verification link incomplete. Restart Phone.Email verification.',
  );
  const body = new FormData();
  body.set('client_id', clientId(env));
  body.set('access_token', token);
  let response, result;
  try {
    response = await fetch('https://eapi.phone.email/getuser', {
      method: 'POST',
      body,
      // Workers reject redirect:'error' unless a compatibility flag is set. A redirect is
      // returned as-is and fails the status check below instead of being followed.
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
    });
    if (response.ok) result = await response.json();
  } catch (error) {
    console.error('Phone.Email getuser failed', error?.name);
    throw new AppError('Phone.Email did not respond. Please try again.', 502);
  }
  check(response.status !== 429, 'Phone.Email request limit reached. Wait before retrying.', 429);
  check(response.status < 500, 'Phone.Email temporarily unavailable.', 502);
  check(
    response.ok && Number(result?.status) === 200,
    'Phone.Email could not confirm this login. Start again with a new code.',
  );
  const country = String(result.country_code ?? '').trim();
  const number = String(result.phone_no ?? '')
    .trim()
    .replace(/[ ()-]/g, '');
  const match = /^(?:\+?91|0)?([6-9]\d{9})$/.exec(number);
  check(/^\+?91$/.test(country) && match, 'Phone.Email did not return a valid Indian mobile number.');
  return match[1];
}

// Web Crypto performs password stretching; a separate Cloudflare secret peppers the verifier.
async function derive(password, salt, pepper) {
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', bytes.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: bytes.encode(salt), iterations: 100000, hash: 'SHA-256' },
    key,
    256,
  );
  return createHmac('sha256', pepper).update(new Uint8Array(bits)).digest('hex');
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
  const digest = (t) => hash(t + (admin ? env.ADMIN_PEPPER : '')).toString('hex');
  async function checkAdmin(password, setupCode) {
    check(env.ADMIN_PEPPER?.length >= 32 && env.ADMIN_USER, 'Admin setup pending', 503);
    check(typeof password === 'string' && password.length <= 200, 'Invalid credentials');
    const record = await one('select * from admin_credential where singleton for update');
    if (record) {
      const actual = await derive(password, record.salt, env.ADMIN_PEPPER);
      check(timingSafeEqual(hash(actual), hash(record.verifier)), 'Invalid credentials');
    } else {
      check(
        env.ADMIN_PASSWORD && timingSafeEqual(hash(password), hash(env.ADMIN_PASSWORD)),
        'Invalid credentials',
      );
      if (password.length < 20)
        check(
          typeof setupCode === 'string' &&
            env.ADMIN_SETUP_CODE?.length >= 24 &&
            timingSafeEqual(hash(setupCode), hash(env.ADMIN_SETUP_CODE)),
          'Enter your private setup code',
        );
    }
    return record;
  }
  async function savePassword(password, old) {
    check(
      typeof password === 'string' && password.length >= 20 && password.length <= 200 && password !== old,
      'Choose a different password, 20 to 200 characters',
    );
    const salt = randomBytes(24).toString('hex');
    const verifier = await derive(password, salt, env.ADMIN_PEPPER);
    await rows(
      `insert into admin_credential(salt,verifier) values($1,$2) on conflict(singleton) do update set salt=$1,verifier=$2,updated_at=now()`,
      [salt, verifier],
    );
    await rows('delete from web_sessions where admin');
  }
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
    case 'phone.config': {

      const ready = await one(`select to_regclass('public.phone_login_used') is not null as installed`);
      check(ready.installed, 'Store login setup incomplete. Ask the admin to run upgrade_login.sql.', 503);
      return inlineLogin(env) ? { inline: true } : { clientId: clientId(env) };
    }
    case 'otp.send': {
      check(inlineLogin(env), 'SMS login unavailable.', 503);
      check(typeof v.phone === 'string' && /^[6-9]\d{9}$/.test(v.phone), 'Invalid mobile number');
      await limit('sms-ip:' + ip, 8);
      await limit('sms-cooldown:' + v.phone, 1, 60);
      await limit('sms-number:' + v.phone, 5, 3600);
      await smsRequest(env, v.phone);
      return { sent: true };
    }
    case 'verify': {
      await limit('verify' + ip, 20);
      let phone, receipt;
      if (inlineLogin(env)) {
        check(typeof v.phone === 'string' && /^[6-9]\d{9}$/.test(v.phone), 'Invalid mobile number');
        check(typeof v.code === 'string' && /^\d{6}$/.test(v.code), '6 digit OTP daalein.');
        await limit('sms-check:' + v.phone, 6);
        phone = v.phone;
        receipt = 'twilio:' + await smsRequest(env, phone, v.code);
      } else {
        phone = await verifiedPhone(env, v.token);
        receipt = v.token;
      }
      // Persist the single-use receipt and session together or roll both back.
      return transaction(async () => {
        const used = await db.query(
          'insert into phone_login_used(digest) values($1) on conflict do nothing',
          [hash(receipt).toString('hex')],
        );
        check(
          (used.rowCount ?? used.affectedRows) === 1,
          'This verification has already been used. Please start again.',
        );
        await rows(
          `insert into customers(phone,name) values($1,(select coalesce(nullif(owner_name,''),shop_name) from shopkeepers where active and phone=$1))
        on conflict(phone) do update set last_login=now()`,
          [phone],
        );
        await issue(phone);
        return profile(phone);
      });
    }
    case 'admin.login':
      await limit('admin' + ip, 8);
      check(v.username === env.ADMIN_USER, 'Invalid credentials');
      return transaction(async () => {
        await rows('select pg_advisory_xact_lock(921, 100)');
        const saved = await checkAdmin(v.password, v.setupCode);
        if (!saved && v.password.length < 20) {
          if (!v.newPassword) return { setup: true };
          await savePassword(v.newPassword, v.password);
        }
        await issue(null);
        return { ok: true };
      });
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
  if (action === 'admin.password') {
    await limit('password' + ip, 6);
    return transaction(async () => {
      await rows('select pg_advisory_xact_lock(921, 100)');
      await checkAdmin(v.current);
      await savePassword(v.newPassword, v.current);
      setCookie('', 0);
      return true;
    });
  }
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
