// ARCHITECTURE §6 and QUALITY §2: user-facing text goes through the i18n translator, so a literal
// in JSX fails lint. Text with no letters (punctuation, separators, digits) is allowed.
//
// Attributes fall into three tiers:
// - known UI attributes (alt, title, label, placeholder, the aria-* text attributes, React Native
//   accessibility text, and common component text props): any literal with a letter is reported;
// - known non-UI attributes (any className or classNames map, fonts, id, key, href, src, type,
//   name, role, style, rel, target, data-*, the other aria-* attributes, ...): never reported,
//   and neither is anything inside their object values;
// - any other attribute (a custom component prop, value, content, ...): reported when the literal
//   reads like prose, that is it has two words or starts with a capital letter. So
//   `variant="primary"` and `value="fr"` pass, while `tagline="Fresh every day"` and
//   `value="Send"` are reported.
// The deny-list form (report everything except known non-UI names) was rejected: component props
// such as `variant`, `size`, `icon` and `as` take enum-like strings, and a rule that fires on
// those would be switched off.

/** @typedef {import('eslint').Rule.RuleModule} RuleModule */

/** Attributes whose value is read or shown to the user. */
const UI_ATTRIBUTES = new Set([
  'alt',
  'aria-braillelabel',
  'aria-brailleroledescription',
  'aria-description',
  'aria-label',
  'aria-placeholder',
  'aria-roledescription',
  'aria-valuetext',
  'label',
  'placeholder',
  'title',
  // React Native.
  'accessibilityHint',
  'accessibilityLabel',
  'accessibilityValue',
  // Common component text props.
  'caption',
  'children',
  'description',
  'emptyMessage',
  'emptyText',
  'errorMessage',
  'errorText',
  'heading',
  'headline',
  'helperText',
  'hint',
  'message',
  'subtitle',
  'summary',
  'text',
  'tooltip',
]);

/** Attributes that never hold user-facing text. */
const NON_UI_ATTRIBUTES = new Set([
  'accept',
  'acceptCharset',
  'action',
  'allow',
  'as',
  'autoCapitalize',
  'autoComplete',
  'charSet',
  'class',
  'className',
  'color',
  'controlsList',
  'crossOrigin',
  'd',
  'decoding',
  'dir',
  'encType',
  'enterKeyHint',
  'fill',
  'fontFamily',
  'for',
  'form',
  'height',
  'href',
  'hrefLang',
  'htmlFor',
  'httpEquiv',
  'icon',
  'iconName',
  'id',
  'inputMode',
  'itemProp',
  'itemType',
  'key',
  'lang',
  'loading',
  'media',
  'method',
  'name',
  'nativeID',
  'pattern',
  'preserveAspectRatio',
  'property',
  'referrerPolicy',
  'rel',
  'role',
  'sandbox',
  'sizes',
  'src',
  'srcSet',
  'stroke',
  'style',
  'target',
  'testID',
  'timeZone',
  'transition',
  'tw',
  'type',
  'viewBox',
  'width',
  'xmlns',
]);

/**
 * Elements whose children are code or data, not text: CSS and scripts (including JSON-LD), and
 * the framework script component (`<Script>`).
 */
const CODE_ELEMENTS = new Set(['script', 'style', 'Script']);

/** Image placeholder modes (`placeholder="blur"` on an image component), not placeholder text. */
const PLACEHOLDER_MODES = new Set(['blur', 'empty']);

const LETTER = /\p{L}/u;
// Prose: two words, or a capitalised word.
const PROSE = /\p{L}\s+\p{L}|^\s*\p{Lu}\p{Ll}/u;
// Text next to a substitution that is only a CSS unit (`${w}px`, `${n}%`), not words.
const UNIT_ONLY = /^[^\p{L}]*(?:px|r?em|v[hw]|vmin|vmax|[dsl]vh|ch|ex|fr|deg|m?s|pt)?[^\p{L}]*$/u;

/** @param {string} name */
function attributeTier(name) {
  if (UI_ATTRIBUTES.has(name)) return 'ui';
  const lower = name.toLowerCase();
  if (
    NON_UI_ATTRIBUTES.has(name) ||
    // Class names and class maps (`classNames={{ months: "flex …" }}`), at any depth.
    lower.endsWith('classname') ||
    lower.endsWith('classnames') ||
    name === 'fonts' ||
    name.startsWith('data-') ||
    name.startsWith('aria-')
  ) {
    return 'none';
  }
  return 'prose';
}

/** @param {any} node @returns {string | undefined} the text a string-producing node holds */
function literalText(node) {
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral') {
    const parts = node.quasis.map((/** @type {any} */ q) => q.value.cooked ?? '');
    if (
      node.expressions.length > 0 &&
      parts.every((/** @type {string} */ p) => UNIT_ONLY.test(p))
    ) {
      return '';
    }
    return parts.join(' ');
  }
  return undefined;
}

/**
 * The string-producing parts of an expression that would be rendered: string and template
 * literals, concatenations, both branches of `?:`, the rendered operands of `||`, `??` and `&&`
 * (only the right of `&&`), array elements, the values returned by a callback passed to a call
 * (`items.map(() => "Item")`), and type-only wrappers (`as`, `satisfies`, `!`).
 *
 * @param {any} node
 * @returns {any[]}
 */
