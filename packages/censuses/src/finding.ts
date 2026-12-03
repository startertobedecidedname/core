/** One census violation: where it is and which rule it breaks (QUALITY §4). */
export interface Finding {
  /** Repo-relative POSIX path. */
  file: string;
  /** 1-based line number. */
  line: number;
  rule: string;
  message: string;
}

/** A source file handed to a census: its repo-relative path and its text. */
export interface SourceFile {
  path: string;
  text: string;
}

/** Renders findings as `file:line rule message` lines, for a failing assertion's message. */
export function describeFindings(findings: readonly Finding[]): string {
  return findings.map((f) => `${f.file}:${String(f.line)} ${f.rule} ${f.message}`).join('\n');
}
