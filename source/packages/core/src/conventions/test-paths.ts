const PREFLIGHT_TEST_FOLDER = /(?:^|\/)(?:test|tests|__tests__|spec|__fixtures__|fixtures)\//i;
const PREFLIGHT_TEST_NAME = /^(?:.*\.(?:test|spec)\..*|.*_tests?\..*|test_.*\.py)$/i;

/** Preflight uses complete path segments and filenames, never substrings such as contest. */
export function isTestFilePath(path: string): boolean {
  const normalized = path.replace(/\\/g, "/");
  return PREFLIGHT_TEST_FOLDER.test(normalized) || PREFLIGHT_TEST_NAME.test(normalized.split("/").at(-1)!);
}

// Import and survey policies keep their older, distinct exclusions during rollout.
export const SOURCE_TEST_PATH_RE = /(^|\/)(__tests__|__snapshots__)\/|\.(test|spec)\.[jt]sx?$|_test\.(go|py)$/i;
export const IMPORT_TEST_FOLDERS = new Set([
  "test", "tests", "__tests__", "spec", "specs", "testdata", "test-data", "test_data", "test-support", "mocks",
  "fixtures", "fixture", "__fixtures__", "__mocks__", "__snapshots__",
]);
export const IMPORT_TEST_FILE = /\.(test|spec)\..+|^test_.*\.py$|_test\.(py|go)$|_spec\.rb$|^conftest\.py$/i;
