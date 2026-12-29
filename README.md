# Satyam Gold | Satyam Website

Cloudflare Pages (`public/`) → same-origin Pages Function (`functions/api.js`) → Hyperdrive → your PostgreSQL database `satyam_website`. By default, login opens Phone.Email verification in its own window and returns to the store. The browser does not connect directly to PostgreSQL. Only COD orders are supported.

## 1. PostgreSQL / Adminer

**Existing database from the previous PostgreSQL release:** back up first, select `satyam_website`, run only `postgres/upgrade_login.sql` as owner. Do not run the full install again.

Use a private VPN/SSH tunnel or HTTPS with access restrictions for Adminer. Do not log in to an HTTP admin panel over the public internet. Back up the server and rotate credentials previously shared or sent over HTTP. Never send passwords in screenshots or chat. Do not use the existing shared `postgres` database for the store.

1. In Adminer as the database owner, select SQL command. Run this statement **alone** outside a transaction:

```sql
CREATE DATABASE satyam_website ENCODING 'UTF8' TEMPLATE template0;
```

2. Create a new restricted role `satyam_app` using a PostgreSQL administrator tool. Do not grant superuser, create role, create DB, replication, memberships or ownership. For example, in a secure `psql` session (the last line is a psql command, not Adminer SQL):

```sql
CREATE ROLE satyam_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION;
```

```text
\password satyam_app
```

Use a new random password from a password manager. Alternatively set the password in your private database management UI. Restrict this role in `pg_hba.conf` to this database and the approved Hyperdrive connection path, using TLS and SCRAM. Do not open the port to everyone.

3. Refresh Adminer. In the DB dropdown select **satyam_website** (not postgres). Verify `SELECT current_database();`. Stay logged in as owner. Import `postgres/satyam_website.sql` once using Import → choose file → Execute, or paste the complete file into SQL command. It creates tables, a statement view, indexes, restricted grants, sample catalog and public settings. It will refuse to initialize in another database or on top of existing orders. It does not copy old data.
4. Verify `SELECT count(*) FROM public.products;`. Inspect the sample inventory, prices, availability and settings. Before going live, separately export and reconcile any existing catalog, shopkeepers, customers, orders and receipts. Use a staging copy, preserve IDs, set sequences after import and avoid duplicating seeds. Do not import legacy passwords, secret settings, sessions, public policies or old auth functions. Revoke old access after migration. Schedule encrypted backups and test restore.

## 2. Cloudflare Pages via GitHub

The checked-in `wrangler.toml` targets `food-new-web1`, output `public`, and the existing `HYPERDRIVE` binding. Keep private values in the Pages production environment, not TOML. Use `npm run build` to compile the Functions with Node compatibility. Never publish `.cache`.

