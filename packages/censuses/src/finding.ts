/** One census violation: the file, the line and the rule broken (QUALITY §4). */
export interface Finding {
  /** Repo-relative POSIX path. */
  file: string;
  /** 1-based line number. */
  line: number;
  /** The rule id, e.g. `i18n/missing-key`. */
  rule: string;
  message: string;
}

/** `file:line rule: message`, the form a census failure prints. */
export function formatFinding(finding: Finding): string {
  return `${finding.file}:${String(finding.line)} ${finding.rule}: ${finding.message}`;
}

/** Sorts findings by file, line and rule, so a census reports in a stable order. */
export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort(
    (a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.rule.localeCompare(b.rule),
  );
}
