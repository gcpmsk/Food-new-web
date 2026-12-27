-- Satyam Web | Supabase SQL Editor, after schema.sql and pickup_update.sql.
-- Existing site: do not re-run seed scripts. Enable Supabase Auth Phone + SMS.
begin;
create schema if not exists satyam_web;
revoke all on schema satyam_web from public, anon, authenticated;
create index if not exists orders_khata_idx on public.orders(customer_phone, created_at desc, id desc);

-- Owner-only receipts. Snapshot the phone so changing an order cannot transfer a receipt.
create table if not exists satyam_web.receipts (
  receipt_no text primary key check (btrim(receipt_no) <> ''),
  order_id bigint not null references public.orders(id) on delete restrict,
  customer_phone text not null,
  amount numeric(10,2) not null check (amount > 0 and amount <> 'NaN'::numeric),
  received_at timestamptz not null default now()
);
create index if not exists receipts_order_idx on satyam_web.receipts(order_id);
alter table satyam_web.receipts enable row level security;
revoke all on satyam_web.receipts from public, anon, authenticated;

-- SQL Editor only: lock the invoice before checking a partial payment.
create or replace function satyam_web.record_payment(invoice text, rupees numeric, receipt text)
returns void language plpgsql set search_path = '' as $$
declare
  bill public.orders%rowtype;
  previous numeric;
begin
  select * into strict bill from public.orders where order_number = invoice for update;
  select coalesce(sum(amount),0) into previous from satyam_web.receipts where order_id = bill.id;
  if bill.status in ('Rejected','Cancelled') or lower(bill.payment_status) in ('paid','refunded')
    or rupees is null or rupees <= 0 or round(rupees,2) <> rupees or previous + rupees > bill.total then
    raise exception 'Check invoice status, amount and unpaid balance';
  end if;
  insert into satyam_web.receipts(receipt_no, order_id, customer_phone, amount)
  values (btrim(receipt), bill.id, bill.customer_phone, rupees);
  update public.orders set payment_status = case when previous + rupees = bill.total then 'Paid' else 'Partial' end,
    updated_at = now() where id = bill.id;
end $$;
revoke all on function satyam_web.record_payment(text,numeric,text) from public, anon, authenticated;

-- No phone parameter: resolve the confirmed phone from Supabase Auth.
create or replace function public.satyam_my_khata()
returns table (order_number text, created_at timestamptz, status text, bags int, pickup_no int,
               total numeric, paid numeric, excluded boolean)
language sql stable security definer set search_path = '' as $$
  select o.order_number, o.created_at, o.status, o.bags, o.pickup_no, o.total,
    case when lower(o.payment_status) = 'paid' then o.total else coalesce(r.amount,0) end,
    coalesce(o.status in ('Rejected','Cancelled'),false) or coalesce(lower(o.payment_status) = 'refunded',false)
  from auth.users u join public.orders o on o.customer_phone = right(u.phone,10)
  left join lateral (select sum(p.amount) amount from satyam_web.receipts p
    where p.order_id = o.id and p.customer_phone = o.customer_phone) r on true
  where u.id = auth.uid() and u.phone_confirmed_at is not null and u.phone ~ '^91[0-9]{10}$'
  order by o.created_at desc, o.id desc;
$$;
revoke all on function public.satyam_my_khata() from public, anon;
grant execute on function public.satyam_my_khata() to authenticated;
commit;

-- Example only: replace invoice, amount and unique receipt number after money arrives.
-- select satyam_web.record_payment('SG-1234567890', 500.00, 'R-001');
-- select * from satyam_web.receipts order by received_at desc;
