import { AppError, text } from './validation.mjs';

export async function checkout(phone, v, { one, rows }) {
  const shop = await one(
    `select s.*,a.name area_name,a.own_capacity,r.id route_id,r.name route_name,r.capacity
    from shopkeepers s left join areas a on s.area_id=a.id and a.active
    left join pickup_routes r on r.id=a.route_id and r.active where s.phone=$1 and s.active`,
    [phone],
  );
  if (!!shop !== (v.customer_type === 'shopkeeper'))
    throw new AppError('Profile changed. Refresh and retry.');
  if (!Array.isArray(v.items) || !v.items.length || v.items.length > 100) throw new AppError('Check cart');
  const ids = v.items.map((i) => i.id);
  const products = await rows(
    'select id,name,price,weight,load_units,image_url from products where in_stock and id=any($1::bigint[]) for share',
    [ids],
  );
  if (products.length !== ids.length) throw new AppError('Check product availability');
  let paise = 0,
    bags = 0;
  const items = v.items.map(({ id, qty }) => {
    const p = products.find((p) => Number(p.id) === id);
    if (!p || !Number.isInteger(qty) || qty < 1 || qty > 5000) throw new AppError('Check quantity');
    paise += Math.round(Number(p.price) * 100) * qty;
    bags += Math.ceil(qty * Number(p.load_units));
    return { ...p, id, qty, price: Number(p.price) };
  });
  if (bags > 5000 || paise > 9999999999) throw new AppError('Order too large. Please split it.');
  if (paise !== Math.round(Number(v.total) * 100)) throw new AppError('Prices changed. Rebuild your cart.');
  let pickup = null;
  if (shop?.area_name) {
    // Serialize allocation for a shared route, or for one independent area.
    await rows('select pg_advisory_xact_lock($1::bigint)', [shop.route_id || -shop.area_id]);
    const { count } = await one(
      `select coalesce(sum(bags),0) as count from orders where status in ('Pending','Accepted','Packed')
      and (route_id=$1::bigint or ($1 is null and route_id is null and area_id=$2))`,
      [shop.route_id, shop.area_id],
    );
    pickup = 1 + Math.floor(Number(count) / (shop.capacity || shop.own_capacity));
  }
  const name = shop ? shop.owner_name || shop.shop_name : text(v.customer_name);
  const address = shop ? shop.address : text(v.address, 500);
  const pin = shop ? shop.pincode : text(v.pincode, 6);
  if (!shop && (!name || !address || !/^\d{6}$/.test(pin))) throw new AppError('Check address and PIN');
  return one(
    `insert into orders(order_number,customer_phone,customer_name,address,pincode,ward_no,alt_phone,items,subtotal,total,
    payment_status,customer_type,shop_name,area_id,area_name,route_id,route_name,bags,pickup_no,customer_email)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,'COD',$10,$11,$12,$13,$14,$15,$16,$17,$18) returning *`,
    [
      'SG-' + crypto.randomUUID().slice(0, 18).toUpperCase(),
      phone,
      name,
      address,
      pin,
      shop ? shop.ward : text(v.ward_no),
      text(v.alt_phone, 20),
      JSON.stringify(items),
      paise / 100,
      shop ? 'shopkeeper' : 'retail',
      shop?.shop_name,
      shop?.area_id,
      shop?.area_name,
      shop?.route_id,
      shop?.route_name,
      shop ? bags : 0,
      pickup,
      text(v.customer_email),
    ].map((x) => x ?? null),
  );
}

