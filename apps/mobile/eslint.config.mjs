import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'

/**
 * apps/mobile has always declared `"lint": "eslint ."` with no config file to
 * back it, so the script exited non-zero on every invocation -- which is part
 * of why it was never wired into CI.
 *
 * This is deliberately a floor, not a style guide: parse the TypeScript, catch
 * the mistakes that are unambiguously bugs, and stay quiet about everything
 * else. Tightening it is a separate conversation from getting it to run.
 *
 * Expo's own shareable config (`eslint-config-expo`) would be the natural base
 * here, but adding it means touching apps/mobile/package.json. Flagged as a
 * follow-up instead.
 */
export default tseslint.config(
  {
    ignores: [
      'node_modules/**',
      '.expo/**',
      'android/**',
      'ios/**',
      'dist/**',
      'expo-env.d.ts',
      '.maestro/**',
    ],
  },

  js.configs.recommended,
  ...tseslint.configs.recommended,

  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.es2021,
        ...globals.node,
        // React Native runtime globals.
        __DEV__: 'readonly',
        fetch: 'readonly',
        console: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        requestAnimationFrame: 'readonly',
        cancelAnimationFrame: 'readonly',
      },
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
    },

    rules: {
      // `any` is pervasive in this codebase and removing it is its own change.
      '@typescript-eslint/no-explicit-any': 'off',
      // React Native genuinely needs `require()`: Metro's config files are
      // CommonJS, and optional native modules have to be loaded inside a
      // try/catch because a static import would crash Expo Go.
      '@typescript-eslint/no-require-imports': 'off',
      // Unused values are worth flagging, but an underscore prefix is the
      // established way to say "deliberately ignored".
      '@typescript-eslint/no-unused-vars': [
        'warn',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
      // Real bugs, not style.
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-constant-binary-expression': 'error',
      'no-unsafe-optional-chaining': 'error',
    },
  },

  // Repositories get their Driver from createRepos(). Importing the client
  // (getDb/getRepos) lets a repo reach the app-wide driver, which deadlocks
  // when the repo is running inside repos.tx().
  {
    files: ['lib/db/repos/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '(^|/)client$',
              message:
                'Repositories must only use the Driver passed to their factory; importing the db client (getDb) here deadlocks inside repos.tx().',
            },
          ],
        },
      ],
    },
  },

  {
    files: ['**/*.config.{js,mjs,cjs,ts}', 'app.config.ts', 'babel.config.js'],
    languageOptions: {
      globals: { ...globals.node },
    },
  }
)
