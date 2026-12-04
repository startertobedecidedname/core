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

  // Wordmark: "dalo" in Bricolage Grotesque ExtraBold converted to outlines (no font needed at run
  // time), letters in ink, then one ember point on the baseline: the settled total at the bottom of a
  // receipt. The same at every size; nothing trails the point, so it never reads as truncated text.
  // Alternative "mono" (opts.style): monoline circles and stems drawn from geometry, with the same point.
  var WM_GROTESK =
    '<path transform="translate(0 0)" d="M241.8565673828125 14.0Q179.7138671875 14.0 131.64251708984375 -18.42852783203125Q83.5711669921875 -50.8570556640625 56.21405029296875 -113.57135009765625Q28.85693359375 -176.28564453125 28.85693359375 -267.1429443359375Q28.85693359375 -351.857421875 52.85693359375 -413.21453857421875Q76.85693359375 -474.5716552734375 122.85687255859375 -507.71441650390625Q168.8568115234375 -540.857177734375 234.7137451171875 -540.857177734375Q282.9993896484375 -540.857177734375 317.927978515625 -522.4285888671875Q352.8565673828125 -504.0 375.8565673828125 -465.8570556640625Q398.8565673828125 -427.714111328125 410.713623046875 -368.571044921875H428.856201171875Q422.71337890625 -401.9996337890625 417.1419677734375 -433.57110595703125Q411.570556640625 -465.142578125 408.4991455078125 -493.57122802734375Q405.427734375 -521.9998779296875 405.427734375 -545.0V-711.42822265625H567.427734375V-228.284423828125V0.0H431.5704345703125L430.4276123046875 -159.0001220703125H414.8564453125Q403.8564453125 -99.8572998046875 380.7850341796875 -61.5001220703125Q357.713623046875 -23.1429443359375 323.07080078125 -4.57147216796875Q288.427978515625 14.0 241.8565673828125 14.0ZM299.427978515625 -115.5714111328125Q325.284912109375 -115.5714111328125 345.28485107421875 -126.928466796875Q365.2847900390625 -138.2855224609375 378.71337890625 -157.999755859375Q392.1419677734375 -177.7139892578125 399.21343994140625 -202.999755859375Q406.284912109375 -228.2855224609375 406.284912109375 -256.1429443359375V-271.1427001953125Q406.284912109375 -294.857177734375 400.8563232421875 -315.78582763671875Q395.427734375 -336.7144775390625 385.71343994140625 -354.07159423828125Q375.9991455078125 -371.4287109375 362.427734375 -383.92864990234375Q348.8563232421875 -396.4285888671875 332.0706787109375 -403.142822265625Q315.2850341796875 -409.8570556640625 296.7137451171875 -409.8570556640625Q264.5709228515625 -409.8570556640625 242.14239501953125 -390.5712890625Q219.7138671875 -371.2855224609375 207.9996337890625 -338.07122802734375Q196.285400390625 -304.85693359375 196.285400390625 -262.428466796875Q196.285400390625 -220.0 208.71392822265625 -186.71429443359375Q221.1424560546875 -153.4285888671875 244.4281005859375 -134.5Q267.7137451171875 -115.5714111328125 299.427978515625 -115.5714111328125Z"/><path transform="translate(601 0)" d="M181.2855224609375 14.0Q138.9998779296875 14.0 104.1427001953125 -1.99993896484375Q69.2855224609375 -17.9998779296875 48.5711669921875 -50.6427001953125Q27.8568115234375 -83.2855224609375 27.8568115234375 -133.428466796875Q27.8568115234375 -180.142822265625 45.99969482421875 -210.0714111328125Q64.142578125 -240.0 96.99969482421875 -257.9285888671875Q129.8568115234375 -275.857177734375 173.28521728515625 -286.5Q216.713623046875 -297.142822265625 266.8560791015625 -305.28564453125Q305.713623046875 -312.4285888671875 327.99945068359375 -317.57147216796875Q350.2852783203125 -322.71435546875 360.07098388671875 -331.857177734375Q369.856689453125 -341.0 369.856689453125 -357.8570556640625Q369.856689453125 -384.5714111328125 350.35662841796875 -401.28564453125Q330.8565673828125 -417.9998779296875 292.99951171875 -417.9998779296875Q267.571044921875 -417.9998779296875 244.9996337890625 -408.8570556640625Q222.42822265625 -399.7142333984375 207.285400390625 -380.07135009765625Q192.142578125 -360.428466796875 187.9998779296875 -328.7139892578125L45.1427001953125 -357.570556640625Q52.2852783203125 -408.5709228515625 74.71380615234375 -443.785400390625Q97.142333984375 -478.9998779296875 131.64239501953125 -500.78564453125Q166.1424560546875 -522.5714111328125 208.78533935546875 -532.2857055664062Q251.42822265625 -542.0 297.856689453125 -542.0Q377.4281005859375 -542.0 428.14239501953125 -514.78564453125Q478.856689453125 -487.5712890625 503.356689453125 -433.214111328125Q527.856689453125 -378.85693359375 527.856689453125 -296.9998779296875V-210.42822265625Q527.856689453125 -175.7139892578125 528.7138061523438 -140.499755859375Q529.5709228515625 -105.2855224609375 530.9994506835938 -70.28558349609375Q532.427978515625 -35.28564453125 534.713623046875 0.0H393.57080078125Q391.28515625 -28.5716552734375 388.99951171875 -62.714599609375Q386.7138671875 -96.8575439453125 385.571044921875 -133.857666015625H371.5712890625Q361.857177734375 -92.8575439453125 335.7857666015625 -59.07171630859375Q309.71435546875 -25.285888671875 270.5 -5.6429443359375Q231.28564453125 14.0 181.2855224609375 14.0ZM251.7139892578125 -101.71435546875Q269.285400390625 -101.71435546875 288.2139892578125 -108.21435546875Q307.142578125 -114.71435546875 324.35687255859375 -127.71441650390625Q341.5711669921875 -140.7144775390625 354.285400390625 -161.5003662109375Q366.9996337890625 -182.2862548828125 371.5709228515625 -210.429443359375L370.4281005859375 -266.428466796875L393.9996337890625 -264.857177734375Q379.714111328125 -252.4285888671875 358.64276123046875 -245.0Q337.5714111328125 -237.5714111328125 314.28570556640625 -233.35711669921875Q291.0 -229.142822265625 268.0714111328125 -224.642822265625Q245.142822265625 -220.142822265625 226.57135009765625 -212.92852783203125Q207.9998779296875 -205.7142333984375 196.92840576171875 -193.49993896484375Q185.85693359375 -181.28564453125 185.85693359375 -159.8570556640625Q185.85693359375 -132.7142333984375 204.64263916015625 -117.21429443359375Q223.4283447265625 -101.71435546875 251.7139892578125 -101.71435546875Z"/><path transform="translate(1156 0)" d="M51.4281005859375 0.0V-711.42822265625H211.1424560546875V0.0Z"/><path transform="translate(1401 0)" d="M295.7138671875 14.0Q216.8568115234375 14.0 156.42828369140625 -16.78570556640625Q95.999755859375 -47.5714111328125 61.85693359375 -109.35711669921875Q27.714111328125 -171.142822265625 27.714111328125 -264.142822265625Q27.714111328125 -358.857177734375 62.49981689453125 -420.357177734375Q97.2855224609375 -481.857177734375 158.21405029296875 -511.9285888671875Q219.142578125 -542.0 296.9996337890625 -542.0Q376.7138671875 -542.0 437.21380615234375 -511.21429443359375Q497.7137451171875 -480.4285888671875 531.6422729492188 -418.9285888671875Q565.57080078125 -357.4285888671875 565.57080078125 -264.0Q565.57080078125 -168.142822265625 530.2136840820312 -106.35711669921875Q494.8565673828125 -44.5714111328125 433.642333984375 -15.28570556640625Q372.4281005859375 14.0 295.7138671875 14.0ZM300.2852783203125 -103.857177734375Q334.142333984375 -103.857177734375 356.8565673828125 -120.7857666015625Q379.57080078125 -137.71435546875 391.1422119140625 -171.71435546875Q402.713623046875 -205.71435546875 402.713623046875 -254.4285888671875Q402.713623046875 -307.0 390.1422119140625 -343.0714111328125Q377.57080078125 -379.142822265625 353.3565673828125 -398.42852783203125Q329.142333984375 -417.7142333984375 292.571044921875 -417.7142333984375Q259.7139892578125 -417.7142333984375 236.71405029296875 -400.78564453125Q213.714111328125 -383.8570556640625 202.1427001953125 -349.8570556640625Q190.5712890625 -315.8570556640625 190.5712890625 -266.142822265625Q190.5712890625 -186.71435546875 219.35693359375 -145.2857666015625Q248.142578125 -103.857177734375 300.2852783203125 -103.857177734375Z"/>';
  function wordmarkSVG(opts) {
    opts = opts || {};
    var ember = 'var(--wm-o, var(--brand))';
    if (opts.style !== 'mono') {
      return (
        '<svg viewBox="0 -730 2197 744" aria-hidden="true" focusable="false"><g fill="currentColor">' +
        WM_GROTESK +
        '</g>' +
        '<circle cx="2084.6" cy="-84" r="84" fill="' +
        ember +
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
    '.cline__main .strong, .cline__opts, .line__n, .line__o, .dt td:nth-child(3), .dt td.trunc, .cust, ' +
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
      w.innerHTML = wordmarkSVG({ style: w.getAttribute('data-style') || 'grotesk' });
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
        var over =
          g.scrollWidth > g.clientWidth + 1 ||
          Array.prototype.some.call(g.querySelectorAll('label'), function (l) {
            return l.scrollWidth > l.clientWidth + 1;
          });
        g.classList.toggle('tiles--fold', over);
      });
    }
    foldTiles();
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

    document.dispatchEvent(new Event('proto:ready'));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
})();
