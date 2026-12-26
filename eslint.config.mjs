import { defineConfig, globalIgnores } from 'eslint/config';
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import obsidianmd from 'eslint-plugin-obsidianmd';
import { DEFAULT_ACRONYMS } from 'eslint-plugin-obsidianmd/dist/lib/rules/ui/acronyms.js';
import { DEFAULT_BRANDS } from 'eslint-plugin-obsidianmd/dist/lib/rules/ui/brands.js';
import globals from 'globals';

const SENTENCE_CASE_OPTIONS = {
  acronyms: [
    ...DEFAULT_ACRONYMS,
    'RRGGBB',
    'RRGGBBAA',
    'TOC',
    'CM6',
    'DVI',
    'WASM',
    'RCE',
    'UA',
    'WCAG'
  ],
  brands: [
    ...DEFAULT_BRANDS,
    'TeXcore',
    'ObsiTeX',
    'ObsiTeXcore',
    'TikZ',
    'TikZJax',
    'CircuiTikZ',
    'LaTeX',
    'MathJax',
    'Zotero',
    'Ko-fi',
    'Obsidian'
  ]
};

export default defineConfig(
  globalIgnores([
    'node_modules/**',
    'dist/**',
    'build/**',
    'main.js',
    '*.min.js',
    '*.mjs',
    'jest.config.js',
    'web/**',
    'docs/**',
    'site/**',
    'coverage/**',
    'release-artifacts/**',
    'scratch/**',
    'manifest-beta.json',
    'obsidian-dev-vault/**',
    'tools/**',
    'versions.json'
  ]),
  {
    linterOptions: {
      reportUnusedDisableDirectives: 'error'
    }
  },
  {
    ...js.configs.recommended,
    files: ['src/**/*.{ts,js}', 'test_helpers/**/*.ts', '__mocks__/**/*.ts']
  },
  ...tseslint.configs.recommended,
  ...obsidianmd.configs.recommendedWithLocalesEn,
  {
    files: ['src/**/*.{test,spec}.{ts,tsx}', 'test_helpers/**/*.{ts,tsx}', '__mocks__/**/*.ts'],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.jest
      },
      parserOptions: {
        project: './tsconfig.eslint.json'
      }
    },
    rules: {
      'import/no-nodejs-modules': 'off',
      'obsidianmd/prefer-active-doc': 'off',
      'no-restricted-properties': [
        'error',
        {
          object: 'describe',
          property: 'only',
          message: 'Do not commit describe.only()'
        },
        {
          object: 'it',
          property: 'only',
          message: 'Do not commit it.only()'
        },
        {
          object: 'test',
          property: 'only',
          message: 'Do not commit test.only()'
        }
      ]
    }
  },
  {
    files: ['src/**/*.ts'],
    ignores: ['src/**/*.{test,spec}.ts'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.browser
      },
      parserOptions: {
        project: './tsconfig.json'
      }
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_'
        }
      ],
      '@typescript-eslint/explicit-module-boundary-types': 'off',
      '@typescript-eslint/no-non-null-assertion': 'warn',
      'no-console': 'off',
      'no-debugger': 'error',
      'prefer-const': 'error',
      'no-var': 'error',
      'no-restricted-syntax': [
        'error',
        {
          selector: "NewExpression[callee.name='Notice']",
          message: 'Use showNotice(...) instead of new Notice(...).'
        }
      ],
      'obsidianmd/prefer-file-manager-trash-file': 'error',
      '@typescript-eslint/no-unnecessary-type-assertion': 'warn',
      '@typescript-eslint/no-unsafe-argument': 'warn',
      '@typescript-eslint/prefer-as-const': 'warn',
      '@typescript-eslint/no-unsafe-return': 'warn',
      eqeqeq: ['error', 'always'],
      'prefer-template': 'warn',
      '@typescript-eslint/array-type': ['warn', { default: 'array' }],
      'prefer-object-spread': 'warn',
      curly: ['warn', 'multi-line'],
      'no-else-return': 'warn',
      // minAppVersion is 1.7.2; MathSettingTab uses a custom multi-tab UI where getSettingDefinitions() suppresses display() on 1.13+.
      'obsidianmd/settings-tab/prefer-setting-definitions': 'off',
      'obsidianmd/ui/sentence-case': ['error', SENTENCE_CASE_OPTIONS]
    }
  },
  {
    files: ['src/utils/obsidian.ts'],
    rules: {
      'no-restricted-syntax': 'off'
    }
  },
  {
    files: ['src/i18n/en.json'],
    rules: {
      'obsidianmd/ui/sentence-case-json': ['error', SENTENCE_CASE_OPTIONS]
    }
  }
);
