/* Dashboard behaviour: command palette (Cmd/Ctrl K), keyboard shortcuts (?),
   table keyboard navigation (J/K, X, Enter, Esc), bulk selection, sorting,
   saved views, and the detail panel. Prototype only: no data layer. */
document.addEventListener('proto:ready', function () {
  var $ = function (s, r) {
    return (r || document).querySelector(s);
  };
  var $$ = function (s, r) {
    return [].slice.call((r || document).querySelectorAll(s));
  };
  var typing = function (e) {
    var t = e.target;
    return t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
  };

  // ---- Command palette -----------------------------------------------------
  var CMDS = [
    ['Go to', 'Home', 'home', 'dash-home.html', 'G H'],
    ['Go to', 'Orders', 'inbox', 'dash-orders.html', 'G O'],
    ['Go to', 'Menu', 'book', 'dash-menu.html', 'G M'],
    ['Go to', 'Kitchen display', 'monitor', 'kitchen.html', 'G K'],
    ['Go to', 'Billing', 'receipt', 'dash-billing.html', 'G B'],
    ['Actions', 'Pause new orders', 'pause', '#pause', 'P'],
    ['Actions', 'Mark an item sold out…', 'box', 'dash-menu.html', ''],
    ['Actions', 'Add a menu item', 'plus', 'dash-menu.html', 'N'],
    ['Actions', 'Quote +10 minutes (busy)', 'clock', '#busy', ''],
    ['Orders', '#1043 · Priya S. · CA$36.00 · new', 'inbox', 'dash-orders.html', ''],
    ['Orders', '#1042 · Marco D. · CA$7.26 · new', 'inbox', 'dash-orders.html', ''],
  ];
  document.body.insertAdjacentHTML(
    'beforeend',
    '<dialog class="palette" id="palette" aria-label="Command menu"><div class="palette__in"><svg class="icon"><use href="#i-search"/></svg><input placeholder="Type a command, page or order number" aria-label="Command" role="combobox" aria-expanded="true" aria-controls="pl" autocomplete="off"><span class="kbd">Esc</span></div><div class="palette__list" id="pl" role="listbox"></div><div class="palette__f"><span><span class="kbd">↑</span><span class="kbd">↓</span> move</span><span><span class="kbd">↵</span> open</span><span><span class="kbd">?</span> all shortcuts</span></div></dialog>' +
      '<dialog class="palette" id="keys" aria-labelledby="keys-t"><div class="panel__h"><h2 id="keys-t" style="font-size:var(--t-base)">Keyboard shortcuts</h2><span class="grow"></span><button class="b b--ghost b--icon" data-close aria-label="Close"><svg class="icon"><use href="#i-x"/></svg></button></div><dl class="keys">' +
      [
        ['Command menu', '⌘ K'],
        ['Search this page', '/'],
        ['Next / previous row', 'J K'],
        ['Select row', 'X'],
        ['Open row', '↵'],
        ['Close panel', 'Esc'],
        ['Accept order', 'A'],
        ['Mark ready', 'R'],
        ['Go to Home / Orders / Menu', 'G H · G O · G M'],
        ['Pause new orders', 'P'],
        ['This list', '?'],
      ]
        .map(function (k) {
          return (
            '<dt>' +
            k[0] +
            '</dt><dd>' +
            k[1]
              .split(' ')
              .map(function (x) {
                return x === '·'
                  ? '<span class="muted">·</span>'
                  : '<span class="kbd">' + x + '</span>';
              })
              .join('') +
            '</dd>'
          );
        })
        .join('') +
      '</dl></dialog>',
  );
  var pal = $('#palette'),
    input = $('input', pal),
    list = $('#pl'),
    sel = 0,
    shown = [];
  function render() {
    var q = input.value.trim().toLowerCase(),
      g = '';
    shown = CMDS.filter(function (c) {
      return !q || (c[0] + ' ' + c[1]).toLowerCase().indexOf(q) > -1;
    });
    sel = Math.min(sel, Math.max(0, shown.length - 1));
    list.innerHTML = shown.length
      ? shown
          .map(function (c, i) {
            var h =
              c[0] !== g ? '<div class="palette__g" role="presentation">' + c[0] + '</div>' : '';
            g = c[0];
            return (
              h +
              '<button class="palette__i" role="option" id="po' +
              i +
              '" aria-selected="' +
              (i === sel) +
              '" data-i="' +
              i +
              '"><svg class="icon"><use href="#i-' +
              c[2] +
              '"/></svg>' +
              c[1] +
              (c[4] ? '<span class="kbd">' + c[4] + '</span>' : '') +
              '</button>'
            );
          })
          .join('')
      : '<div class="empty2"><b>No matches</b><span>Try an order number, an item or a page.</span></div>';
    input.setAttribute('aria-activedescendant', shown.length ? 'po' + sel : '');
  }
  function run(c) {
    if (!c) return;
    pal.close();
    if (c[3][0] === '#') Proto.toast(c[1].replace('…', '') + ': done', 'Undo');
    else location.href = c[3];
  }
  function openPalette() {
    input.value = '';
    sel = 0;
    render();
    pal.showModal();
    input.focus();
  }
  input.addEventListener('input', function () {
    sel = 0;
    render();
  });
  input.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown') {
      sel = Math.min(shown.length - 1, sel + 1);
      render();
      e.preventDefault();
    }
    if (e.key === 'ArrowUp') {
      sel = Math.max(0, sel - 1);
      render();
      e.preventDefault();
    }
    if (e.key === 'Enter') {
      run(shown[sel]);
      e.preventDefault();
    }
  });
  list.addEventListener('click', function (e) {
    var b = e.target.closest('[data-i]');
    if (b) run(shown[+b.dataset.i]);
  });
  [pal, $('#keys')].forEach(function (d) {
    d.addEventListener('click', function (e) {
      if (e.target === d) d.close();
    });
  });
  $$('[data-palette]').forEach(function (b) {
    b.addEventListener('click', openPalette);
  });

  // ---- Table: rows, selection, keyboard ----------------------------------
  var table = $('.dt[data-rows]'),
    rows = table ? $$('tbody tr[data-id]', table) : [],
    cur = rows.findIndex
      ? rows.findIndex(function (r) {
          return r.classList.contains('is-open');
        })
      : -1;
  var panel = $('.panel'),
    scrim = $('.scrim');
  function focusRow(i) {
    if (!rows.length) return;
    cur = Math.max(0, Math.min(rows.length - 1, i));
    rows[cur].focus();
  }
  function openRow(i) {
    rows.forEach(function (r, k) {
      r.classList.toggle('is-open', k === i);
    });
    if (panel) {
      panel.hidden = false;
      if (scrim) scrim.hidden = matchMedia('(min-width: 1280px)').matches;
    }
    var r = rows[i];
    if (r && panel && r.dataset.title) {
      var h = $('.panel__h h2', panel);
      if (h) h.textContent = r.dataset.title;
    }
    var e2 = $('.editor');
    if (e2 && r) {
      e2.hidden = false;
      $('h2', e2).textContent = r.dataset.title;
    }
  }
  function closePanel() {
    if (panel && !matchMedia('(min-width: 1280px)').matches) {
      panel.hidden = true;
      if (scrim) scrim.hidden = true;
    }
    rows.forEach(function (r) {
      r.classList.remove('is-open');
    });
    if (rows[cur]) rows[cur].focus();
  }
  function updateBulk() {
    var n = rows.filter(function (r) {
      return $('.cb', r) && $('.cb', r).checked;
    }).length;
    rows.forEach(function (r) {
      var c = $('.cb', r);
      if (c) r.setAttribute('aria-selected', c.checked);
    });
    var all = $('.cb-all'),
      tot = rows.filter(function (r) {
        return $('.cb', r);
      }).length;
    if (all) {
      all.indeterminate = n > 0 && n < tot;
      all.checked = tot > 0 && n === tot;
    }
    var bulk = $('.bulk'),
      tb = $('.toolbar');
    if (bulk) {
      bulk.hidden = !n;
      $('b', bulk).textContent = n + ' selected';
    }
    if (tb && bulk) tb.hidden = !!n;
    var all = $('.cb-all');
    if (all) {
      all.checked = n === rows.length;
      all.indeterminate = n > 0 && n < rows.length;
    }
  }
  rows.forEach(function (r, i) {
    r.tabIndex = i === Math.max(cur, 0) ? 0 : -1;
    r.addEventListener('click', function (e) {
      if (e.target.closest('input,button,a,label')) return;
      cur = i;
      openRow(i);
    });
    r.addEventListener('focus', function () {
      rows.forEach(function (x) {
        x.tabIndex = -1;
      });
      r.tabIndex = 0;
      cur = i;
    });
  });
  $$('.cb', table || document).forEach(function (c) {
    c.addEventListener('change', function () {
      if (c.classList.contains('cb-all'))
        rows.forEach(function (r) {
          var x = $('.cb', r);
          if (x) x.checked = c.checked;
        });
      updateBulk();
    });
  });
  $$('[data-clear-sel]').forEach(function (b) {
    b.addEventListener('click', function () {
      rows.forEach(function (r) {
        var x = $('.cb', r);
        if (x) x.checked = false;
      });
      updateBulk();
    });
  });
  if (scrim) scrim.addEventListener('click', closePanel);
  $$('[data-close-panel]').forEach(function (b) {
    b.addEventListener('click', closePanel);
  });
  updateBulk();
  // Below 1280 px the detail panel is an overlay: start with the list only.
  if (panel && !matchMedia('(min-width: 1280px)').matches) {
    panel.hidden = true;
    rows.forEach(function (r) {
      r.classList.remove('is-open');
    });
  }

  // Sorting: toggles aria-sort; the prototype keeps the data order
  $$('.dt th button[data-sort]').forEach(function (b) {
    b.addEventListener('click', function () {
      var th = b.closest('th'),
        dir = th.getAttribute('aria-sort') === 'ascending' ? 'descending' : 'ascending';
      $$('.dt th[aria-sort]').forEach(function (x) {
        if (x !== th) {
          x.removeAttribute('aria-sort');
          var ic = $('use', x);
          if (ic) ic.setAttribute('href', '#i-chevron-down');
        }
      });
      th.setAttribute('aria-sort', dir);
      Proto.say('Sorted by ' + b.textContent.trim() + ', ' + dir);
    });
  });

  // Saved views
  $$('.views').forEach(function (v) {
    v.addEventListener('click', function (e) {
      var b = e.target.closest('button[aria-pressed]');
      if (!b) return;
      $$('button[aria-pressed]', v).forEach(function (x) {
        x.setAttribute('aria-pressed', x === b);
      });
    });
  });

  // Ready-time chips
  $$('.ready').forEach(function (g) {
    g.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      $$('button', g).forEach(function (x) {
        x.setAttribute('aria-pressed', x === b);
      });
      var a = $('[data-accept]');
      if (a) a.firstChild.textContent = 'Accept for ' + b.dataset.at + ' ';
    });
  });
  $$('[data-accept]').forEach(function (b) {
    b.addEventListener('click', function () {
      Proto.toast('Order accepted. The customer has been told.', 'Undo');
    });
  });

  // ---- Global keys ---------------------------------------------------------
  var g = false,
    gt;
  document.addEventListener('keydown', function (e) {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      pal.open ? pal.close() : openPalette();
      return;
    }
    if (typing(e) || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]'))
      return;
    var k = e.key;
    if (g) {
      g = false;
      var map = {
        h: 'dash-home.html',
        o: 'dash-orders.html',
        m: 'dash-menu.html',
        b: 'dash-billing.html',
        k: 'kitchen.html',
      };
      if (map[k]) location.href = map[k];
      return;
    }
    if (k === 'g') {
      g = true;
      clearTimeout(gt);
      gt = setTimeout(function () {
        g = false;
      }, 900);
      return;
    }
    if (k === '?') {
      $('#keys').showModal();
      return;
    }
    if (k === '/') {
      var s = $('.tsearch input');
      if (s) {
        e.preventDefault();
        s.focus();
      }
      return;
    }
    if (!rows.length) return;
    if (k === 'j' || k === 'ArrowDown') {
      e.preventDefault();
      focusRow(cur + 1);
    } else if (k === 'k' || k === 'ArrowUp') {
      e.preventDefault();
      focusRow(cur - 1);
    } else if (k === 'x' && rows[cur]) {
      var c = $('.cb', rows[cur]);
      if (c) {
        c.checked = !c.checked;
        updateBulk();
      }
    } else if (k === 'Enter' && rows[cur]) {
      openRow(cur);
    } else if (k === 'Escape') {
      closePanel();
    } else if (k === 'a') {
      var a = $('[data-accept]');
      if (a) a.click();
    } else if (k === 'r') {
      Proto.toast('Marked ready. The customer has been told.', 'Undo');
    }
  });

  // ---- Prototype states: ?state=loading | empty | error, ?sel=1 (bulk), ?edit=1 ------
  var qp = new URLSearchParams(location.search),
    st = qp.get('state');
  if (qp.get('palette')) {
    openPalette();
    input.value = 'ma';
    render();
  }
  if (qp.get('keys')) $('#keys').showModal();
  if (qp.get('sel')) {
    rows.slice(3, 5).forEach(function (r) {
      var c = $('.cb', r);
      if (c) c.checked = true;
    });
    updateBulk();
  }
  var ed = $('.editor');
  if (ed) {
    if (qp.get('edit')) ed.hidden = false;
    $$('[data-edit]').forEach(function (a) {
      a.addEventListener('click', function (e) {
        e.preventDefault();
        ed.hidden = false;
        $('input', ed).focus();
      });
    });
    $$('[data-close-editor]').forEach(function (b) {
      b.addEventListener('click', function () {
        ed.hidden = true;
      });
    });
  }
  if (st && table) {
    var tb = $('tbody', table),
      cols = $$('thead th', table).length;
    var ths = $$('thead th', table);
    // Skeletons keep the loaded table's geometry: measure the real columns as the loaded page lays
    // them out (with the detail panel, where the saved view has one), then pin those widths. While
    // loading, the panel keeps its place and shows placeholder lines; empty and error states drop it.
    var widths = ths.map(function (th) {
      return th.getBoundingClientRect().width;
    });
    ths.forEach(function (th, i) {
      if (!widths[i]) th.dataset.skhide = '1';
      else if (st === 'loading') th.style.width = widths[i] + 'px';
    });
    if (st === 'loading') table.style.tableLayout = 'fixed';
    if (panel && st === 'loading')
      panel.innerHTML =
        '<div class="skpanel">' +
        [70, 40, 90, 55, 80, 60, 85]
          .map(function (w) {
            return '<span class="sk" style="width:' + w + '%"></span>';
          })
          .join('') +
        '</div>';
    else {
      if (panel) {
        panel.hidden = true;
        if (scrim) scrim.hidden = true;
      }
      var split0 = $('.split');
      if (split0) split0.style.gridTemplateColumns = '1fr';
    }
    ths = ths.filter(function (th) {
      return !th.dataset.skhide;
    });
    $$('.js-count').forEach(function (n) {
      if (st === 'empty') n.textContent = 'No items yet';
      else
        n.parentNode.textContent =
          st === 'loading'
            ? 'Loading your menu\u2026'
            : 'Your menu could not load. Nothing on your storefront has changed.';
    });
    if (st === 'loading')
      tb.innerHTML = [0, 1, 2, 3, 4, 5, 6]
        .map(function () {
          return (
            '<tr class="skrow">' +
            ths
              .map(function (th, i) {
                return (
                  '<td class="' +
                  th.className +
                  '"><span class="sk" style="width:' +
                  Math.min(
                    i === 0 ? 16 : th.classList.contains('r') ? 56 : 40 + ((i * 37) % 90),
                    Math.max(12, (parseFloat(th.style.width) || 80) - 32),
                  ) +
                  'px"></span></td>'
                );
              })
              .join('') +
            '</tr>'
          );
        })
        .join('');
    var tpl = st === 'error' ? $('[data-error]') : st === 'empty' ? $('[data-empty]') : null;
    if (tpl) tb.innerHTML = '<tr><td colspan="' + cols + '">' + tpl.innerHTML + '</td></tr>';
    // Counts must agree with what the table shows: zero when empty, unknown while loading or failed.
    $$('.views .n').forEach(function (n) {
      n.textContent = st === 'empty' ? '0' : '\u2013';
    });
    // The navigation badge is global state from its own feed: it stays while a page loads.
    if (st !== 'loading')
      $$('.nav .count, .tabbar .cnt').forEach(function (n) {
        n.hidden = true;
      });
    $$('.tfoot').forEach(function (f) {
      f.hidden = true;
    });
    $$('.cb-all', table).forEach(function (c) {
      c.disabled = true;
    }); // nothing to select
    if (st === 'error')
      $$('.status').forEach(function (b) {
        b.classList.add('status--warn');
        b.setAttribute('aria-label', 'Reconnecting. The counter tablet is still taking orders.');
        var d = b.querySelector('.dot'),
          tn = d && d.nextSibling;
        if (tn && tn.nodeType === 3) tn.nodeValue = 'Reconnecting';
      });
    // Empty and error states drop the panel; loading keeps it, so the pinned widths still fit.
    if (st !== 'loading') {
      if (panel) {
        panel.hidden = true;
        if (scrim) scrim.hidden = true;
      }
      var split = $('.split');
      if (split) split.style.gridTemplateColumns = '1fr';
    }
  }
});

// Pinned Total column: show its edge shadow only while the table is scrolled sideways.
document.addEventListener('DOMContentLoaded', function () {
  document.querySelectorAll('.dtwrap').forEach(function (w) {
    function upd() {
      var max = w.scrollWidth - w.clientWidth;
      w.classList.toggle('is-scrolled', max > 1 && Math.abs(w.scrollLeft) < max - 1);
    }
    w.addEventListener('scroll', upd, { passive: true });
    window.addEventListener('resize', upd);
    upd();
  });
});
// Toolbars measure themselves: icon-only buttons when the labels would not fit (see .toolbar--tight).
document.addEventListener('proto:ready', function () {
  document.querySelectorAll('.toolbar').forEach(function (tb) {
    function fit() {
      tb.classList.remove('toolbar--tight');
      tb.classList.toggle('toolbar--tight', tb.scrollWidth > tb.clientWidth + 1);
    }
    if ('ResizeObserver' in window) new ResizeObserver(fit).observe(tb);
    fit();
  });
});
