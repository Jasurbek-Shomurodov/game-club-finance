import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTypescript from 'eslint-config-next/typescript';

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  {
    rules: {
      // Data-loading effects intentionally update local UI state after external
      // Supabase requests. The exhaustive-deps rule remains enabled.
      'react-hooks/set-state-in-effect': 'off',
    },
  },
  {
    files: ['src/**/*.tsx'],
    rules: {
      // No autocorrect, auto-capitalisation, spellcheck or saved suggestions on
      // any typed field. Use Input/Textarea/SearchInput, or spread
      // textEntryProps on a raw <input>/<textarea>.
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "JSXOpeningElement[name.name=/^(input|textarea)$/]:not(:has(JSXSpreadAttribute[argument.name='textEntryProps'])):not(:has(JSXAttribute[name.name='type'][value.value=/^(file|hidden|checkbox|radio|range|color|submit|button|reset|image)$/]))",
          message:
            'Typed fields must not autocorrect: use Input/Textarea/SearchInput from PresentationFoundation, or spread {...textEntryProps} on this element.',
        },
      ],
    },
  },
  {
    files: ['scripts/**/*.cjs'],
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
  globalIgnores([
    '.next/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
  ]),
]);
