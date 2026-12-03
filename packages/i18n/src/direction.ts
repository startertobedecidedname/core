// Unicode scripts written right to left (characters of bidi class R or AL, Unicode Standard
// Annex #9), modern and historic. The direction follows the script, so `pa-Arab` is RTL while
// `pa` is not.
const RTL_SCRIPTS = new Set([
  // In use for modern languages.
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
  // Historic.
  'Armi', // Imperial Aramaic
  'Avst', // Avestan
  'Chrs', // Chorasmian
  'Cprt', // Cypriot syllabary
  'Elym', // Elymaic
  'Hatr', // Hatran
  'Hung', // Old Hungarian
  'Khar', // Kharoshthi
  'Lydi', // Lydian
  'Mani', // Manichaean
  'Narb', // Old North Arabian
  'Nbat', // Nabataean
  'Orkh', // Old Turkic
  'Ougr', // Old Uyghur
  'Palm', // Palmyrene
  'Phli', // Inscriptional Pahlavi
  'Phlp', // Psalter Pahlavi
  'Phnx', // Phoenician
  'Prti', // Inscriptional Parthian
  'Sarb', // Old South Arabian
  'Sogd', // Sogdian
  'Sogo', // Old Sogdian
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