function renderedStrings(node) {
  if (!node) return [];
  switch (node.type) {
    case 'Literal':
    case 'TemplateLiteral': {
      const text = literalText(node);
      return text !== undefined && LETTER.test(text) ? [node] : [];
    }
    case 'BinaryExpression':
      return node.operator === '+'
        ? [...renderedStrings(node.left), ...renderedStrings(node.right)]
        : [];
    case 'ConditionalExpression':
      return [...renderedStrings(node.consequent), ...renderedStrings(node.alternate)];
    case 'LogicalExpression':
      return node.operator === '&&'
        ? renderedStrings(node.right)
        : [...renderedStrings(node.left), ...renderedStrings(node.right)];
    case 'ArrayExpression':
      return node.elements.flatMap((/** @type {any} */ e) => renderedStrings(e));
    case 'TSAsExpression':
    case 'TSSatisfiesExpression':
    case 'TSNonNullExpression':
    case 'TSTypeAssertion':
      return renderedStrings(node.expression);
    case 'CallExpression':
      // A literal argument is data for the callee (`t('key')`); a callback's return is rendered,
      // and so is the receiver of a method call (`"Hello".toUpperCase()`, `["A", "B"].join()`).
      return [
        ...(node.callee.type === 'MemberExpression' ? renderedStrings(node.callee.object) : []),
        ...node.arguments.flatMap((/** @type {any} */ arg) => returnedStrings(arg)),
      ];
    default:
      return [];
  }
}

const FUNCTIONS = new Set(['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration']);

/**
 * The return statements of a function body, at any depth (inside `if`, loops, `switch`, `try`),
 * but not those of nested functions.
 *
 * @param {any} node
 * @param {any[]} out
 */
function collectReturns(node, out) {
  if (node === null || typeof node !== 'object' || typeof node.type !== 'string') return;
  if (FUNCTIONS.has(node.type)) return;
  if (node.type === 'ReturnStatement') out.push(node);
  for (const [key, value] of Object.entries(node)) {
    if (key === 'parent') continue;
    if (Array.isArray(value)) for (const child of value) collectReturns(child, out);
    else collectReturns(value, out);
  }
}

/** @param {any} fn @returns {any[]} */
function returnedStrings(fn) {
  if (!FUNCTIONS.has(fn.type)) return [];
  if (fn.body.type !== 'BlockStatement') return renderedStrings(fn.body);
  /** @type {any[]} */
  const returns = [];
  for (const statement of fn.body.body) collectReturns(statement, returns);
  return returns.flatMap((s) => renderedStrings(s.argument));
}

/** @param {any} element a JSXElement @returns {string | undefined} */
function elementName(element) {
  const name = element?.openingElement?.name;
  return name?.type === 'JSXIdentifier' ? name.name : undefined;
}

/** @param {any} key a property key @returns {string} */
function propertyName(key) {
  if (key.type === 'Identifier') return key.name;
  return typeof key.value === 'string' ? key.value : '';
}

/** @type {RuleModule} */
export const noLiteralUiStrings = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow literal user-facing strings in JSX; use the i18n translator.',
    },
    schema: [],
    messages: {
      literal:
        'Literal UI string {{text}}: user-facing text goes through the i18n translator ' +
        '(ARCHITECTURE §6).',
    },
  },
  create(context) {
    /** @param {any} node */
    const report = (node) => {
      context.report({
        node,
        messageId: 'literal',
        data: { text: JSON.stringify(context.sourceCode.getText(node).trim().slice(0, 40)) },
      });
    };
    /** @param {any} object an ObjectExpression: each property is checked like an attribute */
    const checkObject = (object) => {
      for (const prop of object.properties) {
        if (prop.type !== 'Property' || prop.computed) continue;
        const tier = attributeTier(propertyName(prop.key));
        if (tier !== 'none') checkValue(prop.value, tier);
      }
    };
    /** @param {any} expression @param {'ui' | 'prose'} tier */
    const checkValue = (expression, tier) => {
      // `options={{ title: "Home" }}`, `accessibilityValue={{ text: "Half full" }}`.
      if (expression?.type === 'ObjectExpression') {
        checkObject(expression);
        return;
      }
      for (const node of renderedStrings(expression)) {
        if (tier === 'ui' || PROSE.test(literalText(node) ?? '')) report(node);
      }
    };
    /** @param {any} node a JSXText or JSXExpressionContainer child */
    const insideCode = (node) => CODE_ELEMENTS.has(elementName(node.parent) ?? '');

    return /** @type {import('eslint').Rule.RuleListener} */ ({
      /** @param {any} node */
      JSXText(node) {
        if (LETTER.test(node.value) && !insideCode(node)) report(node);
      },
      /** @param {any} node */
      JSXExpressionContainer(node) {
        const parent = node.parent;
        if (
          (parent?.type === 'JSXElement' || parent?.type === 'JSXFragment') &&
          !insideCode(node)
        ) {
          checkValue(node.expression, 'ui');
        }
      },
      /** @param {any} node */
      JSXAttribute(node) {
        const name = node.name?.type === 'JSXIdentifier' ? node.name.name : undefined;
        if (typeof name !== 'string') return;
        const tier = attributeTier(name);
        if (tier === 'none') return;
        const value = node.value;
        if (name === 'placeholder' && PLACEHOLDER_MODES.has(value?.value)) return;
        if (value?.type === 'Literal') checkValue(value, tier);
        else if (value?.type === 'JSXExpressionContainer') checkValue(value.expression, tier);
      },
      /** @param {any} node `{...{ title: "Home" }}` spreads attributes too */
      JSXSpreadAttribute(node) {
        if (node.argument?.type === 'ObjectExpression') checkObject(node.argument);
      },
    });
  },
};

/** The local plugin, registered under the `platform` prefix by the shared preset. */
export const platformPlugin = {
  meta: { name: '@platform/eslint-rules' },
  rules: { 'no-literal-ui-strings': noLiteralUiStrings },
};
