/* Business accent scale generator.
   One brand colour in, a full accent scale out, for light and dark, with WCAG AA
   guaranteed. Works in OKLCH so lightness changes keep the hue. Pure functions,
   no DOM: the same file runs in the browser (window.Accent) and in Node
   (design/tools/check-accents.mjs), and is the reference for packages/ui.

   Rules (docs/DESIGN.md §7.3):
   1. The business's own colour stays as the button fill whenever text on it can pass:
      light colours (yellow, mint, pink, sky) keep their fill with ink text. The fill only
      moves if it is almost invisible on the page (under 1.25:1) or no text passes on it.
   2. Text on the fill reaches 4.5:1: white or ink, whichever passes with more room.
   3. A fill under 3:1 against the page gets an edge (accent-line) that reaches 3:1, so
      the button's shape stays visible. Accent used as text (links, selected labels)
      reaches 4.5:1 on the surface and on the subtle tint: the hue is kept and only
      lightness moves.
   4. A fill move larger than REFUSE_DELTA in light mode is refused, with the adjusted
      colour offered as a suggestion.
   5. Status colours (success, warning, danger, info) are never derived from it. */
(function (root) {
  var SURFACE = { light: '#FFFFFF', dark: '#171716' };
  var INK = '#161614',
    WHITE = '#FFFFFF';
  var REFUSE_DELTA = 0.22;

  function hexToRgb(h) {
    h = h.replace('#', '');
    if (h.length === 3) h = h.replace(/./g, '$&$&');
    return [0, 2, 4].map(function (i) {
      return parseInt(h.substr(i, 2), 16) / 255;
    });
  }
  function rgbToHex(c) {
    return (
      '#' +
      c
        .map(function (v) {
          var x = Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16);
          return x.length < 2 ? '0' + x : x;
        })
        .join('')
        .toUpperCase()
    );
  }
  function lin(v) {
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }
  function delin(v) {
    return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  }

  function toOklch(hex) {
    var c = hexToRgb(hex).map(lin);
    var l = Math.cbrt(0.4122214708 * c[0] + 0.5363325363 * c[1] + 0.0514459929 * c[2]);
    var m = Math.cbrt(0.2119034982 * c[0] + 0.6806995451 * c[1] + 0.1073969566 * c[2]);
    var s = Math.cbrt(0.0883024619 * c[0] + 0.2817188376 * c[1] + 0.6299787005 * c[2]);
    var L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
    var a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    var b = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    return { L: L, C: Math.sqrt(a * a + b * b), h: Math.atan2(b, a) };
  }
  function fromOklch(o) {
    var C = o.C;
    for (var i = 0; i < 80; i++) {
      // reduce chroma until inside sRGB
      var a = C * Math.cos(o.h),
        b = C * Math.sin(o.h);
      var l = Math.pow(o.L + 0.3963377774 * a + 0.2158037573 * b, 3);
      var m = Math.pow(o.L - 0.1055613458 * a - 0.0638541728 * b, 3);
      var s = Math.pow(o.L - 0.0894841775 * a - 1.291485548 * b, 3);
      var rgb = [
        4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
      ];
      if (
        rgb.every(function (v) {
          return v >= -0.0005 && v <= 1.0005;
        })
      )
        return rgbToHex(rgb.map(delin));
      C = Math.max(0, C - 0.004);
    }
    return rgbToHex(rgb.map(delin));
  }
  function luminance(hex) {
    var c = hexToRgb(hex).map(lin);
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function contrast(a, b) {
    var x = luminance(a),
      y = luminance(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  }
  function withL(o, L) {
    return fromOklch({ L: Math.min(0.99, Math.max(0.02, L)), C: o.C, h: o.h });
  }
  // Move lightness in `dir` (-1 darker, +1 lighter) until ok(hex) holds.
  function seek(o, dir, ok) {
    var L = o.L,
      hex = fromOklch(o);
    for (var i = 0; i < 100 && !ok(hex); i++) {
      L += dir * 0.01;
      hex = withL(o, L);
    }
    return { hex: hex, L: L };
  }

  function forMode(input, mode) {
    var surface = SURFACE[mode],
      dir = mode === 'light' ? -1 : 1,
      o = toOklch(input);
    // 1. keep the business's fill unless it is near-invisible on the page
    var fill = seek(o, dir, function (h) {
      return contrast(h, surface) >= 1.25;
    });
    // 2. readable text on the fill
    function bestText(h) {
      var w = contrast(WHITE, h),
        k = contrast(INK, h);
      return w >= k ? [WHITE, w] : [INK, k];
    }
    var f = seek(toOklch(fill.hex), dir, function (h) {
      return bestText(h)[1] >= 4.5;
    });
    var accent = f.hex,
      txt = bestText(accent)[0],
      fo = toOklch(accent);
    // hover and pressed always deepen (darker in light mode, lighter in dark), by as much of the step
    // as the text on them allows
    function step(n) {
      for (var d = 0.04 * n; d > 0.004; d -= 0.01) {
        var h = withL(fo, fo.L + dir * d);
        if (contrast(txt, h) >= 4.5) return h;
      }
      return accent;
    }
    var hover = step(1),
      pressed = step(2);
    // 3. subtle tint and accent-as-text
    var subtle =
      mode === 'light'
        ? fromOklch({ L: 0.965, C: Math.min(o.C, 0.035), h: o.h })
        : fromOklch({ L: 0.27, C: Math.min(o.C, 0.06), h: o.h });
    var text = seek(o, dir, function (h) {
      return contrast(h, surface) >= 4.5 && contrast(h, subtle) >= 4.5;
    }).hex;
    var line =
      contrast(accent, surface) >= 3
        ? accent
        : seek(o, dir, function (h) {
            return contrast(h, surface) >= 3;
          }).hex;
    return {
      accent: accent,
      'accent-hover': hover,
      'accent-pressed': pressed,
      'accent-contrast': txt,
      'accent-subtle': subtle,
      'accent-text': text,
      'accent-line': line,
      // Filled buttons carry a label, so they need an edge only when the fill nearly vanishes into
      // the page (under 1.5:1); then the edge is the 3:1 line. Otherwise the edge is the fill.
      'accent-edge': contrast(accent, surface) >= 1.5 ? accent : line,
      delta: Math.abs(fo.L - o.L),
    };
  }

  function scale(input) {
    var light = forMode(input, 'light'),
      dark = forMode(input, 'dark');
    var adjusted = light.accent !== input.toUpperCase();
    return {
      input: input.toUpperCase(),
      light: light,
      dark: dark,
      adjusted: adjusted,
      refused: light.delta > REFUSE_DELTA,
      suggestion: light.accent,
    };
  }

  // Apply to an element as CSS custom properties for the current theme.
  function apply(el, s, mode) {
    var t = s[mode === 'dark' ? 'dark' : 'light'];
    Object.keys(t).forEach(function (k) {
      if (k !== 'delta') el.style.setProperty('--' + k, t[k]);
    });
  }

  // Curated presets: tested to pass in both modes without adjustment beyond rule 1–3.
  var PRESETS = [
    { name: 'Chile', hex: '#A8321E' },
    { name: 'Saffron', hex: '#C48709' },
    { name: 'Forest', hex: '#2E5B3F' },
    { name: 'Ocean', hex: '#1D5FA8' },
    { name: 'Plum', hex: '#6E2B62' },
    { name: 'Rose', hex: '#B8325E' },
    { name: 'Cocoa', hex: '#5A3A22' },
    { name: 'Ink', hex: '#2B2B28' },
  ];
  var FONTS = [
    { id: 'system', name: 'Clean', display: 'var(--font-sans)' },
    { id: 'serif', name: 'Classic', display: '"Classic Serif", Georgia, "Noto Serif", serif' },
    {
      id: 'rounded',
      name: 'Friendly',
      display: 'ui-rounded, "SF Pro Rounded", "Arial Rounded MT Bold", "Nunito", var(--font-sans)',
    },
  ];

  var api = {
    scale: scale,
    apply: apply,
    contrast: contrast,
    toOklch: toOklch,
    fromOklch: fromOklch,
    PRESETS: PRESETS,
    FONTS: FONTS,
    SURFACE: SURFACE,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Accent = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
