// Same-origin Cloudflare Pages Function. No credentials in the browser.
window.api = async function(action, params={}) {
  try {
    const response = await fetch('/api', {
      method:'POST', credentials:'same-origin', cache:'no-store', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({...params,action})
    });
    if (!response.headers.get('Content-Type')?.includes('application/json')) {
      return {error:{message:'Store API unavailable on this domain. Please contact the store.'}};
    }
    const result = await response.json();
    if (response.status===401 && !action.startsWith('admin.') && SG.getCustomer()) SG.setCustomer(null);
    if (response.status===401 && action.startsWith('admin.') && action!=='admin.login') location.reload();
    return result;
  } catch { return {error:{message:'Connection failed. Please retry.'}}; }
};
let currentCustomer=null, currentShop=null;
try { ['sg_customer','sg_shop','sg_admin_session'].forEach(k=>localStorage.removeItem(k)); } catch {}

// ----- Helpers -----
window.SG = {
  // Format big numbers like 1k, 2k, 1.5k
  formatLoved(n) {
    n = Number(n) || 0;
    if (n < 1000) return String(n);
    if (n < 10000) {
      const v = n / 1000;
      // Always floor to 1 decimal but only show .x if not .0
      const fixed = Math.floor(v * 10) / 10;
      return (fixed % 1 === 0 ? fixed.toFixed(0) : fixed.toFixed(1)) + 'k';
    }
    if (n < 1000000) return Math.floor(n / 1000) + 'k';
    return (Math.floor(n / 100000) / 10) + 'M';
  },

  calcDiscount(mrp, price) {
    mrp = Number(mrp) || 0;
    price = Number(price) || 0;
    if (mrp <= 0 || price <= 0 || price >= mrp) return 0;
    return Math.round(((mrp - price) / mrp) * 100);
  },

  money(v) {
    return '₹' + (Number(v) || 0).toFixed(0);
  },

  getCustomer() { return currentCustomer; },
  getShop() { return currentShop; },
  setCustomer(customer, shop=currentShop) {
    currentCustomer=customer;
    currentShop=customer?shop:null;
    document.dispatchEvent(new CustomEvent('sg:auth-changed'));
  },

  // Cart in localStorage
  getCart() {
    try { return JSON.parse(localStorage.getItem('sg_cart') || '[]'); }
    catch (_) { return []; }
  },
  setCart(items) {
    localStorage.setItem('sg_cart', JSON.stringify(items || []));
    document.dispatchEvent(new CustomEvent('sg:cart-changed'));
  },
  addToCart(product, qty = 1) {
    const cart = SG.getCart();
    const idx = cart.findIndex(i => i.id === product.id);
    if (idx >= 0) {
      cart[idx].qty = (cart[idx].qty || 1) + qty;
    } else {
      cart.push({
        id: product.id,
        name: product.name,
        price: Number(product.price),
        mrp: Number(product.mrp),
        weight: product.weight || '1 kg',
        image_url: product.image_url,
        load_units: Number(product.load_units) || 1,
        qty: qty
      });
    }
    SG.setCart(cart);
  },
  removeFromCart(id) {
    SG.setCart(SG.getCart().filter(i => i.id !== id));
  },
  updateCartQty(id, qty) {
    const cart = SG.getCart();
    const item = cart.find(i => i.id === id);
    if (item) {
      item.qty = Math.max(1, qty);
      SG.setCart(cart);
    }
  },
  cartCount() {
    return SG.getCart().reduce((s, i) => s + (i.qty || 1), 0);
  },
  cartTotal() {
    return SG.getCart().reduce((s, i) => s + (Number(i.price) * (i.qty || 1)), 0);
  },

  // Toast helper
  toast(msg, type = 'info') {
    document.querySelectorAll('.sg-toast').forEach(x => x.remove());
    const t = document.createElement('div');
    t.className = `sg-toast sg-toast-${type}`;
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.classList.add('show'), 10);
    setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 2800);
  }
};
