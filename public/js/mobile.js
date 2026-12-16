// Shared helpers for /m/* pages.
window.TZ = 'Asia/Colombo';
const BUSINESS_DAY_START_HOUR = 5;
window.currentUser = null;
window.appSettings = {};

function $(id) { return document.getElementById(id); }
function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}
// Money is rounded to the cent with ONE formula, the same one the server uses
// (round2() in src/services/billing.ts) and the desktop pages use (app.js).
// toFixed(2) alone works on the binary float — 1.005.toFixed(2) is "1.00" — so
// a figure shown as 109.67 could still be compared as 109.675 a line later.
function round2(x) {
  return Math.round(((Number(x) || 0) + Number.EPSILON) * 100) / 100;
}
// Fallback "Rs.", the same as formatCurrency() in app.js, so the phone and the
// counter never disagree about the symbol before settings load.
function fmt(amount) {
  const sym = appSettings.currency_symbol || 'Rs.';
  return sym + round2(parseFloat(amount || 0)).toFixed(2);
}
// 'upi' is the stored value (unchanged); LankaQR is what customers scan here.
// Same mapping as paymentMethodLabel() in app.js and the receipt printer.
function paymentMethodLabel(method) {
  const m = String(method || '').trim().toLowerCase();
  if (m === 'upi') return 'LankaQR';
  if (m === 'cash') return 'Cash';
  if (m === 'card') return 'Card';
  return String(method || '');
}
function todayISO() {
  const adjusted = new Date(Date.now() - BUSINESS_DAY_START_HOUR * 60 * 60 * 1000);
  return adjusted.toLocaleDateString('en-CA', { timeZone: TZ });
}
function parseDbDate(d) {
  if (!d) return null;
  if (d instanceof Date) return d;
  let s = String(d);
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) return new Date(s);
  return new Date(s.replace(' ', 'T') + 'Z');
}
function formatDate(d) {
  if (!d) return '';
  return parseDbDate(d).toLocaleDateString('en-LK', { timeZone: TZ, year: 'numeric', month: 'short', day: 'numeric' });
}
function formatTime(d) {
  if (!d) return '';
  return parseDbDate(d).toLocaleTimeString('en-LK', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
}
function formatDateTime(d) {
  if (!d) return '';
  return parseDbDate(d).toLocaleString('en-LK', { timeZone: TZ, year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// Sort category names by the admin-defined order in settings.category_order.
// Categories not in the saved order are appended alphabetically.
function sortCategoriesPOS(cats) {
  let saved = [];
  try { saved = JSON.parse(appSettings.category_order || '[]'); } catch {}
  const order = saved.map(s => String(s).toLowerCase());
  const indexOf = c => order.indexOf(String(c).toLowerCase());
  return [...cats].sort((a, b) => {
    const ia = indexOf(a), ib = indexOf(b);
    if (ia === -1 && ib === -1) return a.localeCompare(b);
    if (ia === -1) return 1;
    if (ib === -1) return -1;
    return ia - ib;
  });
}

async function api(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...opts.headers },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 401) { window.location.href = '/login'; throw new Error('Unauthorized'); }
  // The body is not always JSON. A cold-started machine, a proxy error page or an
  // uncaught server error can answer with plain text, and parsing that blindly threw
  // an opaque "Unexpected token E in JSON" that told the user nothing. Report the
  // HTTP status instead.
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(res.ok ? 'Unexpected response from server' : `Server error (${res.status})`);
  }
  if (!res.ok) {
    // Carry the status and parsed body on the error too, so a caller needing
    // more than the message (e.g. a 409 asking for confirmation) can read it.
    const err = new Error(data.error || 'Request failed');
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

// ===== withBusy: one-at-a-time guard for save buttons =====
// This app runs on fly.io with auto_stop_machines and min_machines_running = 0,
// so the first request after an idle period pays a cold start and can take
// several seconds. Nothing on the server de-duplicates writes, so a user staring
// at a button that looks untouched clicks it again and again and ends up with N
// duplicate rows. withBusy() disables the button, optionally swaps in a busy
// label, and refuses to run the action again until the first one settles.
// It also catches errors so a failed save surfaces as a toast instead of dying
// silently in the console — callers never need their own try/catch.
const busyFns = new Set();

async function withBusy(btn, fn, busyLabel) {
  const el = typeof btn === 'string' ? document.getElementById(btn) : btn;

  // Re-entry guard. With an element the state lives on the element itself, so it
  // survives re-renders of the surrounding markup; without one we fall back to a
  // module-level set keyed off the function.
  if (el) {
    if (el.getAttribute('data-busy') === '1') return;
  } else {
    if (busyFns.has(fn)) return;
    busyFns.add(fn);
  }

  let prevLabel = null;
  if (el) {
    el.setAttribute('data-busy', '1');
    el.disabled = true;
    if (busyLabel) {
      prevLabel = el.textContent;
      el.textContent = busyLabel;
    }
  }

  try {
    return await fn();
  } catch (err) {
    toast((err && err.message) || 'Something went wrong. Please try again.', 'error');
    return undefined;
  } finally {
    // Always restore, even if fn() threw or closed the modal the button lives in.
    if (el) {
      el.removeAttribute('data-busy');
      el.disabled = false;
      if (prevLabel !== null) el.textContent = prevLabel;
    } else {
      busyFns.delete(fn);
    }
  }
}

function toast(msg, kind = 'ok') {
  let area = $('toast-area');
  if (!area) {
    area = document.createElement('div');
    area.id = 'toast-area';
    document.body.appendChild(area);
  }
  const el = document.createElement('div');
  el.className = 'toast' + (kind === 'error' ? ' err' : '');
  el.textContent = msg;
  area.appendChild(el);
  setTimeout(() => el.remove(), 2400);
}

async function bootMobile() {
  try {
    const [me, settings] = await Promise.all([api('/api/auth/me'), api('/api/settings')]);
    currentUser = me.user;
    appSettings = settings;
  } catch (err) {
    /* auth handler already redirects */
  }
}

function openSheet(id) {
  const el = $(id);
  if (el) el.classList.add('open');
}
function closeSheet(id) {
  const el = $(id);
  if (el) el.classList.remove('open');
}

// ===== Bottom sheets: swipe down to close =====
// The handle on top of every sheet says "drag me down", but nothing listened,
// so the drag fell through to the page and Chrome's pull-to-refresh reloaded
// it instead. Now a downward drag that STARTS with the sheet scrolled to its
// top moves the sheet with the finger, and letting go past a quarter of its
// height (or 120px) closes it. Anything else — scrolling the sheet's content,
// a sideways swipe, a tap — is left alone.
//
// It closes by clicking the sheet's backdrop, so each sheet's own close logic
// runs (the same `if(event.target===this) …` a tap outside it runs), and a
// sheet that is deliberately not dismissable that way simply springs back.
(function () {
  let drag = null;
  document.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || !e.target.closest) return;
    const inner = e.target.closest('.sheet.open .sheet-inner');
    if (!inner || e.target.closest('input, textarea, select')) return;
    drag = { inner, sheet: inner.parentElement, y0: e.touches[0].clientY, x0: e.touches[0].clientX, dy: 0, active: false };
  }, { passive: true });

  document.addEventListener('touchmove', (e) => {
    if (!drag) return;
    const dy = e.touches[0].clientY - drag.y0;
    const dx = e.touches[0].clientX - drag.x0;
    if (!drag.active) {
      if (dy > 0 && dy >= Math.abs(dx) && drag.inner.scrollTop <= 0) {
        // Claimed from the first pixel: a pull down at the top of a sheet has
        // nothing to scroll, and letting it through starts pull-to-refresh.
        e.preventDefault();
        if (dy < 8) return;
        drag.active = true;
        drag.inner.style.transition = 'none';
      } else {
        if (Math.abs(dy) > 8 || Math.abs(dx) > 8) drag = null;
        return;
      }
    }
    e.preventDefault();
    drag.dy = Math.max(0, dy);
    drag.inner.style.transform = `translateY(${drag.dy}px)`;
  }, { passive: false });

  function endDrag() {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (!d.active) return;
    const inner = d.inner;
    inner.style.transition = 'transform 0.18s ease-out';
    if (d.dy > Math.min(120, inner.offsetHeight * 0.25)) {
      d.sheet.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    }
    // Back in place either way: closed sheets are display:none already, and
    // one that refused to close slides back up.
    inner.style.transform = '';
    setTimeout(() => { inner.style.transition = ''; }, 200);
  }
  document.addEventListener('touchend', endDrag);
  document.addEventListener('touchcancel', endDrag);
})();

// ===== For older phone browsers =====
// --app-h: the height actually visible right now (address bar included or
// not), for browsers without the dvh unit; see .sheet-inner in mobile.css.
// Android fires resize as the address bar slides in and out.
(function () {
  const setH = () => document.documentElement.style.setProperty('--app-h', window.innerHeight + 'px');
  setH();
  window.addEventListener('resize', setH);
  window.addEventListener('orientationchange', setH);
})();
// .sheet-open on <html> while any sheet is open, so the page behind stops
// scrolling and pulling to refresh (mobile.css). Watched rather than set in
// openSheet()/closeSheet(), because some pages open or close a sheet by
// toggling its class directly.
(function () {
  const sync = () => document.documentElement.classList.toggle('sheet-open', !!document.querySelector('.sheet.open'));
  const start = () => {
    new MutationObserver(sync).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'], childList: true });
    sync();
  };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
