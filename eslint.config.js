import js from '@eslint/js'
import { defineConfig, globalIgnores } from 'eslint/config'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default defineConfig([
  globalIgnores(['**/dist', '**/coverage', 'playwright-report', 'test-results', '.claude', '.local']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, tseslint.configs.recommendedTypeChecked],
    languageOptions: { parserOptions: { projectService: true } },
    rules: {
      // Express waits for async handlers since version 5, and so does Vitest.
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: false }],
      '@typescript-eslint/consistent-type-imports': 'error',
      // `const { secret, ...rest } = value` is the way to leave something out.
      '@typescript-eslint/no-unused-vars': ['error', { ignoreRestSiblings: true, argsIgnorePattern: '^_' }],
      // An interface can ask for a promise from a function that has nothing to wait for.
      '@typescript-eslint/require-await': 'off',
      eqeqeq: 'error',
      // Admins and customers write texts that others read. As HTML, such a text could run a script in their browser.
      'no-restricted-syntax': ['error', {
        selector: ":matches(JSXIdentifier, Identifier)[name='dangerouslySetInnerHTML'], Literal[value='dangerouslySetInnerHTML']",
        message: 'Make elements of the text instead of HTML, as PolicyText does.',
      }],
    },
  },
  {
    files: ['frontend/src/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat.recommended, reactRefresh.configs.vite],
    // The router loads a page by this name.
    rules: { 'react-refresh/only-export-components': ['error', { allowExportNames: ['Component'], allowConstantExport: true }] },
  },
  // Playwright reads from this pattern what a fixture needs, so it has to stand there even when that is nothing.
  { files: ['tests/e2e/**/*.ts'], rules: { 'no-empty-pattern': ['error', { allowObjectPatternsAsParameters: true }] } },
  { files: ['**/*.js'], extends: [js.configs.recommended], languageOptions: { globals: globals.node } },
])
