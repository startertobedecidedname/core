// ARCHITECTURE §6 and QUALITY §2: user-facing text goes through the i18n translator, so a literal
// in JSX fails lint. Text with no letters (punctuation, separators, digits) is allowed.

/** @typedef {import('eslint').Rule.RuleModule} RuleModule */

/** JSX attributes whose value is read or shown to the user. */
const USER_FACING_ATTRIBUTES = new Set([
  'alt',
  'aria-description',
  'aria-label',
  'aria-placeholder',
  'aria-roledescription',
  'aria-valuetext',
  'label',
  'placeholder',
  'title',
]);

const LETTER = /\p{L}/u;

/**
 * The string-producing parts of an expression that would be rendered: string literals, the text
 * of template literals, and both branches of `?:`, `||`, `&&` and `??`.
 *
 * @param {any} node
 * @returns {any[]}
 */
function renderedStrings(node) {
  if (!node) return [];
  switch (node.type) {
    case 'Literal':
      return typeof node.value === 'string' && LETTER.test(node.value) ? [node] : [];
    case 'TemplateLiteral':
      return node.quasis.some((/** @type {any} */ q) => LETTER.test(q.value.cooked ?? ''))
        ? [node]
        : [];
    case 'ConditionalExpression':
      return [...renderedStrings(node.consequent), ...renderedStrings(node.alternate)];
    case 'LogicalExpression':
      return [...renderedStrings(node.left), ...renderedStrings(node.right)];
    default:
      return [];
  }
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
    /** @param {any} node @param {string} text */
    const report = (node, text) => {
      context.report({
        node,
        messageId: 'literal',
        data: { text: JSON.stringify(text.trim().slice(0, 40)) },
      });
    };
    /** @param {any} expression */
    const checkExpression = (expression) => {
      for (const node of renderedStrings(expression)) {
        report(node, context.sourceCode.getText(node));
      }
    };

    return /** @type {import('eslint').Rule.RuleListener} */ ({
      /** @param {any} node */
      JSXText(node) {
        if (LETTER.test(node.value)) report(node, node.value);
      },
      /** @param {any} node */
      JSXExpressionContainer(node) {
        const parent = node.parent;
        if (parent?.type === 'JSXElement' || parent?.type === 'JSXFragment') {
          checkExpression(node.expression);
        }
      },
      /** @param {any} node */
      JSXAttribute(node) {
        const name = node.name?.type === 'JSXIdentifier' ? node.name.name : undefined;
        if (typeof name !== 'string' || !USER_FACING_ATTRIBUTES.has(name)) return;
        const value = node.value;
        if (value?.type === 'Literal') checkExpression(value);
        else if (value?.type === 'JSXExpressionContainer') checkExpression(value.expression);
      },
    });
  },
};

/** The local plugin, registered under the `platform` prefix by the shared preset. */
export const platformPlugin = {
  meta: { name: '@platform/eslint-rules' },
  rules: { 'no-literal-ui-strings': noLiteralUiStrings },
};
