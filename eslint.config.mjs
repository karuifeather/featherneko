import globals from 'globals';
import pluginReact from 'eslint-plugin-react';
import pluginReactHooks from 'eslint-plugin-react-hooks';
import pluginTypescript from '@typescript-eslint/eslint-plugin';
import parserTypescript from '@typescript-eslint/parser';

export default [
  {
    ignores: [
      '.claude/**',
      '.expo/**',
      'android/**',
      'ios/**',
      'dist/**',
      'web-build/**',
      'coverage/**',
    ],
  },
  {
    files: ['**/*.{js,jsx,ts,tsx}'], // Target JavaScript and TypeScript files
    languageOptions: {
      parser: parserTypescript,
      parserOptions: {
        ecmaVersion: 2021,
        sourceType: 'module',
        ecmaFeatures: {
          jsx: true,
        },
      },
      globals: {
        ...globals.browser,
        ...globals.node,
        ...globals.es2021,
      },
    },
    plugins: {
      react: pluginReact,
      'react-hooks': pluginReactHooks,
      '@typescript-eslint': pluginTypescript,
    },
    rules: {
      // Formatting is not enforced by lint yet: most files predate a Prettier
      // config, so `prettier/prettier` would fail on ~400 files. Use `yarn format`.
      'react/react-in-jsx-scope': 'off', // Not required in React 17+
      'react-hooks/exhaustive-deps': 'warn',
      '@typescript-eslint/no-unused-vars': 'warn', // Warn for unused variables
    },
    settings: {
      react: {
        version: 'detect', // Automatically detect React version
      },
    },
  },
];
