import Constants from 'expo-constants';

/**
 * 读取展示与诊断日志使用的 App 发版版本号：
 * 优先使用发版流水线注入的 EXPO_PUBLIC_APP_RELEASE（如 v0.3.15-m3 或分支-短 sha），
 * 未注入时回退 app.json 的 expo.version，最后兜底 1.0.0。
 */
export function getAppReleaseVersion(): string {
  try {
    const injected = process.env.EXPO_PUBLIC_APP_RELEASE?.trim();
    if (injected) {
      return injected;
    }
  } catch {
    // 忽略环境变量读取异常，回退 expoConfig
  }
  try {
    return Constants.expoConfig?.version ?? '1.0.0';
  } catch {
    return '1.0.0';
  }
}
