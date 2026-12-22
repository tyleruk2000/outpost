/**
 * For `playwright merge-reports` only: the nightly run joins records made on Linux and on a
 * Mac, whose checkouts sit in different folders (/home/runner/… and /Users/runner/…), and
 * Playwright will not join them without being told where the tests are on this machine.
 * Not a config to run tests with: that is playwright.config.ts.
 */
export default { testDir: "tests" };
