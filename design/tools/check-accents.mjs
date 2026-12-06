#!/usr/bin/env node
// Verifies the business accent generator (prototype/assets/accent.js) in both themes:
// every preset, the prototype businesses, and 400 random colours. Exit 1 on any miss.
// Usage: node design/tools/check-accents.mjs
import { readFileSync } from 'node:fs';
// accent.js is a plain browser script; evaluate it with a stand-in global.
const root = {};
new Function(
  'globalThis',
  readFileSync(new URL('../prototype/assets/accent.js', import.meta.url), 'utf8'),
)(root);
const A = root.Accent;

const rules = [
  ['accent-contrast on accent', (t) => A.contrast(t['accent-contrast'], t.accent), 4.5],
  [
    'accent-contrast on accent-hover',
    (t) => A.contrast(t['accent-contrast'], t['accent-hover']),
    4.5,
  ],
  [
    'accent-contrast on accent-pressed',
    (t) => A.contrast(t['accent-contrast'], t['accent-pressed']),
    4.5,
  ],
  ['accent on surface (fill visible)', (t, m) => A.contrast(t.accent, A.SURFACE[m]), 1.25],
  [
    'button edge on surface (shape visible)',
    (t, m) => A.contrast(t['accent-line'], A.SURFACE[m]),
    3,
  ],
  ['accent-line on surface', (t, m) => A.contrast(t['accent-line'], A.SURFACE[m]), 3],
  [
    'button edge: the fill at 1.5:1, or the 3:1 line',
    (t, m) =>
      t['accent-edge'] === t.accent
        ? A.contrast(t.accent, A.SURFACE[m]) / 1.5
        : A.contrast(t['accent-edge'], A.SURFACE[m]) / 3,
    1,
  ],
  ['accent-text on surface', (t, m) => A.contrast(t['accent-text'], A.SURFACE[m]), 4.5],
  ['accent-text on accent-subtle', (t) => A.contrast(t['accent-text'], t['accent-subtle']), 4.5],
];
const named = [
  ...A.PRESETS,
  { name: 'taqueria', hex: '#A8321E' },
  { name: 'cafe', hex: '#2E5B3F' },
  { name: 'bakery', hex: '#3B2F25' },
  { name: 'salon', hex: '#6E2B62' },
  { name: 'pale yellow (adjusted)', hex: '#F5E663' },
  { name: 'white (refused)', hex: '#FFFFFF' },
  { name: 'black', hex: '#000000' },
];
let seed = 7;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const randoms = Array.from({ length: 400 }, (_, i) => ({
  name: 'random' + i,
  hex:
    '#' +
    Math.floor(rnd() * 0xffffff)
      .toString(16)
      .padStart(6, '0'),
}));

let fail = 0;
for (const { name, hex } of [...named, ...randoms]) {
  const s = A.scale(hex);
  for (const mode of ['light', 'dark'])
    for (const [label, f, min] of rules) {
      const r = f(s[mode], mode);
      if (r < min) {
        fail++;
        console.log(`FAIL ${name} ${hex} ${mode}: ${label} ${r.toFixed(2)} < ${min}`);
      }
    }
  if (!name.startsWith('random')) {
    const fmt = (t) =>
      `${t.accent} text ${t['accent-contrast']} ${A.contrast(t['accent-contrast'], t.accent).toFixed(2)}:1`;
    console.log(
      `${s.refused ? 'REFUSE' : s.adjusted ? 'ADJUST' : 'OK    '} ${name.padEnd(24)} ${hex}  light ${fmt(s.light)}  dark ${fmt(s.dark)}`,
    );
  }
}
const presetAdjusted = A.PRESETS.filter((p) => A.scale(p.hex).refused);
if (presetAdjusted.length) {
  fail++;
  console.log('FAIL presets refused:', presetAdjusted.map((p) => p.name).join(', '));
}
console.log(
  fail
    ? `\n${fail} failures`
    : `\nall rules pass for ${named.length + randoms.length} colours in light and dark`,
);
process.exit(fail ? 1 : 0);
