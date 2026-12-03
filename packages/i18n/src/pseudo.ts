import {
  TYPE,
  createLiteralElement,
  parse,
  type MessageFormatElement,
} from '@formatjs/icu-messageformat-parser';
import { printAST } from '@formatjs/icu-messageformat-parser/printer.js';
import type { MessageTree } from './messages.js';

// The printer's typings declare their own copy of the AST types (a separate TYPE enum); the
// runtime shapes are the parser's, so the printer is typed against the parser's AST here.
const print: (ast: MessageFormatElement[]) => string = printAST;

// Every ASCII letter maps to an accented look-alike, so untranslated text stands out: a pseudo
// string that still contains a plain ASCII letter came from somewhere other than the catalogue.
const ACCENTS: Record<string, string> = {
  a: 'á',
  b: 'ƀ',
  c: 'ç',
  d: 'ð',
  e: 'é',
  f: 'ƒ',
  g: 'ĝ',
  h: 'ĥ',
  i: 'í',
  j: 'ĵ',
  k: 'ķ',
  l: 'ļ',
  m: 'ɱ',
  n: 'ñ',
  o: 'ó',
  p: 'þ',
  q: 'ǫ',
  r: 'ŕ',
  s: 'š',
  t: 'ţ',
  u: 'ú',
  v: 'ṽ',
  w: 'ŵ',
  x: 'ẋ',
  y: 'ý',
  z: 'ž',
  A: 'Á',
  B: 'Ɓ',
  C: 'Ç',
  D: 'Ð',
  E: 'É',
  F: 'Ƒ',
  G: 'Ĝ',
  H: 'Ĥ',
  I: 'Í',
  J: 'Ĵ',
  K: 'Ķ',
  L: 'Ļ',
  M: 'Ṁ',
  N: 'Ñ',
  O: 'Ó',
  P: 'Þ',
  Q: 'Ǫ',
  R: 'Ŕ',
  S: 'Š',
  T: 'Ţ',
  U: 'Ú',
  V: 'Ṽ',
  W: 'Ŵ',
  X: 'Ẋ',
  Y: 'Ý',
  Z: 'Ž',
};

// Vowels are doubled to lengthen the text by roughly a third, the usual growth from English to
// languages such as German or Finnish.
const VOWELS = new Set(['a', 'e', 'i', 'o', 'u', 'A', 'E', 'I', 'O', 'U']);

function pseudoText(text: string): string {
  let out = '';
  for (const ch of text) {
    const accented = ACCENTS[ch] ?? ch;
    out += VOWELS.has(ch) ? accented + accented : accented;
  }
  return out;
}

// Only literal text changes. Arguments, plural and select keywords, `#`, number and date styles
// and tag names stay byte for byte, so the pseudo message takes the same values as the source.
function walk(elements: MessageFormatElement[]): MessageFormatElement[] {
  return elements.map((el) => {
    switch (el.type) {
      case TYPE.literal:
        return createLiteralElement(pseudoText(el.value));
      case TYPE.tag:
        return { ...el, children: walk(el.children) };
      case TYPE.plural:
      case TYPE.select:
        return {
          ...el,
          options: Object.fromEntries(
            Object.entries(el.options).map(([key, option]) => [
              key,
              { ...option, value: walk(option.value) },
            ]),
          ),
        };
      default:
        return el;
    }
  });
}

/** Pseudo-localises one ICU message. Throws if the message is not valid ICU. */
export function pseudoLocalise(message: string): string {
  const ast = [createLiteralElement('['), ...walk(parse(message)), createLiteralElement(']')];
  return print(ast);
}

/** Pseudo-localises every message in a (nested) message tree, keeping its shape and key order. */
export function pseudoLocaliseMessages(tree: MessageTree): MessageTree {
  return Object.fromEntries(
    Object.entries(tree).map(([key, value]) => [
      key,
      typeof value === 'string' ? pseudoLocalise(value) : pseudoLocaliseMessages(value),
    ]),
  );
}
