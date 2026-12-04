/* Prototype: "Brand colour" control for the storefront demo. It shows what the
   business sees in Storefront > Look: presets, a custom colour, the generated
   light and dark scales, and the contrast decision (used as is / adjusted /
   refused with a suggestion). Status colours never change. */
document.addEventListener('proto:ready', function () {
  var root = document.documentElement,
    key = 'accent:' + (root.dataset.business || ''),
    fkey = 'font:' + (root.dataset.business || '');
  var current = localStorage.getItem(key) || root.dataset.accent;
  var html =
    '<dialog class="sheet" id="brand-picker" aria-labelledby="bp-t" lang="en"><div class="sheet__grab" aria-hidden="true"></div>' +
    '<div class="sheet__head"><h2 id="bp-t" class="t-xl">Brand colour</h2><button class="iconbtn" data-close aria-label="Close"><svg class="icon"><use href="#i-x"/></svg></button></div>' +
    '<div class="sheet__body bp">' +
    '<p class="t-sm muted">Pick one colour. We build the light and dark versions and keep every text readable (WCAG AA). Sale, error and success colours never change.</p>' +
    '<fieldset><legend class="caps">Presets</legend><div class="bp__sw" role="radiogroup" aria-label="Preset colours">' +
    Accent.PRESETS.map(function (p) {
      return (
        '<button type="button" role="radio" class="bp__swatch" data-hex="' +
        p.hex +
        '" style="--sw:' +
        p.hex +
        '" aria-label="' +
        p.name +
        '"><span>' +
        p.name +
        '</span></button>'
      );
    }).join('') +
    '</div></fieldset>' +
    '<div class="field"><label class="field__label" for="bp-hex">Your colour</label><div class="input-group"><input type="color" id="bp-pick" aria-label="Colour picker" class="bp__pick"><input class="input" id="bp-hex" spellcheck="false" autocomplete="off" inputmode="text" maxlength="7"></div>' +
    '<span class="field__hint">Or suggested from your logo: <button type="button" class="link" data-hex="#A8321E">#A8321E</button></span></div>' +
    '<div class="bp__verdict notice" role="status"></div>' +
    '<div class="bp__preview"><div class="bp__mode" data-p="light"><span class="caps">Light</span><div class="bp__btn">Ver pedido</div><div class="bp__scale"></div></div><div class="bp__mode" data-p="dark"><span class="caps">Dark</span><div class="bp__btn">Ver pedido</div><div class="bp__scale"></div></div></div>' +
    '<fieldset><legend class="caps">Headings</legend><div class="segmented" role="radiogroup">' +
    Accent.FONTS.map(function (f, i) {
      return (
        '<input type="radio" name="bp-font" id="bp-f' +
        i +
        '" value="' +
        f.id +
        '"><label for="bp-f' +
        i +
        '" style="font-family:' +
        f.display +
        '">' +
        f.name +
        '</label>'
      );
    }).join('') +
    '</div></fieldset></div>' +
    '<div class="sheet__foot"><button class="btn btn--primary btn--lg btn--block" data-close>Done</button></div></dialog>';
  document.body.insertAdjacentHTML('beforeend', html);
  var d = document.getElementById('brand-picker');
  d.addEventListener('cancel', function (e) {
    e.preventDefault();
    Proto.close(d);
  });
  d.addEventListener('click', function (e) {
    if (e.target === d) Proto.close(d);
  });
  var hex = d.querySelector('#bp-hex'),
    pick = d.querySelector('#bp-pick'),
    verdict = d.querySelector('.bp__verdict');

  function preview(s) {
    ['light', 'dark'].forEach(function (m) {
      var t = s[m],
        box = d.querySelector('[data-p="' + m + '"]');
      box.style.background = Accent.SURFACE[m];
      box.querySelector('.caps').style.color = m === 'dark' ? '#AEAEA6' : '#5C5C56';
      var b = box.querySelector('.bp__btn');
      b.style.background = t.accent;
      b.style.color = t['accent-contrast'];
      b.style.boxShadow = 'inset 0 0 0 1px ' + t['accent-line'];
      b.title = Accent.contrast(t.accent, t['accent-contrast']).toFixed(1) + ':1';
      box.querySelector('.bp__scale').innerHTML =
        ['accent', 'accent-hover', 'accent-pressed', 'accent-subtle', 'accent-text']
          .map(function (k) {
            return '<i style="background:' + t[k] + '" title="' + k + ' ' + t[k] + '"></i>';
          })
          .join('') +
        '<span style="color:' +
        t['accent-text'] +
        '">Aa ' +
        Accent.contrast(t['accent-text'], Accent.SURFACE[m]).toFixed(1) +
        ':1</span>';
    });
  }
  function choose(h, apply) {
    if (!/^#[0-9a-f]{6}$/i.test(h)) return;
    var s = Accent.scale(h);
    hex.value = h.toUpperCase();
    pick.value = h.toLowerCase();
    d.querySelectorAll('.bp__swatch').forEach(function (b) {
      b.setAttribute('aria-checked', b.dataset.hex.toUpperCase() === h.toUpperCase());
    });
    preview(s);
    verdict.className = 'bp__verdict notice';
    if (s.refused) {
      verdict.classList.add('notice--danger');
      verdict.innerHTML =
        '<svg class="icon"><use href="#i-alert"/></svg><span><strong>Too light to read on white.</strong> Buttons and links would fail contrast. We suggest <span class="bp__sugg"><i style="background:' +
        s.suggestion +
        '"></i><span class="num">' +
        s.suggestion +
        '</span></span>.<span class="bp__act"><button type="button" class="btn btn--outline btn--sm" data-hex="' +
        s.suggestion +
        '">Use suggestion</button></span></span>';
      return; // refused: the store keeps its current colour
    }
    var keptLight =
      !s.adjusted && s.light['accent-contrast'] !== '#FFFFFF' && s.light['accent-text'] !== s.input;
    if (keptLight) {
      verdict.classList.add('notice--success');
      verdict.innerHTML =
        '<svg class="icon"><use href="#i-check"/></svg><span>Your colour stays on buttons, with dark text. Links use a deeper shade, <span class="bp__sugg"><i style="background:' +
        s.light['accent-text'] +
        '"></i><span class="num">' +
        s.light['accent-text'] +
        '</span></span>, so they stay readable.</span>';
    } else if (s.adjusted || s.dark.accent !== s.input) {
      verdict.classList.add('notice--info');
      verdict.innerHTML =
        '<svg class="icon"><use href="#i-info"/></svg><span>Adjusted for contrast: light <span class="num">' +
        s.light.accent +
        '</span>, dark <span class="num">' +
        s.dark.accent +
        '</span>. Same hue, readable text.</span>';
    } else {
      verdict.classList.add('notice--success');
      verdict.innerHTML =
        '<svg class="icon"><use href="#i-check"/></svg><span>Readable as is in light and dark.</span>';
    }
    if (apply !== false) {
      localStorage.setItem(key, s.input);
      root.dataset.accent = s.input;
      Proto.paint();
    }
  }
  d.addEventListener('click', function (e) {
    var b = e.target.closest('[data-hex]');
    if (b) choose(b.dataset.hex);
  });
  hex.addEventListener('input', function () {
    var v = hex.value.trim();
    if (v[0] !== '#') v = '#' + v;
    choose(v);
  });
  pick.addEventListener('input', function () {
    choose(pick.value);
  });
  var f = localStorage.getItem(fkey) || 'system';
  d.querySelectorAll('input[name=bp-font]').forEach(function (r) {
    r.checked = r.value === f;
    r.addEventListener('change', function () {
      localStorage.setItem(fkey, r.value);
      Proto.paint();
      if (r.value === 'system') root.style.removeProperty('--font-display');
    });
  });
  choose(current, false);
  var q = new URLSearchParams(location.search).get('try');
  if (q) choose('#' + q, false);
  if (/open=brand-picker/.test(location.hash)) Proto.open('brand-picker');
});