**Optional same-page OTP (paid SMS):** Create a dedicated Twilio Verify service for this store with SMS enabled for India, six-digit codes, Fraud Guard and billing alerts. In Cloudflare Pages production secrets set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_VERIFY_SERVICE_SID`. Set variable `OTP_PROVIDER=twilio` and redeploy. This replaces Phone.Email for login; no callback, popup or iframe is needed. Test delivery on your own Indian phone before rollout. Remove `OTP_PROVIDER` and redeploy to restore Phone.Email. No new SQL changes if login is already installed.

**Phone.Email troubleshooting:** Phone.Email keeps the OTP in its own session cookie, and browsers do not send that cookie inside a cross-site iframe, so an embedded form always answers "Wrong code" even for the correct SMS code. The store therefore opens the Phone.Email form in its own window/tab (the provider's documented flow). After verification Phone.Email sends the store tab to `/phone-callback`, which returns to the page the customer started from and completes login. Check that Production deployed the latest `main` commit and that the exact storefront hostname (including `www`) is listed under that project's Custom domains. `/phone-callback` must return `X-Satyam-Callback: phone-v3`, not the homepage. Never cache this route or `/api`. Customers must allow pop-ups for the site and must not use an in-app browser that blocks new windows. Each SMS code is valid for about 3 minutes; use only the newest one. If `upgrade_login.sql` was already applied there is no additional migration. Do not share OTPs, callback query strings, cookies or secrets.


- In Cloudflare create a **Hyperdrive** configuration pointing to the PostgreSQL service, NOT the Adminer URL/port. Use the provider's PostgreSQL hostname, actual DB port (usually 5432), database `satyam_website`, role `satyam_app`, its password and TLS with server certificate/hostname verification. For private networks configure Cloudflare Tunnel/private connectivity supported by Hyperdrive. Turn **query caching off** for current sessions, payments and stock. Test connection.
- Workers & Pages → Create → **Pages** → Connect to Git → `gcpmsk/Food-new-web`, branch `main`. Framework: None. Root: repository root. Build command: `npm run build`. Output: `public`. Keep the `functions` and `server` folders outside `public`. Do not use a static-only upload or the old http-server command.
- Pages → Settings → Functions/Runtime: compatibility date `2025-09-01` or later and compatibility flag `nodejs_compat`. Settings → Bindings → Hyperdrive → select the config, binding name exactly `HYPERDRIVE`. This is a binding, not a text variable or URL. Configure **Production** only. Use a separate database and secrets for previews, or disable previews. Do not expose production secrets to untrusted commits. If creating Pages requires an initial deployment, finish setup and redeploy before pointing the domain at it.
- Variables and Secrets → add the entries below. Use **Encrypt/Secret** for each secret. Node version and the public Phone.Email client identifier can be plaintext. No database password, admin password, provider token or `.env` in Git, frontend settings or public assets.

| Name | Type | Value |
|---|---|---|
| NODE_VERSION | Variable | 22.23.1 or a supported newer Node 22 release |
| ADMIN_USER | Secret | Unique admin login |
| ADMIN_PASSWORD | Secret | Initial admin password. Prefer a unique random value of 20+ characters. |
| ADMIN_SETUP_CODE | Secret | Required for a temporary password shorter than 20 characters. Separate random 24+ character value. |
| ADMIN_PEPPER | Secret | Independent random 32+ character value. Keep stable and back it up in a password manager. |
| PHONE_EMAIL_CLIENT_ID | Variable | Public Client ID from Phone.Email Profile Details, as exact text. Not the API Key. |

For a temporary password, expand First login on `/avinash/`, supply the private setup code and choose a new password of 20 to 200 characters before sign-in. Account security also supports password changes with the current password. The database holds a salted verifier, not the new password. After confirming the new login works, remove ADMIN_PASSWORD and ADMIN_SETUP_CODE and redeploy. They cannot override a saved credential. Do not lose ADMIN_PEPPER. Password changes invalidate all admin sessions.

Configure the actual production domain in Phone.Email Profile Details. The [provider login URL and getuser API](https://www.phone.email/docs) use the client ID, not the private API key. Rotate previously shared keys. The callback is `https://www.satyamgold.com/phone-callback` when using that hostname. Do not cache this path or log query strings. The store uses the provider's documented popup window; an iframe cannot work because the provider's session cookie is blocked there. Tests simulate the provider and do not send SMS.

Save settings and redeploy `main`. Check Pages Functions build logs. Use HTTPS only. Configure Cloudflare rate limiting for `/api` with allowances for storefront requests. Do not cache `/api`. Protect Cloudflare/GitHub with MFA, review production commits and restrict admin access.  A custom Pages deployment does not inherit Genspark Hosted access rules.

## 3. Store operation

- Open `/avinash/`. Add routes and areas first, then Dukaandaar → Add, enter a unique ten-digit Indian phone number, select area and mark Active. Use Account security to change the admin password.
- Settings → Branding & Logo: choose a site logo and a separate square search favicon (PNG/JPG/WebP, at least 96px, up to 2MB). Save All Settings. Check `/site-icon` after five minutes and request homepage indexing via Google Search Console. Search result refresh is up to Google.
- Store quantity fields show the actual cart quantity. Enter 21 to set 21; +/- and quick increments update the cart immediately. Clear removes the item. View pickup and Buy now open the drawer; only explicit confirmation submits an order.
- On the store press Login → press Mobile OTP se login karein → enter mobile and SMS code in the Phone.Email window → the store page logs in automatically. Active shopkeepers get the pickup and My Khata. Regular customers have their own order history but no Khata. Disabling a shop stops statement access on the next API request; refresh the page to refresh the menu. A phone is the account identifier, so reconcile historical records before changing or reassigning numbers.
- Admin → Orders → open a shop order → Amount received + unique receipt reference → Payment jama karein. Record only money actually received. Duplicate receipt numbers and payments above the balance are rejected. Save other status edits separately. Delivery by itself is not payment. Paid orders need reconciliation before cancellation; refunds are not automated. Khata totals exclude rejected/cancelled/refunded orders and include open COD orders. Reopen the statement to refresh it.
- Confirm a small real order and payment in staging before accepting live orders. Verify retail vs shopkeeper behavior, login/logout, history, order totals, route capacity and partial payments. On a phone the store uses the same 1024px canvas as a tablet; pinch zoom remains available.

## Development

Node 22, `npm ci`, `npm test`, `npm run build`. Tests run a disposable embedded PostgreSQL database with mock SMS; no production credentials are used. `npm run dev` requires a local test Hyperdrive binding and local-only credentials. For a Pages Functions compilation check use `npx wrangler pages functions build --compatibility-date=2025-09-01 --compatibility-flags=nodejs_compat --outfile=.cache/api.js`. Do not publish the repository root.
