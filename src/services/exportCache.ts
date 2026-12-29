import { Directory, File, Paths } from 'expo-file-system';

const PRE_IMPORT_BACKUP_FILE_NAME = 'snapset-pre-import-backup.json';

/**
 * 导出或分享新文件前，清理缓存目录里同类旧临时文件（保留导入前安全备份不动）。
 * 任何文件系统差异或受限环境异常静默降级，绝不阻断导出主流程。
 */
export function cleanupExportCacheFiles(prefix: string, suffix: string): void {
  try {
    const cacheDir = Paths.cache;
    if (!cacheDir) {
      return;
    }
    const entries = new Directory(cacheDir).list();
    for (const entry of entries) {
      if (!(entry instanceof File)) {
        continue;
      }
      const name = entry.name;
      if (
        name === PRE_IMPORT_BACKUP_FILE_NAME ||
        !name.startsWith(prefix) ||
        !name.endsWith(suffix)
      ) {
        continue;
      }
      try {
        entry.delete();
      } catch {
        // 单文件删除失败静默跳过
      }
    }
  } catch {
    // 缓存枚举异常静默降级
  }
}
