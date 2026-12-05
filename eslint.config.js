import js from '@eslint/js'
import globals from 'globals'
import react from 'eslint-plugin-react'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import { createRequire } from 'node:module'

// eslint-plugin-react's version: 'detect' calls context.getFilename(), which
// eslint 10 removed, so it is handed the installed React's version instead.
const reactVersion = createRequire(import.meta.url)('react/package.json').version

export default [
  // Generated / vendored output we never want to lint.
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'public/**',
      'android/**',
      'ios/**',
      'dev-dist/**',
      'dist-app/**',
      'proxy/node_modules/**',
    ],
  },

  // Browser-facing application code (React).
  {
    files: ['src/**/*.{js,jsx}'],
    ...js.configs.recommended,
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: {
        ...globals.browser,
        __BUILD_TIME__: 'readonly',
      },
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
    },
    settings: { react: { version: reactVersion } },
    plugins: {
      react,
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...js.configs.recommended.rules,
      ...react.configs.flat.recommended.rules,
      ...reactHooks.configs.recommended.rules,
      // We're on React 17+ JSX transform, so React doesn't need to be in scope.
      'react/react-in-jsx-scope': 'off',
      'react/prop-types': 'off',
      'react-refresh/only-export-components': [
        'warn',
        { allowConstantExport: true },
      ],
      // Allow intentionally-unused args (e.g. event handlers) and caught errors.
      'no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', caughtErrors: 'none', varsIgnorePattern: '^[A-Z_]' },
      ],
      // Rules-of-hooks is the genuinely dangerous one (conditional/looped hook
      // calls break React) — keep it a hard error.
      'react-hooks/rules-of-hooks': 'error',
      // The rest of eslint-plugin-react-hooks@7's recommended set is the new
      // React-Compiler advisory tier. It flags idiomatic-but-discouraged
      // patterns (setState in an effect that resets a form, a memo keyed on
      // stand-ins) rather than outright bugs, so these stay warnings. But
      // `npm run lint` allows none (--max-warnings 0): a new one is fixed, or
      // marked where the pattern is deliberate with
      // `// eslint-disable-next-line <rule> -- <why>`, as the existing ones are.
      'react-hooks/exhaustive-deps': 'warn',
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/refs': 'warn',
      'react-hooks/purity': 'warn',
    },
  },

  // Node code: serverless proxy, standalone proxy server, build scripts, config.
  {
    files: [
      'api/**/*.js',
      'proxy/**/*.js',
      'scripts/**/*.{js,mjs}',
      '*.config.js',
    ],
    ...js.configs.recommended,
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: {
      ...js.configs.recommended.rules,
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
    },
  },

  // The desktop shell (docs/desktop-app.md): the Electron main process and its
  // tests are Node ES modules. So is the smoke test that drives the built app,
  // whose page.evaluate callbacks run in the page (hence the browser globals).
  {
    files: ['electron/**/*.js', 'e2e/**/*.mjs'],
    ...js.configs.recommended,
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: {
      ...js.configs.recommended.rules,
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
    },
  },

  {
    files: ['e2e/**/*.mjs'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },

  // CommonJS: the sandboxed preload (it can only require electron), and the
  // electron-builder config and hooks, which electron-builder loads with require.
  {
    files: ['electron/**/*.cjs', 'scripts/**/*.cjs', '*.config.cjs'],
    ...js.configs.recommended,
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'commonjs',
      globals: { ...globals.node },
    },
    rules: {
      ...js.configs.recommended.rules,
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
    },
  },

  // Vitest test files run in a Node environment with browser-ish DOM shims.
  {
    files: ['src/**/*.test.{js,jsx}'],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.browser,
      },
    },
  },
]
