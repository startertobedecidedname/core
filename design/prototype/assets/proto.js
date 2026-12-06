/* Prototype behaviour. Plain JS, no build step, no dependencies.
   Loaded in <head> without defer: it sets the theme before first paint,
   then wires behaviour on DOMContentLoaded. Icons: own drawings in the
   24 px, 1.75 stroke, round-cap style of the chosen set (Lucide, ISC). */
(function () {
  var qs = new URLSearchParams(location.search);
  var root = document.documentElement;

  // ---- Theme and business colour, before first paint ---------------------
  // Mode is light | dark | system (default system; the kitchen display defaults
  // to dark). Stored per surface, so a customer page and the dashboard keep
  // separate choices. Resolved before the first paint: no flash of the wrong theme.
  var scope = root.dataset.themeScope || 'customer';
  var KEY = 'theme-mode:' + scope;
  var mq = matchMedia('(prefers-color-scheme: dark)');
  var mode = qs.get('theme') || localStorage.getItem(KEY) || root.dataset.themeDefault || 'system';
  var scales = {};
  function scaleOf(hex) {
    return scales[hex] || (scales[hex] = window.Accent.scale(hex));
  }
  function resolved() {
    return mode === 'system' ? (mq.matches ? 'dark' : 'light') : mode;
  }
  function paint() {
    var t = resolved();
    root.setAttribute('data-theme', t);
    root.setAttribute('data-theme-mode', mode);
    if (!window.Accent) return;
    var brandKey = 'accent:' + (root.dataset.business || '');
    var a = qs.get('accent')
      ? '#' + qs.get('accent').replace('#', '')
      : localStorage.getItem(brandKey) || root.dataset.accent;
    if (a) Accent.apply(root, scaleOf(a), t);
    var f =
      qs.get('font') ||
      localStorage.getItem('font:' + (root.dataset.business || '')) ||
      root.dataset.font;
    var font = window.Accent.FONTS.filter(function (x) {
      return x.id === f;
    })[0];
    if (font) root.style.setProperty('--font-display', font.display);
    // Elements with their own business colour (marketplace cards)
    document.querySelectorAll('[data-accent]:not(html)').forEach(function (el) {
      Accent.apply(el, scaleOf(el.dataset.accent), t);
    });
  }
  paint();
  mq.addEventListener('change', function () {
    if (mode === 'system') paint();
  });

  var P = (window.Proto = {});
  P.paint = paint;
  P.scaleOf = scaleOf;
  P.setMode = function (m) {
    mode = m;
    localStorage.setItem(KEY, m);
    paint();
    document.querySelectorAll('[data-theme-control] button').forEach(function (b) {
      b.setAttribute('aria-pressed', b.dataset.mode === m);
    });
  };
  P.mode = function () {
    return mode;
  };

  // ---- Icons --------------------------------------------------------------
  var I = {
    search: '<circle cx="11" cy="11" r="7"/><path d="m20.5 20.5-4.3-4.3"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    'chevron-right': '<path d="m9 18 6-6-6-6"/>',
    'chevron-left': '<path d="m15 18-6-6 6-6"/>',
    'chevron-down': '<path d="m6 9 6 6 6-6"/>',
    'arrow-left': '<path d="M19 12H5M12 19l-7-7 7-7"/>',
    'arrow-right': '<path d="M5 12h14M12 5l7 7-7 7"/>',
    'arrow-up-right': '<path d="M7 17 17 7M7 7h10v10"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    pin: '<path d="M19 10c0 5-7 11.5-7 11.5S5 15 5 10a7 7 0 0 1 14 0Z"/><circle cx="12" cy="10" r="2.5"/>',
    bag: '<path d="M5 7h14l-1 13a1.5 1.5 0 0 1-1.5 1.4h-9A1.5 1.5 0 0 1 6 20Z"/><path d="M9 10V6a3 3 0 0 1 6 0v4"/>',
    truck:
      '<path d="M14 17V6a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h1M14 8h4l4 4v4a1 1 0 0 1-1 1h-1M9 17h6"/><circle cx="6.5" cy="17.5" r="2"/><circle cx="17.5" cy="17.5" r="2"/>',
    store:
      '<path d="M4 4h16l1 5a3 3 0 0 1-6 .5 3 3 0 0 1-6 0A3 3 0 0 1 3 9Z"/><path d="M5 12v8h14v-8M10 20v-5h4v5"/>',
    utensils:
      '<path d="M4 3v6a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2V3M7 3v18M20 15V3a4 4 0 0 0-4 4v6a2 2 0 0 0 2 2h2Zm0 0v6"/>',
    calendar:
      '<rect x="3" y="4.5" width="18" height="17" rx="2.5"/><path d="M8 2.5v4M16 2.5v4M3 10h18"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    users:
      '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20.5a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20.5a6.5 6.5 0 0 0-4-6"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4.5M12 8h.01"/>',
    alert:
      '<path d="M10.3 4 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 4a2 2 0 0 0-3.4 0Z"/><path d="M12 9.5v4M12 17h.01"/>',
    home: '<path d="M3.5 10.5 12 3.5l8.5 7V20a1 1 0 0 1-1 1H15v-6H9v6H4.5a1 1 0 0 1-1-1Z"/>',
    inbox:
      '<path d="M22 13h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5h13l3.5 8v6a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-6Z"/>',
    card: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19M6.5 15h3"/>',
    sliders:
      '<path d="M4 20v-6M4 10V4M12 20v-8M12 8V4M20 20v-4M20 12V4M1.5 14h5M9.5 8h5M17.5 16h5"/>',
    receipt:
      '<path d="M5 2.5v19l2.3-1.3 2.3 1.3 2.4-1.3 2.4 1.3 2.3-1.3 2.3 1.3v-19l-2.3 1.3-2.3-1.3L12 3.8 9.6 2.5 7.3 3.8Z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
    phone:
      '<path d="M21.5 16.5v3a2 2 0 0 1-2.2 2A19.5 19.5 0 0 1 2.5 4.7 2 2 0 0 1 4.5 2.5h3a2 2 0 0 1 2 1.7l.5 2.6a2 2 0 0 1-.6 1.8L8 10a16 16 0 0 0 6 6l1.4-1.4a2 2 0 0 1 1.8-.6l2.6.5a2 2 0 0 1 1.7 2Z"/>',
    message: '<path d="M21 14.5a2 2 0 0 1-2 2H8l-5 4.5V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z"/>',
    camera:
      '<path d="M14.5 4h-5L7.5 6.5H4A1.5 1.5 0 0 0 2.5 8v10A1.5 1.5 0 0 0 4 19.5h16a1.5 1.5 0 0 0 1.5-1.5V8A1.5 1.5 0 0 0 20 6.5h-3.5Z"/><circle cx="12" cy="12.5" r="3.5"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
    sparkle:
      '<path d="M12 3.5 13.8 9l5.7 1.8-5.7 1.8L12 18l-1.8-5.4L4.5 10.8 10.2 9Z"/><path d="M19 16.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7Z"/>',
    leaf: '<path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.5 19 2c1 2 2 4.2 2 8 0 5.5-4.8 10-10 10Z"/><path d="M2.5 21.5c0-3 1.9-5.5 6-7"/>',
    flame:
      '<path d="M12 22a7 7 0 0 0 7-7c0-2.5-1.3-4.5-3-6.2.1 1.7-.7 3-2 3.2.7-3.3-1-6.5-4-9 .1 3-1.6 5-3.2 6.8A7.6 7.6 0 0 0 5 15a7 7 0 0 0 7 7Z"/>',
    wheat:
      '<path d="M12 22V9M12 13c-2.5 0-4-1.5-4-4 2.5 0 4 1.5 4 4Zm0 0c2.5 0 4-1.5 4-4-2.5 0-4 1.5-4 4Zm0-4c-2.5 0-4-1.5-4-4 2.5 0 4 1.5 4 4Zm0 0c2.5 0 4-1.5 4-4-2.5 0-4 1.5-4 4ZM12 5V2"/>',
    globe:
      '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4"/>',
    moon: '<path d="M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a6.5 6.5 0 0 0 11 11Z"/>',
    grip: '<circle cx="9" cy="6" r=".9"/><circle cx="15" cy="6" r=".9"/><circle cx="9" cy="12" r=".9"/><circle cx="15" cy="12" r=".9"/><circle cx="9" cy="18" r=".9"/><circle cx="15" cy="18" r=".9"/>',
    pause:
      '<rect x="6" y="4.5" width="4" height="15" rx="1"/><rect x="14" y="4.5" width="4" height="15" rx="1"/>',
    printer:
      '<path d="M6 9V2.5h12V9M6 18H4a1.5 1.5 0 0 1-1.5-1.5v-5A2.5 2.5 0 0 1 5 9h14a2.5 2.5 0 0 1 2.5 2.5v5A1.5 1.5 0 0 1 20 18h-2"/><path d="M6 14h12v7.5H6Z"/>',
    'wifi-off':
      '<path d="M2 2l20 20M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5-2.7M19 13a10 10 0 0 0-2.3-1.7M2 8.8A15 15 0 0 1 6 6.4M22 8.8a15 15 0 0 0-11.5-3.7M12 20h.01"/>',
    bell: '<path d="M6 8.5a6 6 0 0 1 12 0c0 6.5 3 8.5 3 8.5H3s3-2 3-8.5M10.3 21a2 2 0 0 0 3.4 0"/>',
    filter: '<path d="M3 4.5h18l-7 8.3v6.2l-4 2v-8.2Z"/>',
    qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20.5h.01M17.5 20.5H21M20.5 17.5v.01"/>',
    'trend-up': '<path d="m22 7-8.5 8.5-5-5L2 17"/><path d="M16 7h6v6"/>',
    'trend-down': '<path d="m22 17-8.5-8.5-5 5L2 7"/><path d="M16 17h6v-6"/>',
    box: '<path d="M21 8 12 3 3 8v8l9 5 9-5Z"/><path d="m3 8 9 5 9-5M12 13v8"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    scissors:
      '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12"/>',
    coffee:
      '<path d="M17 8h1a4 4 0 1 1 0 8h-1M3 8h14v8a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5ZM7 2v3M11 2v3M15 2v3"/>',
    wrench:
      '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9Z"/>',
    book: '<path d="M2.5 4.5h6a3.5 3.5 0 0 1 3.5 3.5v13a2.5 2.5 0 0 0-2.5-2.5h-7ZM21.5 4.5h-6A3.5 3.5 0 0 0 12 8v13a2.5 2.5 0 0 1 2.5-2.5h7Z"/>',
    heart:
      '<path d="M19 14c1.5-1.5 2.5-3.2 2.5-5.3A5 5 0 0 0 16.5 3.5c-1.8 0-3 .6-4.5 2-1.5-1.4-2.7-2-4.5-2a5 5 0 0 0-5 5.2C2.5 10.8 3.5 12.5 5 14l7 7Z"/>',
    star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9Z"/>',
    lock: '<rect x="4" y="10.5" width="16" height="11" rx="2"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/>',
    shield:
      '<path d="M12 21.5s8-3.8 8-9.8V5.2L12 2.5 4 5.2v6.5c0 6 8 9.8 8 9.8Z"/><path d="m9 12 2 2 4-4"/>',
    refresh:
      '<path d="M3 12a9 9 0 0 1 15.4-6.4L21 8M21 3v5h-5M21 12a9 9 0 0 1-15.4 6.4L3 16M3 21v-5h5"/>',
    copy: '<rect x="9" y="9" width="12.5" height="12.5" rx="2"/><path d="M5 15H4a1.5 1.5 0 0 1-1.5-1.5V4A1.5 1.5 0 0 1 4 2.5h9.5A1.5 1.5 0 0 1 15 4v1"/>',
    edit: '<path d="M12 20.5h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    trash:
      '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8.5 6V4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v2"/>',
    zap: '<path d="M13 2 3.5 14H12l-1 8 9.5-12H12Z"/>',
    monitor: '<rect x="2.5" y="3.5" width="19" height="13" rx="2"/><path d="M8 21h8M12 16.5V21"/>',
    percent:
      '<path d="M19 5 5 19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
    cash: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 12h.01M18 12h.01"/>',
    bank: '<path d="M3 21.5h18M5.5 18v-7M10 18v-7M14 18v-7M18.5 18v-7M12 2.5 21 8H3Z"/>',
    chart: '<path d="M3 3v18h18"/><path d="M7.5 16v-5M12 16V7M16.5 16v-3"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.2 9a3 3 0 0 1 5.8 1c0 2-3 2.8-3 2.8M12 17h.01"/>',
    send: '<path d="m3 11 18-8-8 18-2-8Z"/>',
    hand: '<path d="M18 11V6a2 2 0 0 0-4 0v5M14 10V4a2 2 0 0 0-4 0v6M10 10.5V6a2 2 0 0 0-4 0v8a8 8 0 0 0 16 0v-3a2 2 0 0 0-4 0"/>',
    dot: '<circle cx="12" cy="12" r="4"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
    link: '<path d="M10 13.5a5 5 0 0 0 7.1.4l2.9-2.9a5 5 0 0 0-7.1-7.1l-1.6 1.6M14 10.5a5 5 0 0 0-7.1-.4L4 13a5 5 0 0 0 7.1 7.1l1.6-1.6"/>',
    image:
      '<rect x="3" y="3" width="18" height="18" rx="2.5"/><circle cx="9" cy="9" r="2"/><path d="m21 15-4.5-4.5L6 21"/>',
    language:
      '<path d="M4 5h8M8 3v2M10.5 5c-.8 4-3.2 7-6.5 8.5M6 9c1 2 3 3.5 5.5 4.5M13 21l4-9 4 9M14.5 18h5"/>',
  };
  P.icon = function (name, cls) {
    return (
      '<svg class="icon ' + (cls || '') + '" aria-hidden="true"><use href="#i-' + name + '"/></svg>'
    );
  };
  function sprite() {
    var s = '<svg xmlns="http://www.w3.org/2000/svg" style="display:none">';
    for (var k in I) s += '<symbol id="i-' + k + '" viewBox="0 0 24 24">' + I[k] + '</symbol>';
    return s + '</svg>';
  }

  // ---- Money (integer minor units; display via Intl) ----------------------
  P.fmt = function (minor, currency, locale) {
    var b = document.body;
    currency = currency || b.dataset.currency || 'USD';
    locale = locale || b.dataset.locale || 'en';
    var digits = new Intl.NumberFormat('en', {
      style: 'currency',
      currency: currency,
    }).resolvedOptions().maximumFractionDigits;
    // A menu priced in whole units (data-whole on body) shows whole amounts without decimals, the same
    // way its printed menu does; any amount with cents still shows them.
    var whole = b.hasAttribute('data-whole') && minor % Math.pow(10, digits) === 0;
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: currency,
      currencyDisplay: b.dataset.currencyDisplay || 'symbol',
      minimumFractionDigits: whole ? 0 : digits,
      maximumFractionDigits: whole ? 0 : digits,
    }).format(minor / Math.pow(10, digits));
  };
  // Fee: basis points, half-up, computed once on the base (mirrors packages/money).
  P.fee = function (baseMinor, bps) {
    return Math.floor((baseMinor * bps + 5000) / 10000);
  };

  // ---- Announcer (aria-live) and toast ------------------------------------
  var live, toastEl, toastTimer;
  P.say = function (msg) {
    if (live) {
      live.textContent = '';
      setTimeout(function () {
        live.textContent = msg;
      }, 30);
    }
  };
  P.toast = function (msg, action) {
    if (!toastEl) return;
    toastEl.querySelector('.toast__msg').textContent = msg;
    var a = toastEl.querySelector('.btn');
    a.hidden = !action;
    if (action) a.textContent = action;
    toastEl.classList.add('is-on');
    P.say(msg);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.remove('is-on');
    }, 3200);
  };

  // ---- Sheets (native dialog) --------------------------------------------
  P.open = function (id, opener) {
    var d = document.getElementById(id);
    if (!d || d.open) return;
    d._opener = opener || document.activeElement;
    d.showModal();
    root.classList.add('has-modal');
    d.dispatchEvent(new CustomEvent('proto:open', { detail: { opener: d._opener } }));
  };
  P.close = function (d) {
    if (!d || !d.open) return;
    var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    var done = function () {
      d.classList.remove('is-closing');
      d.close();
    };
    if (reduce || innerWidth >= 768) return done();
    d.classList.add('is-closing');
    setTimeout(done, 220);
  };

  // Wordmark: "dalo" drawn on the module grid of a QR code. The bowls of d, a and o are the rounded
  // rings of a QR position marker; the o is a complete marker, its centre in ember. The mark says what
  // the product is (your own link and QR code) and needs no font. The app icon is the d with the same
  // centre. Alternative "mono" (opts.style): monoline circles and stems with an ember point.
  var WM = {
    vb: '-2 -114 288 116',
    rings:
      'M19 -70H51A19 19 0 0 1 70 -51V-19A19 19 0 0 1 51 0H19A19 19 0 0 1 0 -19V-51A19 19 0 0 1 19 -70ZM19 -56H51A5 5 0 0 1 56 -51V-19A5 5 0 0 1 51 -14H19A5 5 0 0 1 14 -19V-51A5 5 0 0 1 19 -56ZM107 -70H139A19 19 0 0 1 158 -51V-19A19 19 0 0 1 139 0H107A19 19 0 0 1 88 -19V-51A19 19 0 0 1 107 -70ZM107 -56H139A5 5 0 0 1 144 -51V-19A5 5 0 0 1 139 -14H107A5 5 0 0 1 102 -19V-51A5 5 0 0 1 107 -56ZM233 -70H265A19 19 0 0 1 284 -51V-19A19 19 0 0 1 265 0H233A19 19 0 0 1 214 -19V-51A19 19 0 0 1 233 -70ZM233 -56H265A5 5 0 0 1 270 -51V-19A5 5 0 0 1 265 -14H233A5 5 0 0 1 228 -19V-51A5 5 0 0 1 233 -56Z',
    stems:
      'M59 -112H67A3 3 0 0 1 70 -109V-43A3 3 0 0 1 67 -40H59A3 3 0 0 1 56 -43V-109A3 3 0 0 1 59 -112ZM147 -16H165A3 3 0 0 1 168 -13V-3A3 3 0 0 1 165 0H147A3 3 0 0 1 144 -3V-13A3 3 0 0 1 147 -16ZM183 -112H191A3 3 0 0 1 194 -109V-3A3 3 0 0 1 191 0H183A3 3 0 0 1 180 -3V-109A3 3 0 0 1 183 -112Z',
    ember:
      'M242 -46H256A4 4 0 0 1 260 -42V-28A4 4 0 0 1 256 -24H242A4 4 0 0 1 238 -28V-42A4 4 0 0 1 242 -46Z',
  };
  function wordmarkSVG(opts) {
    opts = opts || {};
    var ember = 'var(--wm-o, var(--brand))';
    if (opts.style !== 'mono') {
      return (
        '<svg viewBox="' +
        WM.vb +
        '" aria-hidden="true" focusable="false"><path fill="currentColor" fill-rule="evenodd" d="' +
        WM.rings +
        '"/>' +
        '<path fill="currentColor" d="' +
        WM.stems +
        '"/><path fill="' +
        ember +
        '" d="' +
        WM.ember +
        '"/></svg>'
      );
    }
    var sw = 13,
      h = sw / 2,
      r = 18.5,
      B = 81,
      cy = B - r - h,
      g = 8;
    var dcx = r + h,
      dst = dcx + r,
      acx = dst + h + g + r + h - 2,
      ast = acx + r,
      lx = ast + h + g + 1 + h,
      ocx = lx + h + g + r + h - 1,
      W = ocx + r + h;
    var ink = 'stroke="currentColor" stroke-width="' + sw + '" stroke-linecap="round" fill="none"';
    var pr = h * 1.3,
      px = W + 6 + pr;
    return (
      '<svg viewBox="0 0 ' +
      (px + pr + 2) +
      ' ' +
      B +
      '" aria-hidden="true" focusable="false">' +
      '<circle cx="' +
      dcx +
      '" cy="' +
      cy +
      '" r="' +
      r +
      '" ' +
      ink +
      '/><path d="M' +
      dst +
      ' ' +
      h +
      'V' +
      (B - h) +
      '" ' +
      ink +
      '/>' +
      '<circle cx="' +
      acx +
      '" cy="' +
      cy +
      '" r="' +
      r +
      '" ' +
      ink +
      '/><path d="M' +
      ast +
      ' ' +
      (cy - r) +
      'V' +
      (B - h) +
      '" ' +
      ink +
      '/>' +
      '<path d="M' +
      lx +
      ' ' +
      h +
      'V' +
      (B - h) +
      '" ' +
      ink +
      '/>' +
      '<circle cx="' +
      ocx +
      '" cy="' +
      cy +
      '" r="' +
      r +
      '" ' +
      ink +
      '/>' +
      '<circle cx="' +
      px +
      '" cy="' +
      (B - pr) +
      '" r="' +
      pr +
      '" fill="' +
      ember +
      '"/></svg>'
    );
  }
  window.Wordmark = { svg: wordmarkSVG };

  // Prototype-only locale checks: ?dir=rtl mirrors the page; ?lang=en-XA pseudo-localises every UI
  // string (accented, about 35% longer, bracketed) so clipped or hard-coded strings show up in review.
  // Tokens with digits (prices, times, counts) keep their letters: the real product formats them with
  // Intl. Business data (names, menu items, people) is content, not UI: mark it translate="no".
  var PSEUDO = {
    a: 'á',
    e: 'é',
    i: 'í',
    o: 'ö',
    u: 'ü',
    c: 'ç',
    n: 'ñ',
    y: 'ý',
    A: 'Å',
    E: 'É',
    O: 'Ø',
    U: 'Ü',
    S: 'Š',
    C: 'Ç',
  };
  // Business data (names, menu items, people, addresses) is content: it never goes through i18n, so the
  // pseudo-locale leaves it alone. Real pages mark it with translate="no"; the prototype also lists the
  // shared data slots here.
  var SKIP =
    'script, style, svg, .proto, .wordmark, code, kbd, [translate="no"], .biz__name, .appbar__title .t-xs, ' +
    '.cline__main .strong, .cline__opts, .line__n, .line__o, .dt td.trunc, .cust, ' +
    '.item__name, .item__desc, .titem__n, .titem__mods, .addr';
  function pseudoText(v) {
    if (!v || !v.trim() || v.trim().charAt(0) === '[') return v;
    var lead = v.match(/^\s*/)[0],
      trail = v.match(/\s*$/)[0],
      core = v.trim(),
      changed = false;
    var out = core.replace(/\S+/g, function (tok) {
      if (/\d/.test(tok)) return tok;
      if (/^[A-Z&]{1,3}$/.test(tok)) return tok; // monograms and codes (L&L, MX, HST) are data or standards
      var t = tok.replace(/[a-zA-Z]/g, function (ch) {
        return PSEUDO[ch] || ch;
      });
      if (t !== tok) changed = true;
      return t;
    });
    if (!changed) return v;
    var pad = Math.max(1, Math.min(Math.ceil(core.length * 0.35), 12));
    return lead + '[' + out + ' ' + '·'.repeat(pad) + ']' + trail;
  }
  function pseudoLocalise(root) {
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        var el = n.parentElement;
        if (!el || !n.nodeValue.trim() || el.closest(SKIP)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(function (n) {
      var v = pseudoText(n.nodeValue);
      if (v !== n.nodeValue) n.nodeValue = v;
    });
    var els = root.querySelectorAll
      ? root.querySelectorAll('[placeholder], [aria-label], [title]')
      : [];
    Array.prototype.forEach.call(els, function (el) {
      if (el.closest(SKIP)) return;
      ['placeholder', 'aria-label', 'title'].forEach(function (k) {
        var v = el.getAttribute(k);
        if (v) el.setAttribute(k, pseudoText(v));
      });
    });
  }
  function watchPseudo() {
    // Strings written later by page scripts (totals, timers, toasts) get the same treatment.
    new MutationObserver(function (list) {
      list.forEach(function (m) {
        if (m.type === 'characterData') {
          var el = m.target.parentElement;
          if (el && !el.closest(SKIP)) {
            var v = pseudoText(m.target.nodeValue);
            if (v !== m.target.nodeValue) m.target.nodeValue = v;
          }
        } else {
          m.addedNodes.forEach(function (n) {
            if (n.nodeType === 1) pseudoLocalise(n);
            else if (n.nodeType === 3 && n.parentElement && !n.parentElement.closest(SKIP)) {
              var v = pseudoText(n.nodeValue);
              if (v !== n.nodeValue) n.nodeValue = v;
            }
          });
        }
      });
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  }

  function wire() {
    document.querySelectorAll('.wordmark').forEach(function (w) {
      w.innerHTML = wordmarkSVG({ style: w.getAttribute('data-style') || 'marker' });
    });
    document.body.insertAdjacentHTML('afterbegin', sprite());
    if (qs.get('shot')) document.body.classList.add('shot');
    if (qs.get('dir') === 'rtl') document.documentElement.setAttribute('dir', 'rtl');
    if (qs.get('lang') === 'en-XA') {
      document.documentElement.setAttribute('lang', 'en-XA');
      pseudoLocalise(document.body);
      watchPseudo();
    }
    // Option rows (tips) fold to two per row when any label would not fit on one line.
    function foldTiles() {
      document.querySelectorAll('.tiles').forEach(function (g) {
        g.classList.remove('tiles--fold');
        // Measure each label on one line: a label that would wrap folds the row too.
        g.classList.add('tiles--measure');
        var over =
          g.scrollWidth > g.clientWidth + 1 ||
          Array.prototype.some.call(g.querySelectorAll('label'), function (l) {
            return l.scrollWidth > l.clientWidth + 1;
          });
        g.classList.remove('tiles--measure');
        g.classList.toggle('tiles--fold', over);
      });
    }
    foldTiles();
    // Measure again once translated strings and web fonts are in place.
    requestAnimationFrame(foldTiles);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(foldTiles);
    window.addEventListener('resize', foldTiles);

    live = document.createElement('div');
    live.className = 'sr-only';
    live.setAttribute('aria-live', 'polite');
    document.body.appendChild(live);
    toastEl = document.querySelector('.toast');

    // Theme control: Light / Dark / System
    paint();
    document.querySelectorAll('[data-theme-control]').forEach(function (g) {
      var compact = g.hasAttribute('data-compact');
      g.setAttribute('role', 'group');
      g.setAttribute('aria-label', 'Theme');
      g.innerHTML = [
        ['light', 'Light', 'sun'],
        ['dark', 'Dark', 'moon'],
        ['system', 'System', 'monitor'],
      ]
        .map(function (o) {
          return (
            '<button type="button" data-mode="' +
            o[0] +
            '" aria-pressed="' +
            (mode === o[0]) +
            '"' +
            (compact ? ' aria-label="' + o[1] + ' theme" title="' + o[1] + '"' : '') +
            '><svg class="icon icon--sm" aria-hidden="true"><use href="#i-' +
            o[2] +
            '"/></svg>' +
            (compact ? '' : o[1]) +
            '</button>'
          );
        })
        .join('');
      g.addEventListener('click', function (e) {
        var b = e.target.closest('button[data-mode]');
        if (b) {
          P.setMode(b.dataset.mode);
          P.say(b.textContent.trim() || b.getAttribute('aria-label'));
        }
      });
    });

    // Sheets
    document.addEventListener('click', function (e) {
      var o = e.target.closest('[data-open]');
      if (o) {
        e.preventDefault();
        P.open(o.dataset.open, o);
        return;
      }
      var c = e.target.closest('[data-close]');
      if (c) {
        e.preventDefault();
        P.close(c.closest('dialog'));
      }
    });
    document.querySelectorAll('dialog.sheet').forEach(function (d) {
      d.addEventListener('cancel', function (e) {
        e.preventDefault();
        P.close(d);
      });
      d.addEventListener('click', function (e) {
        if (e.target === d) P.close(d);
      }); // backdrop
      d.addEventListener('close', function () {
        root.classList.remove('has-modal');
        if (d._opener && d._opener.focus) d._opener.focus();
      });
    });

    // Steppers
    document.querySelectorAll('[data-stepper]').forEach(function (s) {
      var out = s.querySelector('output'),
        min = +(s.dataset.min || 1),
        max = +(s.dataset.max || 99);
      var dec = s.querySelector('[data-step="-1"]'),
        inc = s.querySelector('[data-step="1"]');
      function set(v) {
        v = Math.max(min, Math.min(max, v));
        out.value = out.textContent = v;
        dec.disabled = v <= min;
        inc.disabled = v >= max;
        s.dispatchEvent(new CustomEvent('proto:change', { bubbles: true, detail: v }));
      }
      dec.addEventListener('click', function () {
        set(+out.textContent - 1);
      });
      inc.addEventListener('click', function () {
        set(+out.textContent + 1);
      });
      set(+out.textContent);
    });

    // Max-choice groups: disable the rest when the max is reached
    document.querySelectorAll('[data-max-choice]').forEach(function (g) {
      var max = +g.dataset.maxChoice;
      g.addEventListener('change', function () {
        var boxes = g.querySelectorAll('input[type=checkbox]');
        var n = g.querySelectorAll('input:checked').length;
        boxes.forEach(function (b) {
          if (!b.checked) b.disabled = n >= max;
        });
      });
    });

    // Tabs / filters with aria-pressed
    document.querySelectorAll('[data-pressed-group]').forEach(function (g) {
      g.addEventListener('click', function (e) {
        var b = e.target.closest('button');
        if (!b || !g.contains(b)) return;
        g.querySelectorAll('button').forEach(function (x) {
          x.setAttribute('aria-pressed', x === b);
        });
      });
    });

    // Step flows: [data-flow] containing [data-step-panel="n"], buttons [data-goto="n"]
    document.querySelectorAll('[data-flow]').forEach(function (f) {
      function go(n, focus) {
        f.dataset.at = n;
        f.querySelectorAll('[data-step-panel]').forEach(function (p) {
          p.hidden = p.dataset.stepPanel !== String(n);
        });
        f.querySelectorAll('[data-step-dot]').forEach(function (d) {
          var k = +d.dataset.stepDot;
          d.classList.toggle('is-done', k < n);
          d.classList.toggle('is-on', k === +n);
          if (k === +n) d.setAttribute('aria-current', 'step');
          else d.removeAttribute('aria-current');
        });
        var p = f.querySelector('[data-step-panel="' + n + '"]');
        if (focus && p) {
          var h = p.querySelector('h1,h2');
          if (h) {
            h.setAttribute('tabindex', '-1');
            h.focus({ preventScroll: true });
          }
          scrollTo({ top: 0 });
        }
        f.dispatchEvent(new CustomEvent('proto:step', { detail: +n }));
      }
      f.addEventListener('click', function (e) {
        var g = e.target.closest('[data-goto]');
        if (g) {
          e.preventDefault();
          go(g.dataset.goto, true);
        }
      });
      var m = location.hash.match(/step=(\w+)/);
      go(m ? m[1] : f.dataset.at || 1, false);
    });

    // Scroll-spy category nav
    var nav = document.querySelector('[data-spy]');
    if (nav && 'IntersectionObserver' in window) {
      var links = [].slice.call(nav.querySelectorAll('a[href^="#"]'));
      var map = {};
      links.forEach(function (a) {
        map[a.getAttribute('href').slice(1)] = a;
      });
      var setActive = function (id) {
        links.forEach(function (a) {
          var on = a === map[id];
          a.classList.toggle('is-on', on);
          if (on) a.setAttribute('aria-current', 'true');
          else a.removeAttribute('aria-current');
        });
        var a = map[id];
        if (a && a.scrollIntoView && nav.scrollWidth > nav.clientWidth) {
          nav.scrollTo({ left: a.offsetLeft - 16, behavior: 'smooth' });
        }
      };
      var io = new IntersectionObserver(
        function (es) {
          es.forEach(function (en) {
            if (en.isIntersecting) setActive(en.target.id);
          });
        },
        { rootMargin: '-120px 0px -65% 0px' },
      );
      Object.keys(map).forEach(function (id) {
        var s = document.getElementById(id);
        if (s) io.observe(s);
      });
    }

    // Deep link: #open=<dialog id>
    var m = location.hash.match(/open=([\w-]+)/);
    if (m) P.open(m[1]);

    // Middle-dot lists ("Indian · 1.2 mi · delivery £1.99") break only after a dot: each short token
    // keeps its words together and the dot stays with the token before it. (The product does this in
    // its text component; here it runs once over the page, and again for content added later.)
    function bindDots(root) {
      var w = document.createTreeWalker(root || document.body, NodeFilter.SHOW_TEXT, {
        acceptNode: function (n) {
          return n.nodeValue.indexOf(' · ') > -1 &&
            !n.parentNode.closest('script,style,code,textarea,input')
            ? 1
            : 2;
        },
      });
      var list = [];
      while (w.nextNode()) list.push(w.currentNode);
      list.forEach(function (n) {
        n.nodeValue = n.nodeValue
          .split(' \u00b7 ')
          .map(function (s, i) {
            if (i === 0) return s;
            var m = s.match(/^(\S+(?: \S+){0,2})(.*)$/);
            return m && m[1].length <= 22 ? m[1].replace(/ /g, '\u00a0') + m[2] : s;
          })
          .join(' · ');
      });
    }
    bindDots();
    P.bindDots = bindDots;

    document.dispatchEvent(new Event('proto:ready'));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
})();
