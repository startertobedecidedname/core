// Unicode scripts written right to left (Unicode Standard Annex #9 strong R/AL scripts in use for
// modern languages). The direction follows the script, so `pa-Arab` is RTL while `pa` is not.
const RTL_SCRIPTS = new Set([
  'Adlm', // Adlam (Fulani)
  'Arab', // Arabic, Persian, Urdu, Pashto, Sindhi, Kurdish (Sorani)
  'Hebr', // Hebrew, Yiddish
  'Mand', // Mandaic
  'Mend', // Mende Kikakui
  'Nkoo', // N'Ko
  'Rohg', // Hanifi Rohingya
  'Samr', // Samaritan
  'Syrc', // Syriac
  'Thaa', // Thaana (Dhivehi)
  'Yezi', // Yezidi
]);

/** True when the locale's script is written right to left. Throws RangeError on an invalid tag. */
export function isRtl(locale: string): boolean {
  const script = new Intl.Locale(locale).maximize().script;
  return script !== undefined && RTL_SCRIPTS.has(script);
}

/** The value for the HTML `dir` attribute. */
export function textDirection(locale: string): 'ltr' | 'rtl' {
  return isRtl(locale) ? 'rtl' : 'ltr';
}
