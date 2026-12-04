import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ESLint, RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import { afterAll, describe, expect, it } from 'vitest';
import { createConfig } from '../eslint.js';
import { noLiteralUiStrings } from '../rules/no-literal-ui-strings.js';

// ARCHITECTURE §6: literal user-facing strings in JSX fail lint.
RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

tester.run('no-literal-ui-strings', noLiteralUiStrings, {
  valid: [
    'const a = <p>{t("title")}</p>;',
    'const a = <img alt={t("logo")} src="/logo.svg" />;',
    'const a = <input placeholder={t("search")} type="search" name="q" />;',
    'const a = <div className="grid gap-2" data-testid="basket" />;',
    'const a = <p>{count} · {total}</p>;',
    'const a = <p> — </p>;',
    'const a = <p>{"·"}</p>;',
    'const a = <p>{`${count}`}</p>;',
    'const a = <Trans id="checkout" />;',
    'const label = "not in JSX";',
    // Review A, item 4: false positives.
    'const a = <style>{".a { color: red }"}</style>;',
    'const a = <style>{`.grid { gap: ${gap}px }`}</style>;',
    'const a = <script type="application/ld+json">{"{\\"@type\\": \\"Store\\"}"}</script>;',
    'const a = <p>{`${w}px`}</p>;',
    'const a = <p>{`${n}%`}</p>;',
    'const a = <p>{"ready" && <Icon />}</p>;',
    'const a = <a href="/menu" target="_blank" rel="noopener noreferrer" />;',
    'const a = <meta name="viewport" content="width=device-width, initial-scale=1" />;',
    'const a = <Button variant="primary" size="lg" icon="cart" />;',
    'const a = <option value="fr" />;',
    'const a = <input type="hidden" name="token" value="abc123" />;',
    'const a = <View testID="Basket Row" />;',
    'const a = <p data-label="Some Label" />;',
    'const a = <p aria-labelledby="title hint" aria-live="polite" />;',
    'const a = <p className={open ? "grid gap-2" : "hidden"} />;',
    'const a = <div style={{ width: `${w}px` }} />;',
    // Re-check review, S3 item 3: false positives.
    'const a = <Image src={hero} alt={t("hero")} placeholder="blur" />;',
    'const a = <Image src={hero} alt={t("hero")} placeholder="empty" />;',
    'const a = <Script id="tag">{`window.queue = window.queue || []`}</Script>;',
    'const a = <Script id="tag">{"Init Analytics"}</Script>;',
    'const a = <iframe sandbox="allow-scripts allow-same-origin" />;',
    'const a = <svg preserveAspectRatio="xMidYMid meet" />;',
    'const a = <video controlsList="nodownload noplaybackrate" />;',
    'const a = <Card headerClassName="Grid gap-2" bodyClassName="p-4 text-sm" />;',
    'const a = <View tw="flex items-center gap-2" />;',
    'const a = <Clock timeZone="America/New_York" />;',
    'const a = <Label fontFamily="Inter Display" />;',
    'const a = <Icon iconName="ShoppingCart" />;',
    'const a = <Fade transition="Opacity 200ms ease" />;',
    'const a = <div style={{ fontFamily: "Inter Display" }} />;',
    // Second re-check: class maps and font settings, at any depth.
    'const a = <Calendar classNames={{ months: "flex flex-col gap-4", day: "Day cell" }} />;',
    'const a = <Toaster toastOptions={{ classNames: { toast: "group toast border" } }} />;',
    'const a = <Toaster toastOptions={{ contentClassName: "Grid gap-2" }} />;',
    'const a = <Tabs listClassNames={{ tab: "flex gap-2" }} />;',
    'const a = <Theme theme={{ fonts: { body: "Inter, sans-serif" } }} />;',
    'const a = <Theme theme={{ type: { fontFamily: "Inter Display" } }} />;',
  ],
  invalid: [
    { code: 'const a = <p>Hello</p>;', errors: [{ messageId: 'literal', line: 1 }] },
    { code: 'const a = <>\n  Go to checkout\n</>;', errors: [{ messageId: 'literal', line: 1 }] },
    { code: 'const a = <p>{"Hello"}</p>;', errors: [{ messageId: 'literal' }] },
    { code: 'const a = <p>{`Hello ${name}`}</p>;', errors: [{ messageId: 'literal' }] },
    { code: 'const a = <p>{open ? "Open" : t("closed")}</p>;', errors: [{ messageId: 'literal' }] },
    { code: 'const a = <p>{note || "None"}</p>;', errors: [{ messageId: 'literal' }] },
    { code: 'const a = <img alt="Logo" />;', errors: [{ messageId: 'literal' }] },
    { code: 'const a = <img alt={"Logo"} />;', errors: [{ messageId: 'literal' }] },
    { code: 'const a = <input placeholder="Search" />;', errors: [{ messageId: 'literal' }] },
    { code: 'const a = <a title="Home" />;', errors: [{ messageId: 'literal' }] },
    { code: 'const a = <button aria-label="Close" />;', errors: [{ messageId: 'literal' }] },
    { code: 'const a = <p aria-description="Hint" />;', errors: [{ messageId: 'literal' }] },
    { code: 'const a = <Field label="Name" />;', errors: [{ messageId: 'literal' }] },
    { code: 'const a = <p>مرحبا</p>;', errors: [{ messageId: 'literal' }] },
    // Review A, item 4: shapes the first version missed.
    { code: 'const a = <p>{"Hello " + name}</p>;', errors: [{ messageId: 'literal' }] },
    { code: 'const a = <p>{t("x") + " items"}</p>;', errors: [{ messageId: 'literal' }] },
    { code: 'const a = <p>{"Hello" as string}</p>;', errors: [{ messageId: 'literal' }] },
    { code: 'const a = <p>{"Hello" satisfies string}</p>;', errors: [{ messageId: 'literal' }] },
    { code: 'const a = <p>{"Hello"!}</p>;', errors: [{ messageId: 'literal' }] },
    { code: 'const a = <ul>{["One", "Two"]}</ul>;', errors: 2 },
    { code: 'const a = <ul>{items.map(() => "Item")}</ul>;', errors: 1 },
    { code: 'const a = <ul>{items.map((i) => { return "Item"; })}</ul>;', errors: 1 },
    { code: 'const a = <ul>{items.map(function () { return "Item"; })}</ul>;', errors: 1 },
    { code: 'const a = <input type="submit" value="Send order" />;', errors: 1 },
    { code: 'const a = <button value="Send" />;', errors: 1 },
    { code: 'const a = <meta name="description" content="Fresh bread daily" />;', errors: 1 },
    {
      code: 'const a = <Pressable accessibilityLabel="Close" accessibilityHint="Closes it" />;',
      errors: 2,
    },
    { code: 'const a = <Toast text="saved" />;', errors: 1 },
    { code: 'const a = <Alert message="saved" />;', errors: 1 },
    { code: 'const a = <Section heading="menu" description="today" />;', errors: 2 },
    { code: 'const a = <Card children="Hi" />;', errors: 1 },
    { code: 'const a = <Button {...{ title: "Home" }} />;', errors: 1 },
    { code: 'const a = <Button {...{ "aria-label": "Close", variant: "primary" }} />;', errors: 1 },
    { code: 'const a = <Banner tagline="Fresh every day" />;', errors: 1 },
    { code: 'const a = <Banner tagline="Welcome" />;', errors: 1 },
    { code: 'const a = <p>{open && "Open now"}</p>;', errors: 1 },
    { code: 'const a = <p>{note ?? "None"}</p>;', errors: 1 },
    // Re-check review, S3 item 3: cheap misses.
    { code: 'const a = <p>{"Hello".toUpperCase()}</p>;', errors: 1 },
    { code: 'const a = <p>{["One", "Two"].join(", ")}</p>;', errors: 2 },
    {
      code: 'const a = <ul>{items.map((i) => { if (i.on) { return "Item"; } return null; })}</ul>;',
      errors: 1,
    },
    { code: 'const a = <Pressable accessibilityValue={{ text: "Half full" }} />;', errors: 1 },
    { code: 'const a = <Stack.Screen options={{ title: "Home" }} />;', errors: 1 },
    { code: 'const a = <Image src={hero} placeholder="Blurred photo" />;', errors: 1 },
    { code: 'const a = <input placeholder="blur me" />;', errors: 1 },
    {
      code: 'const a = <Toaster toastOptions={{ classNames: { toast: "x" }, title: "Saved" }} />;',
      errors: 1,
    },
  ],
});

