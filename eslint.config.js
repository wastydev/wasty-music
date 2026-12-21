// Kalite yapılandırması: @eslint/js önerilen kuralları + eslint-config-prettier.

import js from '@eslint/js';
import prettierConfig from 'eslint-config-prettier';
import globals from 'globals';

const toArray = (config) => (Array.isArray(config) ? config : [config]);

const recommended = toArray(js.configs.recommended);
const styleRulesOff = toArray(prettierConfig);

export default [
  { ignores: ['node_modules/', 'package-lock.json'] },
  ...recommended,
  {
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: {
        ...globals.node,
      },
    },
    rules: {
      'no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
        },
      ],
      eqeqeq: 'error',
      'prefer-const': 'error',
      'no-console': 'off',
    },
  },
  {
    files: ['**/*.cjs'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: {
        require: 'readonly',
        module: 'readonly',
        __dirname: 'readonly',
      },
    },
  },
  ...styleRulesOff,
];
