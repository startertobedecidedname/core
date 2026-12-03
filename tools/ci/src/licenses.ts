export interface LicenseReportEntry {
  name: string;
  versions: string[];
  license: string;
}

/** The shape printed by `pnpm licenses list --json`: licence string → packages. */
export type LicenseReport = Record<string, LicenseReportEntry[]>;

export interface LicenseException {
  /** Exact package name. */
  name: string;
  /** Exact licence string as reported. */
  license: string;
  reason: string;
}

export interface LicensePolicy {
  /** SPDX ids that are allowed anywhere in the dependency tree. */
  allowed: string[];
  /** Per-package exceptions, each with a reason. A stale exception fails the check. */
  exceptions: LicenseException[];
}

type Expr = { kind: 'id'; id: string } | { kind: 'and' | 'or'; left: Expr; right: Expr };

/** Parses an SPDX licence expression (ids, AND, OR, WITH, parentheses). Throws on bad input. */
export function parseSpdx(input: string): Expr {
  const tokens = input.match(/\(|\)|[^\s()]+/g) ?? [];
  let pos = 0;

  const peek = (): string | undefined => tokens[pos];
  const next = (): string => {
    const token = tokens[pos++];
    if (token === undefined) throw new Error(`unexpected end of licence expression "${input}"`);
    return token;
  };

  const primary = (): Expr => {
    const token = next();
    if (token === '(') {
      const inner = orExpr();
      if (next() !== ')') throw new Error(`missing ")" in licence expression "${input}"`);
      return inner;
    }
    if (token === ')' || /^(AND|OR|WITH)$/i.test(token)) {
      throw new Error(`unexpected "${token}" in licence expression "${input}"`);
    }
    let id = token;
    if (peek()?.toUpperCase() === 'WITH') {
      next();
      id = `${id} WITH ${next()}`;
    }
    return { kind: 'id', id };
  };
  const andExpr = (): Expr => {
    let left = primary();
    while (peek()?.toUpperCase() === 'AND') {
      next();
      left = { kind: 'and', left, right: primary() };
    }
    return left;
  };
  function orExpr(): Expr {
    let left = andExpr();
    while (peek()?.toUpperCase() === 'OR') {
      next();
      left = { kind: 'or', left, right: andExpr() };
    }
    return left;
  }

  const expr = orExpr();
  if (pos !== tokens.length) {
    throw new Error(`unexpected "${String(peek())}" in licence expression "${input}"`);
  }
  return expr;
}

function satisfies(expr: Expr, allowed: ReadonlySet<string>): boolean {
  switch (expr.kind) {
    case 'id':
      return allowed.has(expr.id);
    case 'and':
      return satisfies(expr.left, allowed) && satisfies(expr.right, allowed);
    case 'or':
      return satisfies(expr.left, allowed) || satisfies(expr.right, allowed);
  }
}

/** Returns one problem line per refused package or stale exception. Empty means pass. */
export function checkLicenses(report: LicenseReport, policy: LicensePolicy): string[] {
  const allowed = new Set(policy.allowed);
  const usedExceptions = new Set<LicenseException>();
  const problems: string[] = [];

  for (const [reportedLicense, entries] of Object.entries(report)) {
    for (const entry of entries) {
      const license = entry.license || reportedLicense;
      const label = `${entry.name}@${entry.versions.join(',')}`;

      const exception = policy.exceptions.find(
        (e) => e.name === entry.name && e.license === license,
      );
      if (exception) {
        usedExceptions.add(exception);
        continue;
      }

      let ok: boolean;
      try {
        ok = satisfies(parseSpdx(license), allowed);
      } catch (error) {
        problems.push(`${label}: cannot read licence "${license}" (${(error as Error).message})`);
        continue;
      }
      if (!ok) problems.push(`${label}: licence "${license}" is not on the allow-list`);
    }
  }

  for (const exception of policy.exceptions) {
    if (!usedExceptions.has(exception)) {
      problems.push(
        `stale exception: ${exception.name} (${exception.license}) matches no installed package; remove it`,
      );
    }
  }
  return problems;
}
