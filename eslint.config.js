const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', 'android/*', 'ios/*', '.expo/*', 'node_modules/*', 'jest.setup.js'],
  },
  {
    rules: {
      // 项目未开启 React Compiler（experiments.reactCompiler 未启用），关闭其附带的 5 条严格规则，
      // 保留经典的 react-hooks/rules-of-hooks 与 react-hooks/exhaustive-deps 护栏。
      'react-hooks/set-state-in-effect': 'off',
      'react-hooks/refs': 'off',
      'react-hooks/immutability': 'off',
      'react-hooks/preserve-manual-memoization': 'off',
      'react-hooks/purity': 'off',
      // expo-notifications CJS 命名空间导出会触发静态误报，类型安全已由 tsc --noEmit 严格保证
      'import/namespace': 'off',
    },
  },
  {
    files: ['src/__tests__/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
      'import/first': 'off',
    },
  },
]);
