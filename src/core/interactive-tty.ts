/**
 * Interactive terminal gate shared across CLI commands (`verify`, `finish`, `init`).
 * Requires BOTH `stdin.isTTY` AND `stdout.isTTY` (and neither `--json` nor `--yes`)
 * so piped/redirected stdout never hangs waiting for an invisible `[y/N]` prompt.
 */
export function canPromptInteractive(
  options: { json?: boolean; yes?: boolean } = {}
): boolean {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY && !options.json && !options.yes);
}
