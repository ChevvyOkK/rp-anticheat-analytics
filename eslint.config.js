import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'dashboard/dist', 'dashboard/node_modules', 'node_modules'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
);