// Only the identifiers defined here may enter the generated statements.
const entities = {
  products:
    'name description image_url mrp price weight category in_stock sort_order loved_by_base load_units',
  hero_slides: 'image_url title subtitle button_text button_link sort_order active',
  areas: 'name pincode route_id own_capacity active',
  shopkeepers: 'shop_name owner_name phone area_id address pincode ward active notes',
  pickup_routes: 'name vehicle_name capacity active',
};
const sort = {
  products: 'sort_order',
  hero_slides: 'sort_order',
  areas: 'name',
  shopkeepers: 'created_at desc',
  pickup_routes: 'id',
  orders: 'created_at desc',
  customers: 'last_login desc',
  policy_pages: 'id',
  contact_messages: 'created_at desc',
};
const statuses = [
  'Pending',
  'Accepted',
  'Packed',
  'Shipped',
  'Out for Delivery',
  'Delivered',
  'Rejected',
  'Cancelled',
];
export async function manage(
  { action, table, id, values: v, routeId, areaId },
  { one, rows, transaction },
  settings,
) {
  if (action === 'admin.list' && typeof table === 'string' && Object.hasOwn(sort, table)) {
    if (table === 'orders')
      return rows(
        `select o.*,coalesce(s.paid,0) paid from orders o left join shop_statement s on o.id=s.id order by o.created_at desc`,
      );
    return rows(`select * from ${table} order by ${sort[table]}`);
  }
  if (action === 'admin.settings')
    return transaction(async () => {
      for (const { setting_key: key, setting_value: value } of v) {
        if (!settings.includes(key)) throw new AppError('Invalid setting');
        await rows(
          `insert into site_settings(setting_key,setting_value) values($1,$2) on conflict(setting_key) do update set setting_value=excluded.setting_value,updated_at=now()`,
          [key, value],
        );
      }
      return true;
    });
  if (action === 'admin.policy')
    return one(
      'update policy_pages set title=$1,content=$2,updated_at=now() where page_key=$3 returning id',
      [v.title, v.content, id],
    );
  if (action === 'admin.status' && statuses.includes(v.status)) {
    const updated = await one(
      `update orders set status=$1,notes=$2,updated_at=now() where id=$3 and
      ($1::text not in ('Rejected','Cancelled') or payment_status not in ('Paid','Partial')) returning id`,
      [v.status, v.notes, id],
    );
    if (!updated) throw new AppError('Check order or reconcile payment before cancellation');
    return updated;
  }
  if (action === 'admin.payment')
    return transaction(async () => {
      const order = await one(`select * from orders where id=$1 and customer_type='shopkeeper' for update`, [
        id,
      ]);
      const receipt = v.receipt?.trim();
      if (
        !order ||
        ['Cancelled', 'Rejected'].includes(order.status) ||
        ['Paid', 'Refunded'].includes(order.payment_status) ||
        !/^\d{1,8}(\.\d{1,2})?$/.test(v.amount) ||
        Number(v.amount) <= 0 ||
        !receipt
      )
        throw new AppError('Check order and payment');
      const bill = await one('select total-paid as due from shop_statement where id=$1', [id]);
      if (Number(v.amount) > Number(bill.due)) throw new AppError('Amount exceeds balance');
      await rows('insert into receipts(order_id,receipt_no,amount) values($1,$2,$3)', [
        id,
        receipt,
        v.amount,
      ]);
      return one(
        `update orders set payment_status=$1,updated_at=now() where id=$2 returning payment_status`,
        [Number(v.amount) === Number(bill.due) ? 'Paid' : 'Partial', id],
      );
    });
  if (action === 'admin.load' || action === 'admin.dispatch') {
    const query =
      action === 'admin.load'
        ? 'select * from orders'
        : "update orders set status='Shipped',updated_at=now()";
    const suffix = action === 'admin.load' ? 'order by created_at' : '';
    return rows(
      `${query} where status in ('Pending','Accepted','Packed') and
      (route_id=$1::bigint or ($1 is null and route_id is null and area_id=$2)) ${suffix}`,
      [routeId || null, areaId || null],
    );
  }
  if (typeof table !== 'string' || !Object.hasOwn(entities, table)) throw new AppError('Unknown entity');
  if (action === 'admin.delete') return one(`delete from ${table} where id=$1 returning id`, [id]);
  if (action !== 'admin.save') throw new AppError('Unknown operation');
  const columns = entities[table].split(' ').filter((key) => Object.hasOwn(v, key));
  const params = columns.map((key) => v[key]);
  const slots = columns.map((_, i) => '$' + (i + 1));
  if (id)
    return one(
      `update ${table} set ${columns.map((key, i) => key + '=' + slots[i]).join(',')} where id=$${params.length + 1} returning id`,
      [...params, id],
    );
  return one(`insert into ${table} (${columns.join(',')}) values(${slots.join(',')}) returning id`, params);
}
