import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/', 'node_modules/', 'test/output/', '.cache/', 'extension/out/', 'extension/node_modules/', 'extension/.vscode-test/', 'panels/word/out/', 'panels/gdocs/out/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  // The Docs panel's Apps Script: its globals are Apps Script's, and Apps Script calls its functions by name.
  {
    files: ['panels/gdocs/*.js'],
    languageOptions: { sourceType: 'script', globals: { DocumentApp: 'readonly', HtmlService: 'readonly', DraftsmanPanel: 'readonly' } },
    rules: { '@typescript-eslint/no-unused-vars': 'off', 'no-unused-vars': 'off' },
  },
  // The image library (src/imagelib, part of Draftsman: SPEC.md Decision 11): everyone else goes through its index,
  // and it reaches nothing outside its own folder.
  {
    files: ['**/*.ts'],
    ignores: ['src/imagelib/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/imagelib/*', '!**/imagelib/index.js'],
              message: 'Use the image library through src/imagelib/index.js only.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/imagelib/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ group: ['../*'], message: 'The image library uses nothing outside src/imagelib.' }] },
      ],
    },
  },
);
