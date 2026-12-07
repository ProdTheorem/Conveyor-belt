import { configDefaults, defineConfig } from 'vitest/config';

// D1 testing policy (SPEC_DRILL.md): the old tests live in tests/legacy and are not run; `npm test` runs the core suite.
export default defineConfig({
  test: { exclude: [...configDefaults.exclude, 'tests/legacy/**'] },
});
