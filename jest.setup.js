/**
 * Jest 全局 setup（通过 package.json 的 jest.setupFiles 加载）：
 * jest-expo 预设下原生 expo-crypto 模块不可用（或 randomUUID 返回 undefined），
 * 这里把 expo-crypto 的 randomUUID 回退到 node:crypto.randomUUID()，
 * 保证 src/db/ids.ts 的 newId() 始终返回合法 UUID，不再出现 plan_id 为空的问题。
 */
jest.mock('expo-crypto', () => {
  const crypto = require('node:crypto');
  const fallbackRandomUUID = () => crypto.randomUUID();

  let actual = {};
  try {
    // 保留 expo-crypto 其余导出（如 digestStringAsync），只替换 randomUUID
    actual = jest.requireActual('expo-crypto') || {};
  } catch {
    // 原生模块不可用时使用最小替身
  }

  return {
    ...actual,
    __esModule: true,
    randomUUID: fallbackRandomUUID,
  };
});
