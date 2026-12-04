/* Real QR codes for the prototype (ISO/IEC 18004, model 2): byte mode, error correction level M,
   versions 1 to 5 (up to 84 bytes, enough for any storefront link). No dependencies.
   QR.svg('https://tres-comales.example') returns an <svg> string; dark modules use currentColor. */
(function (root) {
  'use strict';
  // [data codewords per block, blocks, EC codewords per block] for level M, versions 1..5
  var M = [null, [16, 1, 10], [28, 1, 16], [44, 1, 26], [32, 2, 18], [43, 2, 24]];

  function mul(x, y) {
    var z = 0;
    for (var i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11d);
      z ^= ((y >>> i) & 1) * x;
    }
    return z & 0xff;
  }
  function divisor(deg) {
    var r = [];
    for (var i = 0; i < deg - 1; i++) r.push(0);
    r.push(1);
    var root = 1;
    for (i = 0; i < deg; i++) {
      for (var j = 0; j < r.length; j++) {
        r[j] = mul(r[j], root);
        if (j + 1 < r.length) r[j] ^= r[j + 1];
      }
      root = mul(root, 2);
    }
    return r;
  }
  function remainder(data, div) {
    var r = div.map(function () {
      return 0;
    });
    data.forEach(function (b) {
      var f = b ^ r.shift();
      r.push(0);
      div.forEach(function (c, i) {
        r[i] ^= mul(c, f);
      });
    });
    return r;
  }
  function utf8(s) {
    return Array.from(unescape(encodeURIComponent(s)), function (c) {
      return c.charCodeAt(0);
    });
  }

  function encode(text) {
    var bytes = utf8(text),
      v = 1;
    while (v <= 5 && bytes.length > M[v][0] * M[v][1] - 2) v++;
    if (v > 5) throw new Error('QR: text too long for this prototype encoder');
    var spec = M[v],
      cap = spec[0] * spec[1],
      bits = [];
    function put(val, n) {
      for (var i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    }
    put(4, 4);
    put(bytes.length, 8);
    bytes.forEach(function (b) {
      put(b, 8);
    });
    put(0, Math.min(4, cap * 8 - bits.length));
    while (bits.length % 8) bits.push(0);
    var data = [];
    for (var i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
    for (var p = 0; data.length < cap; p ^= 1) data.push(p ? 0x11 : 0xec);
    // split into blocks, add error correction, interleave
    var div = divisor(spec[2]),
      blocks = [],
      ecs = [];
    for (i = 0; i < spec[1]; i++) {
      var blk = data.slice(i * spec[0], (i + 1) * spec[0]);
      blocks.push(blk);
      ecs.push(remainder(blk, div));
    }
    var out = [];
    for (i = 0; i < spec[0]; i++)
      blocks.forEach(function (b) {
        out.push(b[i]);
      });
    for (i = 0; i < spec[2]; i++)
      ecs.forEach(function (e) {
        out.push(e[i]);
      });
    return { v: v, cw: out };
  }

  function build(text) {
    var enc = encode(text),
      v = enc.v,
      n = 17 + 4 * v,
      i,
      j;
    var mod = [],
      fn = [];
    for (i = 0; i < n; i++) {
      mod.push(new Array(n).fill(false));
      fn.push(new Array(n).fill(false));
    }
    function set(x, y, d) {
      mod[y][x] = d;
      fn[y][x] = true;
    }
    for (i = 0; i < n; i++) {
      set(6, i, i % 2 === 0);
      set(i, 6, i % 2 === 0);
    }
    [
      [3, 3],
      [n - 4, 3],
      [3, n - 4],
    ].forEach(function (c) {
      for (var dy = -4; dy <= 4; dy++)
        for (var dx = -4; dx <= 4; dx++) {
          var x = c[0] + dx,
            y = c[1] + dy,
            d = Math.max(Math.abs(dx), Math.abs(dy));
          if (x >= 0 && x < n && y >= 0 && y < n) set(x, y, d !== 2 && d !== 4);
        }
    });
    if (v > 1) {
      var a = n - 7;
      for (var dy = -2; dy <= 2; dy++)
        for (var dx = -2; dx <= 2; dx++)
          set(a + dx, a + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
    // reserve format areas (drawn later) and the dark module
    function fmt(mask) {
      var data = (0 << 3) | mask,
        rem = data; // level M = 00
      for (var k = 0; k < 10; k++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      var b = ((data << 10) | rem) ^ 0x5412;
      var bit = function (k) {
        return ((b >>> k) & 1) === 1;
      };
      for (k = 0; k <= 5; k++) set(8, k, bit(k));
      set(8, 7, bit(6));
      set(8, 8, bit(7));
      set(7, 8, bit(8));
      for (k = 9; k < 15; k++) set(14 - k, 8, bit(k));
      for (k = 0; k < 8; k++) set(n - 1 - k, 8, bit(k));
      for (k = 8; k < 15; k++) set(8, n - 15 + k, bit(k));
      set(8, n - 8, true);
    }
    fmt(0);
    // place data in the zigzag
    var cw = enc.cw,
      idx = 0;
    for (var right = n - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < n; vert++)
        for (j = 0; j < 2; j++) {
          var x = right - j,
            up = ((right + 1) & 2) === 0,
            y = up ? n - 1 - vert : vert;
          if (!fn[y][x] && idx < cw.length * 8) {
            mod[y][x] = ((cw[idx >>> 3] >>> (7 - (idx & 7))) & 1) === 1;
            idx++;
          }
        }
    }
    var MASKS = [
      function (x, y) {
        return (x + y) % 2 === 0;
      },
      function (x, y) {
        return y % 2 === 0;
      },
      function (x) {
        return x % 3 === 0;
      },
      function (x, y) {
        return (x + y) % 3 === 0;
      },
      function (x, y) {
        return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
      },
      function (x, y) {
        return ((x * y) % 2) + ((x * y) % 3) === 0;
      },
      function (x, y) {
        return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
      },
      function (x, y) {
        return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
      },
    ];
    function apply(m) {
      for (var y = 0; y < n; y++)
        for (var x = 0; x < n; x++) if (!fn[y][x] && MASKS[m](x, y)) mod[y][x] = !mod[y][x];
    }
    function penalty() {
      var p = 0,
        dark = 0,
        x,
        y,
        k;
      function runs(get) {
        for (var a = 0; a < n; a++) {
          var run = 1;
          for (var b = 1; b <= n; b++) {
            if (b < n && get(a, b) === get(a, b - 1)) run++;
            else {
              if (run >= 5) p += 3 + run - 5;
              run = 1;
            }
          }
          for (b = 0; b + 11 <= n; b++) {
            var s = '';
            for (k = 0; k < 11; k++) s += get(a, b + k) ? 1 : 0;
            if (s === '10111010000' || s === '00001011101') p += 40;
          }
        }
      }
      runs(function (a, b) {
        return mod[a][b];
      });
      runs(function (a, b) {
        return mod[b][a];
      });
      for (y = 0; y < n - 1; y++)
        for (x = 0; x < n - 1; x++) {
          var c = mod[y][x];
          if (c === mod[y][x + 1] && c === mod[y + 1][x] && c === mod[y + 1][x + 1]) p += 3;
        }
      for (y = 0; y < n; y++) for (x = 0; x < n; x++) if (mod[y][x]) dark++;
      var t = n * n;
      p += (Math.ceil(Math.abs(dark * 20 - t * 10) / t) - 1) * 10;
      return p;
    }
    var best = 0,
      bestP = Infinity;
    for (var m = 0; m < 8; m++) {
      apply(m);
      fmt(m);
      var pp = penalty();
      if (pp < bestP) {
        bestP = pp;
        best = m;
      }
      apply(m);
    }
    apply(best);
    fmt(best);
    return mod;
  }

  // opts.markers: draw the three position markers as rounded rings with a rounded centre (the brand's
  // mark), centre colour opts.eye; the data modules stay square.
  function rr(x, y, w, r) {
    return (
      'M' +
      (x + r) +
      ' ' +
      y +
      'h' +
      (w - 2 * r) +
      'a' +
      r +
      ' ' +
      r +
      ' 0 0 1 ' +
      r +
      ' ' +
      r +
      'v' +
      (w - 2 * r) +
      'a' +
      r +
      ' ' +
      r +
      ' 0 0 1 -' +
      r +
      ' ' +
      r +
      'h-' +
      (w - 2 * r) +
      'a' +
      r +
      ' ' +
      r +
      ' 0 0 1 -' +
      r +
      ' -' +
      r +
      'v-' +
      (w - 2 * r) +
      'a' +
      r +
      ' ' +
      r +
      ' 0 0 1 ' +
      r +
      ' -' +
      r +
      'z'
    );
  }
  function svg(text, opts) {
    opts = opts || {};
    var mod = build(text),
      n = mod.length,
      q = opts.quiet == null ? 2 : opts.quiet,
      d = '',
      rings = '',
      eyes = '';
    function inMarker(x, y) {
      return (x < 7 && y < 7) || (x >= n - 7 && y < 7) || (x < 7 && y >= n - 7);
    }
    for (var y = 0; y < n; y++)
      for (var x = 0; x < n; x++)
        if (mod[y][x] && !(opts.markers && inMarker(x, y)))
          d += 'M' + (x + q) + ' ' + (y + q) + 'h1v1h-1z';
    if (opts.markers)
      [
        [0, 0],
        [n - 7, 0],
        [0, n - 7],
      ].forEach(function (c) {
        var x = c[0] + q,
          y = c[1] + q;
        rings += rr(x, y, 7, 1.9) + rr(x + 1, y + 1, 5, 0.9);
        eyes += rr(x + 2, y + 2, 3, 0.6);
      });
    var s = n + 2 * q;
    return (
      '<svg viewBox="0 0 ' +
      s +
      ' ' +
      s +
      '" aria-hidden="true" focusable="false"><path fill="currentColor" shape-rendering="crispEdges" d="' +
      d +
      '"/>' +
      (opts.markers
        ? '<path fill="currentColor" fill-rule="evenodd" d="' +
          rings +
          '"/><path fill="' +
          (opts.eye || 'currentColor') +
          '" d="' +
          eyes +
          '"/>'
        : '') +
      '</svg>'
    );
  }

  root.QR = { svg: svg, matrix: build };
})(typeof globalThis !== 'undefined' ? globalThis : this);
