-- Satyam Website | install once in a NEW database, as its owner.
-- First create database satyam_website and restricted LOGIN role satyam_app.
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'satyam_website' THEN RAISE EXCEPTION 'Select satyam_website first'; END IF;
  IF to_regclass('public.orders') IS NOT NULL THEN RAISE EXCEPTION 'Database already initialized'; END IF;
END $$;
REVOKE ALL ON DATABASE satyam_website FROM PUBLIC;
GRANT CONNECT ON DATABASE satyam_website TO satyam_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO satyam_app;
-- 1. SITE SETTINGS (logo, colors, contact info, social links, festival, etc.)
CREATE TABLE IF NOT EXISTS site_settings (
  id BIGSERIAL PRIMARY KEY,
  setting_key TEXT UNIQUE NOT NULL,
  setting_value TEXT,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. PRODUCTS
CREATE TABLE IF NOT EXISTS products (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  mrp NUMERIC(10,2) NOT NULL DEFAULT 0,           -- MRP / Print Price
  price NUMERIC(10,2) NOT NULL DEFAULT 0,          -- Selling / Current Price
  unit TEXT DEFAULT 'kg',
  weight TEXT DEFAULT '1 kg',
  image_url TEXT,
  category TEXT DEFAULT 'Flour',
  in_stock BOOLEAN DEFAULT TRUE,
  loved_by_base INT DEFAULT 0,
  loved_by_real INT DEFAULT 0,
  sort_order INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4. CUSTOMERS
CREATE TABLE IF NOT EXISTS customers (
  id BIGSERIAL PRIMARY KEY,
  phone TEXT UNIQUE NOT NULL,
  name TEXT,
  email TEXT,
  default_address TEXT,
  default_pincode TEXT,
  default_ward TEXT,
  default_alt_phone TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  last_login TIMESTAMPTZ DEFAULT NOW()
);

-- 5. PRODUCT LOVES
CREATE TABLE IF NOT EXISTS product_loves (
  id BIGSERIAL PRIMARY KEY,
  product_id BIGINT REFERENCES products(id) ON DELETE CASCADE,
  customer_phone TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(product_id, customer_phone)
);

-- 6. ORDERS
CREATE TABLE IF NOT EXISTS orders (
  id BIGSERIAL PRIMARY KEY,
  order_number TEXT UNIQUE NOT NULL,
  customer_phone TEXT NOT NULL,
  customer_name TEXT,
  customer_email TEXT,
  address TEXT,
  pincode TEXT,
  ward_no TEXT,
  alt_phone TEXT,
  items JSONB NOT NULL DEFAULT '[]',
  subtotal NUMERIC(10,2) DEFAULT 0,
  shipping NUMERIC(10,2) DEFAULT 0,
  total NUMERIC(10,2) NOT NULL,
  payment_method TEXT DEFAULT 'COD',
  payment_status TEXT DEFAULT 'Pending',
  status TEXT DEFAULT 'Pending',
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 7. HERO SLIDES
CREATE TABLE IF NOT EXISTS hero_slides (
  id BIGSERIAL PRIMARY KEY,
  image_url TEXT NOT NULL,
  title TEXT,
  subtitle TEXT,
  button_text TEXT DEFAULT 'Shop Now',
  button_link TEXT DEFAULT '#products',
  active BOOLEAN DEFAULT TRUE,
  sort_order INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 9. CONTACT MESSAGES
CREATE TABLE IF NOT EXISTS contact_messages (
  id BIGSERIAL PRIMARY KEY,
  name TEXT,
  phone TEXT,
  email TEXT,
  message TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 10. POLICY PAGES
CREATE TABLE IF NOT EXISTS policy_pages (
  id BIGSERIAL PRIMARY KEY,
  page_key TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  content TEXT,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 1. ROUTES (one pickup vehicle serves one route; several areas can share a route)
CREATE TABLE IF NOT EXISTS pickup_routes (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  vehicle_name TEXT DEFAULT 'Mahindra Pickup',
  capacity INT NOT NULL DEFAULT 50 CHECK (capacity > 0),   -- bags (bora) per pickup
  active BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. AREAS
CREATE TABLE IF NOT EXISTS areas (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  pincode TEXT,
  route_id BIGINT REFERENCES pickup_routes(id) ON DELETE SET NULL,
  active BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. SHOPKEEPERS (created by admin; login by mobile number -> no address asked)
CREATE TABLE IF NOT EXISTS shopkeepers (
  id BIGSERIAL PRIMARY KEY,
  phone TEXT UNIQUE NOT NULL,
  shop_name TEXT NOT NULL,
  owner_name TEXT,
  address TEXT,
  pincode TEXT,
  ward TEXT,
  area_id BIGINT REFERENCES areas(id) ON DELETE SET NULL,
  active BOOLEAN DEFAULT TRUE,
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4. ORDERS: extra columns for pickup logic
ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_type TEXT DEFAULT 'retail';  -- retail | shopkeeper
ALTER TABLE orders ADD COLUMN IF NOT EXISTS shop_name TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS area_id BIGINT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS area_name TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS route_id BIGINT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS route_name TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS bags INT DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS pickup_no INT;
CREATE INDEX IF NOT EXISTS idx_orders_route_status ON orders(route_id, status);

-- 5. PRODUCTS: how many "bag slots" one qty takes in the pickup (default 1 bora = 1)
-- Default Site Settings
INSERT INTO site_settings (setting_key, setting_value) VALUES
  ('site_name', 'Satyam Gold'),
  ('site_logo', 'https://base44.app/api/apps/68a375197577ce82d3f4980e/files/04925dbc9_100012467.png'),
  ('hero_tagline', 'Pure & Tasty Premium Quality Food Products'),
  ('footer_tagline', 'Pure & tasty premium quality food products, delivered fresh.'),
  ('primary_color', '#F97316'),
  ('phone_number', '8252487551'),
  ('whatsapp_number', '8252487551'),
  ('email_address', 'info.satyamgold@gmail.com'),
  ('gstin', '10DWFPD7233G1Z1'),
  ('favicon_url', 'https://res.cloudinary.com/diqgc11ir/image/upload/v1797949549/Gemini_Generated_Image_8b08f173ffa8790c_wcwtvc.png'),
  ('business_address', 'Bidyadhar, Khagaria, Bihar - 851204'),
  ('legal_entity', 'Satyam Gold is a brand owned and operated by Satyam Food Product'),
  ('facebook_url', 'https://facebook.com'),
  ('instagram_url', 'https://instagram.com'),
  ('youtube_url', ''),
  ('whatsapp_chat_url', 'https://wa.me/918252487551'),
  ('footer_text', '© 2026 Satyam Gold. All rights reserved.'),
  ('map_embed_url', 'https://www.google.com/maps?q=Bidyadhar,Khagaria,Bihar,India&output=embed'),
  ('festival_mode', 'none'),
  ('festival_message', ''),
  ('show_made_with', 'true'),
  ('made_with_text', 'Brand owned & operated by <strong>Satyam Food Product</strong> · Made with ❤️ in Bihar')
ON CONFLICT (setting_key) DO NOTHING;

-- Default Hero Slide
INSERT INTO hero_slides (image_url, title, subtitle, button_text, button_link, active, sort_order) VALUES
  ('https://base44.app/api/apps/68a375197577ce82d3f4980e/files/6336e6cce_100016130.png',
   'GOLD HARVEST WHEAT FLOUR',
   'Grown Without Chemicals. Packed With Goodness',
   'Shop Now', '#products', TRUE, 1)
ON CONFLICT DO NOTHING;

-- Sample Products
INSERT INTO products (name, description, mrp, price, unit, weight, image_url, category, in_stock, loved_by_base, sort_order) VALUES
  ('Atta', 'सीधे प्रकृति से। हमारे आटे में कोई प्रिजर्वेटिव या मिलावट नहीं है। यह पाचन में मदद करता है और आपके परिवार के स्वास्थ्य का ध्यान रखता है।',
   108, 100, 'kg', '1 kg',
   'https://base44.app/api/apps/68a375197577ce82d3f4980e/files/6336e6cce_100016130.png',
   'Flour', FALSE, 1500, 1),
  ('Atta', 'खास शरबती गेहूं से बना! यह आटा रोटियों को मीठा और खुशबूदार बनाता है। हर रोटी एक लाजवाब अनुभव।',
   194, 180, 'kg', '1 kg',
   'https://base44.app/api/apps/68a375197577ce82d3f4980e/files/6336e6cce_100016130.png',
   'Flour', TRUE, 2300, 2),
  ('Sattu', 'Premium quality sattu made with traditional methods, full of protein and energy.',
   80, 70, 'kg', '1 kg',
   'https://base44.app/api/apps/68a375197577ce82d3f4980e/files/6336e6cce_100016130.png',
   'Sattu', TRUE, 850, 3),
  ('Besan', 'Pure chana besan, finely ground for the perfect taste in pakoras and sweets.',
   120, 110, 'kg', '1 kg',
   'https://base44.app/api/apps/68a375197577ce82d3f4980e/files/6336e6cce_100016130.png',
   'Besan', TRUE, 640, 4)
ON CONFLICT DO NOTHING;

-- Default Policy Pages
INSERT INTO policy_pages (page_key, title, content) VALUES
('about',
 'About Us',
 '<h2>About Satyam Gold</h2><p><strong>Satyam Gold</strong> is a brand owned and operated by <strong>Satyam Food Product</strong>. We are committed to delivering pure, healthy and authentic Indian food products like Atta, Sattu, Besan and more, directly from nature to your kitchen.</p><p>Our products are made with traditional methods, free from preservatives and adulteration. We focus on family health and the original taste of every grain.</p><p><strong>Address:</strong> Bidyadhar, Khagaria, Bihar - 851204<br><strong>Phone / WhatsApp:</strong> 8252487551</p>'),

('privacy',
 'Privacy Policy',
 '<h2>Privacy Policy</h2><p>At Satyam Gold (Satyam Food Product), we respect your privacy. This policy explains what information we collect and how we use it.</p><h3>Information We Collect</h3><ul><li>Name, mobile number, email and address provided during signup or checkout.</li><li>Order history and product preferences.</li><li>Cookies and basic usage analytics.</li></ul><h3>How We Use Your Information</h3><ul><li>To process and deliver your orders.</li><li>To send order updates via SMS, WhatsApp or email.</li><li>To improve our products and customer service.</li></ul><h3>Sharing</h3><p>We do not sell your data. We share information only with delivery partners and payment gateways as needed to fulfil your order.</p><h3>Contact</h3><p>For privacy questions or to request deletion of your account and personal data, email us at info.satyamgold@gmail.com or call 8252487551.</p>'),

('terms',
 'Terms & Conditions',
 '<h2>Terms & Conditions</h2><p>By using this website you agree to the following terms.</p><ol><li>All products are subject to availability.</li><li>Prices and offers may change without prior notice.</li><li>Orders may be cancelled by us in case of stock or pricing errors.</li><li>Payment must be completed at the time of placing the order or on delivery (COD), as selected.</li><li>Any misuse of the website is strictly prohibited.</li></ol><p>Continued use of the site means you accept these terms.</p>'),

('return',
 'Return Policy',
 '<h2>Return Policy</h2><p>We accept returns under the following conditions:</p><ul><li>The product is damaged, defective or significantly different from what was ordered.</li><li>Return request is raised within <strong>48 hours</strong> of delivery.</li><li>Product is unused and in its original packaging.</li></ul><p>To raise a return, call <strong>8252487551</strong> with your order number and a clear photo of the issue.</p>'),

('refund',
 'Refund and Cancellation Policy',
 '<h2>Refund and Cancellation Policy</h2><h3>Cancellation</h3><p>You can cancel an order before it is shipped. Once shipped, cancellation is not possible.</p><h3>Refund</h3><ul><li>Approved refunds for online payments are credited back to the original payment method within <strong>5–7 working days</strong>.</li><li>For COD orders, refunds (if applicable) are issued via UPI/bank transfer.</li></ul><p>For refund queries call 8252487551.</p>'),

('shipping',
 'Shipping Policy',
 '<h2>Shipping Policy</h2><ul><li>We deliver to most pincodes across India.</li><li>Standard delivery takes <strong>3–7 working days</strong> after dispatch.</li><li>Order tracking is available on the website under "Check Order Status".</li><li>Shipping charges (if any) are shown at checkout.</li></ul><p>For delivery questions contact 8252487551.</p>'),

('contact',
 'Contact Us',
 '<h2>Contact Us</h2><p><strong>Legal Entity:</strong> Satyam Gold is a brand owned and operated by Satyam Food Product.</p><p><strong>Address:</strong> Bidyadhar, Khagaria, Bihar - 851204<br><strong>Phone / WhatsApp:</strong> 8252487551<br><strong>Email:</strong> info.satyamgold@gmail.com</p><p>You can also contact us via the website contact form or WhatsApp.</p>')
ON CONFLICT (page_key) DO NOTHING;


ALTER TABLE areas ADD COLUMN own_capacity integer NOT NULL DEFAULT 50 CHECK(own_capacity BETWEEN 1 AND 500);
ALTER TABLE products ADD COLUMN load_units numeric(6,2) NOT NULL DEFAULT 1;
ALTER TABLE products ADD CONSTRAINT valid_product CHECK(price >= 0 AND load_units BETWEEN 0.01 AND 100);
ALTER TABLE pickup_routes ADD CONSTRAINT valid_capacity CHECK(capacity <= 500);
ALTER TABLE shopkeepers ADD CONSTRAINT valid_phone CHECK(phone ~ '^[6-9][0-9]{9}$');
CREATE INDEX customer_orders ON orders(customer_phone,created_at DESC);
CREATE TABLE web_sessions (
  digest text PRIMARY KEY, phone text, admin boolean NOT NULL, expires timestamptz NOT NULL,
  CHECK ((phone IS NULL) = admin)
);
CREATE INDEX session_expiry ON web_sessions(expires);
CREATE TABLE web_limits (bucket text PRIMARY KEY, hits integer NOT NULL, expires timestamptz NOT NULL);
CREATE TABLE receipts (
  receipt_no text PRIMARY KEY CHECK(length(trim(receipt_no)) BETWEEN 1 AND 80),
  order_id bigint NOT NULL REFERENCES orders(id), amount numeric(10,2) NOT NULL CHECK(amount > 0 AND amount <> 'NaN'::numeric),
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX receipt_orders ON receipts(order_id);
CREATE VIEW shop_statement AS
 SELECT o.id, o.order_number, o.customer_phone, o.created_at, o.status, o.bags, o.pickup_no, o.total,
   CASE WHEN o.payment_status='Paid' THEN o.total ELSE coalesce(sum(r.amount),0) END AS paid,
   (o.status IN ('Rejected','Cancelled') OR o.payment_status='Refunded') AS excluded
 FROM orders o LEFT JOIN receipts r ON r.order_id=o.id WHERE o.customer_type='shopkeeper' GROUP BY o.id;

GRANT SELECT,INSERT,UPDATE,DELETE ON areas,shopkeepers,pickup_routes,products,hero_slides,product_loves,web_sessions,web_limits TO satyam_app;
GRANT SELECT,INSERT,UPDATE ON orders,customers,site_settings TO satyam_app;
GRANT SELECT,UPDATE ON policy_pages TO satyam_app;
GRANT SELECT,INSERT ON receipts,contact_messages TO satyam_app;
GRANT SELECT ON shop_statement TO satyam_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO satyam_app;
CREATE TABLE IF NOT EXISTS admin_credential (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  salt text NOT NULL, verifier text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS phone_login_used (
  digest text PRIMARY KEY, used_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT,INSERT,UPDATE ON admin_credential TO satyam_app;
GRANT INSERT ON phone_login_used TO satyam_app;
COMMIT;
