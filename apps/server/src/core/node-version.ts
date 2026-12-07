/**
 * Outpost needs Node 26 or later (package.json's `engines`). Run on an older Node it started
 * without a word and then went wrong in ways that do not say why, so it refuses at once and
 * says which Node it found. Imported first of all by the server's entry point (index.ts), so
 * that it runs before anything else is loaded or opened, the data folder included.
 */

export const NEEDED_MAJOR = 26;

/** The words said when `version` (as `process.version` gives it) is too old, or null when it will do. */
export function tooOldFor(version: string): string | null {
  const major = Number(/^v?(\d+)\./.exec(version)?.[1]);
  if (Number.isFinite(major) && major >= NEEDED_MAJOR) return null;
  return `Outpost needs Node ${NEEDED_MAJOR} or later; this is Node ${version.replace(/^v/, "")}. Install Node ${NEEDED_MAJOR} (nodejs.org) and start Outpost again. Nothing was opened or changed.`;
}

const refused = tooOldFor(process.version);
if (refused) {
  console.error(`\n  ${refused}\n`);
  process.exit(1);
}