describe('the shared preset', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'pt-lint-'));
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('fails lint on a planted literal in a .tsx file, with file and line', async () => {
    writeFileSync(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { jsx: 'preserve', strict: true }, include: ['*.tsx'] }),
    );
    const file = path.join(dir, 'planted.tsx');
    writeFileSync(file, 'export function Page() {\n  return <h1>Welcome</h1>;\n}\n');

    const eslint = new ESLint({
      cwd: dir,
      overrideConfigFile: true,
      overrideConfig: createConfig({ kind: 'app', tsconfigRootDir: dir }),
    });
    const [result] = await eslint.lintFiles([file]);
    if (!result) throw new Error('ESLint returned no result');
    expect(result.messages.filter((m) => m.fatal === true)).toEqual([]);
    const literal = result.messages.filter((m) => m.ruleId === 'platform/no-literal-ui-strings');
    expect(literal).toHaveLength(1);
    expect(result.filePath).toBe(file);
    expect(literal[0]?.line).toBe(2);
    expect(result.errorCount).toBeGreaterThanOrEqual(1);
  });

  it('enables the rule for packages too', async () => {
    const config = await new ESLint({
      cwd: dir,
      overrideConfigFile: true,
      overrideConfig: createConfig({ kind: 'package', tsconfigRootDir: dir }),
    }).calculateConfigForFile(path.join(dir, 'planted.tsx'));
    expect(
      (config as { rules: Record<string, unknown> }).rules['platform/no-literal-ui-strings'],
    ).toEqual([2]);
  });
});
