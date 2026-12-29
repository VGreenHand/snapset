import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Notifications from 'expo-notifications';
import * as Sharing from 'expo-sharing';

import { getDatabase } from '../../src/db/database';
import {
  exportFullBackup,
  importFullBackup,
  parseAndValidateBackup,
  previewBackupImport,
  type BackupPreviewSummary,
  type FullBackupPayload,
  type FullBackupTableName,
} from '../../src/db/repositories/backupRepo';
import { useWorkoutStore } from '../../src/store/workoutStore';
import { cleanupExportCacheFiles } from '../../src/services/exportCache';
import {
  getExactAlarmPermissionState,
  requestExactAlarmPermissionState,
  type ExactAlarmPermissionState,
} from '../../src/services/restTimer';
import {
  DIAGNOSTIC_LOG_COPY_LIMIT,
  DIAGNOSTIC_LOG_MAX_ROWS,
  buildDiagnosticLogText,
  countDiagnosticLogs,
  listDiagnosticLogs,
  logDiagnostic,
  type DiagnosticLogEntry,
} from '../../src/services/logger';
import {
  PrimaryButton,
  Screen,
  SecondaryButton,
  SectionTitle,
  SheetModal,
  StatBlock,
  TopBar,
} from '../../src/ui/components';
import { colors, radius, spacing } from '../../src/ui/theme';

interface LocalCounts {
  sessions: number;
  sets: number;
  exercises: number;
  plans: number;
}

interface PendingImport {
  payload: FullBackupPayload;
  preview: BackupPreviewSummary;
}

const TABLE_LABELS: Record<FullBackupTableName, string> = {
  exercises: '动作',
  plans: '训练计划',
  week_types: '训练周类型',
  plan_exercises: '训练计划动作',
  plan_exercise_targets: '训练计划目标',
  training_phases: '训练阶段',
  workout_sessions: '训练日志',
  session_exercises: '训练日志动作',
  workout_sets: '训练组',
  app_settings: '本地设置',
};

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function formatExportedAt(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    return iso;
  }
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function buildBackupFileName(): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  return `snapset-backup-${stamp}.json`;
}

function buildDiagnosticLogFileName(): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  return `snapset-diagnostic-${stamp}.log`;
}

interface NotificationPermissionState {
  granted: boolean;
  status: string;
  canAskAgain: boolean;
}

function describeNotificationPermission(
  state: NotificationPermissionState | null
): string {
  if (!state) {
    return '无法读取通知权限状态';
  }
  if (state.granted) {
    return '已授权（系统通知可正常提醒）';
  }
  if (state.status === 'undetermined') {
    return '未请求（完成正式组时会自动请求授权）';
  }
  return '未授权（请点下方按钮到系统设置开启通知权限）';
}

function describeExactAlarmPermission(
  state: ExactAlarmPermissionState
): string {
  if (state === 'granted') {
    return '已授权';
  }
  if (state === 'denied') {
    return '未授权';
  }
  return '未知';
}

async function loadLocalCounts(): Promise<LocalCounts> {
  const db = await getDatabase();
  const [sessions, sets, exercises, plans] = await Promise.all([
    db.getFirstAsync<{ count: number }>(
      'SELECT COUNT(*) AS count FROM workout_sessions WHERE deleted_at IS NULL'
    ),
    db.getFirstAsync<{ count: number }>(
      'SELECT COUNT(*) AS count FROM workout_sets WHERE deleted_at IS NULL'
    ),
    db.getFirstAsync<{ count: number }>(
      'SELECT COUNT(*) AS count FROM exercises WHERE deleted_at IS NULL'
    ),
    db.getFirstAsync<{ count: number }>(
      'SELECT COUNT(*) AS count FROM plans WHERE deleted_at IS NULL'
    ),
  ]);
  return {
    sessions: sessions?.count ?? 0,
    sets: sets?.count ?? 0,
    exercises: exercises?.count ?? 0,
    plans: plans?.count ?? 0,
  };
}

const PRE_IMPORT_BACKUP_FILE_NAME = 'snapset-pre-import-backup.json';

/** 导入前自动留底本地 JSON 快照，优先 document 目录，不可用时回退 cache；失败仅记日志不阻断导入 */
async function savePreImportSafetyBackup(): Promise<void> {
  try {
    const snapshot = await exportFullBackup();
    const json = JSON.stringify(snapshot);
    const targetDir = Paths.document ?? Paths.cache;
    const file = new File(targetDir, PRE_IMPORT_BACKUP_FILE_NAME);
    file.create({ overwrite: true, intermediates: true });
    await file.write(json);
  } catch (error) {
    void logDiagnostic(
      'backup_pre_import_snapshot_failed',
      { error: describeError(error) },
      'warn'
    );
  }
}

async function reloadStore(): Promise<void> {
  await useWorkoutStore.getState().reloadFromDatabase();
}

/**
 * 数据与备份：本地数据概览、JSON 全量导出 / 导入（预览 + 事务导入）。
 * 所有操作完全本地完成，断网、未登录时可用。
 */
export default function DataBackupScreen() {
  const router = useRouter();
  const bootstrap = useWorkoutStore((state) => state.bootstrap);

  const [counts, setCounts] = useState<LocalCounts | null>(null);
  const [countsLoading, setCountsLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [pickingImport, setPickingImport] = useState(false);
  const [importing, setImporting] = useState(false);
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);
  const [notificationPermission, setNotificationPermission] =
    useState<NotificationPermissionState | null>(null);
  const [permissionLoading, setPermissionLoading] = useState(true);
  const [exactAlarmPermission, setExactAlarmPermission] =
    useState<ExactAlarmPermissionState>('unknown');
  const [exactAlarmLoading, setExactAlarmLoading] = useState(true);
  const [exactAlarmBusy, setExactAlarmBusy] = useState(false);
  const [logCount, setLogCount] = useState<number | null>(null);
  const [recentLogs, setRecentLogs] = useState<DiagnosticLogEntry[]>([]);
  const [logsLoading, setLogsLoading] = useState(true);
  const [copyingLogs, setCopyingLogs] = useState(false);
  const [exportingLogs, setExportingLogs] = useState(false);

  const refreshCounts = async () => {
    try {
      const next = await loadLocalCounts();
      setCounts(next);
    } catch {
      setCounts(null);
    } finally {
      setCountsLoading(false);
    }
  };

  useEffect(() => {
    void bootstrap();
    void refreshCounts();
  }, [bootstrap]);

  const refreshNotificationPermission = useCallback(async () => {
    try {
      const status = await Notifications.getPermissionsAsync();
      setNotificationPermission({
        granted: status.granted,
        status: status.status,
        canAskAgain: status.canAskAgain,
      });
    } catch {
      setNotificationPermission(null);
    } finally {
      setPermissionLoading(false);
    }
  }, []);

  const refreshExactAlarmPermission = useCallback(async () => {
    try {
      const state = await getExactAlarmPermissionState();
      setExactAlarmPermission(state);
    } catch {
      setExactAlarmPermission('unknown');
    } finally {
      setExactAlarmLoading(false);
    }
  }, []);

  const refreshDiagnosticLogs = useCallback(async () => {
    try {
      const [count, logs] = await Promise.all([
        countDiagnosticLogs(),
        listDiagnosticLogs(5),
      ]);
      setLogCount(count);
      setRecentLogs(logs);
    } catch {
      setLogCount(null);
      setRecentLogs([]);
    } finally {
      setLogsLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void refreshNotificationPermission();
      void refreshExactAlarmPermission();
      void refreshDiagnosticLogs();
    }, [
      refreshDiagnosticLogs,
      refreshExactAlarmPermission,
      refreshNotificationPermission,
    ])
  );

  const handleOpenAppSettings = async () => {
    try {
      await Linking.openSettings();
    } catch {
      Alert.alert(
        '无法打开设置',
        '请手动进入系统设置 → 应用 → Workout Logger 调整通知与电池设置。'
      );
    }
  };

  const handleExactAlarmGuide = async () => {
    if (exactAlarmBusy) {
      return;
    }
    setExactAlarmBusy(true);
    try {
      const state = await requestExactAlarmPermissionState();
      setExactAlarmPermission(state);
      setExactAlarmLoading(false);
      // 不支持的平台或原生能力缺失时，兜底跳系统应用设置
      if (state === 'unknown') {
        await handleOpenAppSettings();
      }
    } catch {
      setExactAlarmPermission('unknown');
      setExactAlarmLoading(false);
      await handleOpenAppSettings();
    } finally {
      setExactAlarmBusy(false);
    }
  };

  const handleCopyDiagnosticLogs = async () => {
    if (copyingLogs) {
      return;
    }
    setCopyingLogs(true);
    try {
      const text = await buildDiagnosticLogText({
        limit: DIAGNOSTIC_LOG_COPY_LIMIT,
        exactAlarmPermission,
      });
      await Clipboard.setStringAsync(text);
      await refreshDiagnosticLogs();
      Alert.alert(
        '已复制',
        `已复制最近 ${DIAGNOSTIC_LOG_COPY_LIMIT} 条诊断日志（最新在前），可直接粘贴发送。`
      );
    } catch (error) {
      Alert.alert('复制失败', describeError(error));
    } finally {
      setCopyingLogs(false);
    }
  };

  const handleExportDiagnosticLogs = async () => {
    if (exportingLogs) {
      return;
    }
    setExportingLogs(true);
    try {
      const text = await buildDiagnosticLogText({
        limit: DIAGNOSTIC_LOG_MAX_ROWS,
        exactAlarmPermission,
      });
      cleanupExportCacheFiles('snapset-diagnostic-', '.log');
      const file = new File(Paths.cache, buildDiagnosticLogFileName());
      file.create({ overwrite: true, intermediates: true });
      await file.write(text);
      if (!(await Sharing.isAvailableAsync())) {
        throw new Error('当前设备不支持系统分享，无法导出日志文件。');
      }
      await Sharing.shareAsync(file.uri, {
        mimeType: 'text/plain',
        dialogTitle: '导出诊断日志',
        UTI: 'public.plain-text',
      });
      await refreshDiagnosticLogs();
    } catch (error) {
      Alert.alert('导出日志失败', describeError(error));
    } finally {
      setExportingLogs(false);
    }
  };

  const handleExport = async () => {
    if (exporting) {
      return;
    }
    setExporting(true);
    try {
      const payload = await exportFullBackup();
      const json = JSON.stringify(payload, null, 2);
      cleanupExportCacheFiles('snapset-backup-', '.json');
      const file = new File(Paths.cache, buildBackupFileName());
      file.create({ overwrite: true, intermediates: true });
      await file.write(json);
      if (!(await Sharing.isAvailableAsync())) {
        throw new Error('当前设备不支持系统分享，无法调起保存。');
      }
      await Sharing.shareAsync(file.uri, {
        mimeType: 'application/json',
        dialogTitle: '导出 JSON 备份',
        UTI: 'public.json',
      });
      await refreshCounts();
    } catch (error) {
      Alert.alert('导出备份失败', describeError(error));
    } finally {
      setExporting(false);
    }
  };

  const handlePickImport = async () => {
    if (pickingImport || importing) {
      return;
    }
    if (useWorkoutStore.getState().activeSession != null) {
      Alert.alert(
        '请先结束当前训练',
        '当前有进行中的训练日志，请先完成或放弃本次训练后再导入备份，避免产生多条进行中记录。',
        [{ text: '知道了', style: 'cancel' }]
      );
      return;
    }
    setPickingImport(true);
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: ['application/json', 'text/plain', 'application/octet-stream'],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (picked.canceled || picked.assets.length === 0) {
        return;
      }
      const asset = picked.assets[0];
      const file = new File(asset.uri);
      if (!file.exists) {
        throw new Error('无法读取所选文件，请重新选择。');
      }
      const rawText = await file.text();
      const payload = parseAndValidateBackup(rawText);
      const preview = await previewBackupImport(undefined, payload);
      setPendingImport({ payload, preview });
    } catch (error) {
      Alert.alert('无法导入备份', describeError(error));
    } finally {
      setPickingImport(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!pendingImport || importing) {
      return;
    }
    if (useWorkoutStore.getState().activeSession != null) {
      Alert.alert(
        '请先结束当前训练',
        '当前有进行中的训练日志，请先完成或放弃本次训练后再导入备份，避免产生多条进行中记录。',
        [{ text: '知道了', style: 'cancel' }]
      );
      return;
    }
    setImporting(true);
    try {
      await savePreImportSafetyBackup();
      const result = await importFullBackup(undefined, pendingImport.payload);
      setPendingImport(null);
      await reloadStore();
      await refreshCounts();
      Alert.alert(
        '导入完成',
        `新增 ${result.inserted} 条，更新 ${result.updated} 条，跳过 ${result.skipped} 条。`
      );
    } catch (error) {
      Alert.alert(
        '导入失败',
        `${describeError(error)}。本次事务已整体回滚，本地数据未改动。`
      );
    } finally {
      setImporting(false);
    }
  };

  const preview = pendingImport?.preview;

  return (
    <Screen>
      <TopBar
        title="数据与备份"
        subtitle="本地优先 · JSON 全量备份"
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))}
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.card}>
          <SectionTitle>本地数据概览</SectionTitle>
          {countsLoading && !counts ? (
            <View style={styles.countsLoading}>
              <ActivityIndicator color={colors.accent} />
              <Text style={styles.countsLoadingLabel}>正在统计本地数据…</Text>
            </View>
          ) : (
            <View style={styles.statsGrid}>
              <View style={styles.statsRow}>
                <StatBlock
                  label="训练日志"
                  value={counts ? String(counts.sessions) : '—'}
                  unit="条"
                />
                <StatBlock
                  label="训练组"
                  value={counts ? String(counts.sets) : '—'}
                  unit="组"
                />
              </View>
              <View style={styles.statsRow}>
                <StatBlock
                  label="动作"
                  value={counts ? String(counts.exercises) : '—'}
                  unit="个"
                />
                <StatBlock
                  label="训练计划"
                  value={counts ? String(counts.plans) : '—'}
                  unit="个"
                />
              </View>
            </View>
          )}
          <Text style={styles.cardHint}>
            只统计本机未删除的数据；所有内容都保存在本地数据库。
          </Text>
        </View>

        <View style={styles.card}>
          <SectionTitle>后台提醒诊断</SectionTitle>
          <View style={styles.diagRow}>
            <Text style={styles.diagLabel}>通知权限</Text>
            <Text
              style={[
                styles.diagValue,
                notificationPermission?.granted ? styles.diagOk : styles.diagWarn,
              ]}
              numberOfLines={2}
              maxFontSizeMultiplier={1.2}
            >
              {permissionLoading
                ? '正在检查…'
                : describeNotificationPermission(notificationPermission)}
            </Text>
          </View>
          <View style={styles.diagRow}>
            <Text style={styles.diagLabel}>精确闹钟</Text>
            <Text
              style={[
                styles.diagValue,
                exactAlarmPermission === 'granted'
                  ? styles.diagOk
                  : exactAlarmPermission === 'denied'
                    ? styles.diagWarn
                    : undefined,
              ]}
              numberOfLines={2}
              maxFontSizeMultiplier={1.2}
            >
              {exactAlarmLoading
                ? '正在检查…'
                : describeExactAlarmPermission(exactAlarmPermission)}
            </Text>
          </View>
          <Text style={styles.cardHint}>
            Android 12+ 精确闹钟：若未授权，可先点「申请精确闹钟权限」在系统设置中允许「闹钟和提醒」，否则后台到点提醒可能延后。Android
            厂商机型还需把 Workout Logger 设为「电池无限制 / 允许后台运行」，避免省电策略拦截倒计时通知。
          </Text>
          <SecondaryButton
            label={
              exactAlarmPermission === 'granted'
                ? '精确闹钟已授权'
                : '申请精确闹钟权限'
            }
            loading={exactAlarmBusy}
            disabled={exactAlarmBusy || exactAlarmPermission === 'granted'}
            onPress={() => void handleExactAlarmGuide()}
            accessibilityLabel="申请精确闹钟权限"
          />
          <SecondaryButton
            label="打开系统应用设置"
            onPress={() => void handleOpenAppSettings()}
            accessibilityLabel="打开系统应用设置"
          />
          {notificationPermission && !notificationPermission.granted ? (
            <Text style={styles.note}>
              当前通知未授权：可先点上方按钮到系统设置开启通知权限，再回到训练页完成一组触发首次授权请求。
            </Text>
          ) : null}
        </View>

        <View style={styles.card}>
          <SectionTitle>诊断日志</SectionTitle>
          <Text style={styles.cardHint}>
            仅保存在本机，自动滚动保留最近 800 条（最新在前）；复制仅取最近{' '}
            {DIAGNOSTIC_LOG_COPY_LIMIT} 条，导出文件保留全量 800 条；严格脱敏不记录口令 /
            邀请码，也不进入 JSON 业务备份。
          </Text>
          {logsLoading && logCount == null ? (
            <View style={styles.countsLoading}>
              <ActivityIndicator color={colors.accent} />
              <Text style={styles.countsLoadingLabel}>正在读取诊断日志…</Text>
            </View>
          ) : (
            <>
              <Text style={styles.logCount}>
                最近日志：{logCount ?? 0} 条
              </Text>
              {recentLogs.length === 0 ? (
                <Text style={styles.note}>暂无诊断日志。</Text>
              ) : (
                <View style={styles.logPreview}>
                  {recentLogs.map((entry) => (
                    <Text
                      key={entry.id}
                      style={styles.logLine}
                      numberOfLines={2}
                      maxFontSizeMultiplier={1.2}
                    >
                      {`[${entry.level}] ${entry.event} ${
                        entry.detail ?? entry.message ?? ''
                      }`}
                    </Text>
                  ))}
                </View>
              )}
            </>
          )}
          <SecondaryButton
            label={`复制最近 ${DIAGNOSTIC_LOG_COPY_LIMIT} 条诊断日志`}
            loading={copyingLogs}
            disabled={copyingLogs || exportingLogs}
            onPress={() => void handleCopyDiagnosticLogs()}
            accessibilityLabel={`复制最近 ${DIAGNOSTIC_LOG_COPY_LIMIT} 条诊断日志`}
          />
          <PrimaryButton
            label={`导出日志文件（全量 ${DIAGNOSTIC_LOG_MAX_ROWS} 条）`}
            loading={exportingLogs}
            disabled={copyingLogs || exportingLogs}
            onPress={() => void handleExportDiagnosticLogs()}
            accessibilityLabel="导出日志文件"
          />
        </View>

        <View style={styles.section}>
          <SectionTitle>备份与恢复</SectionTitle>
          <PrimaryButton
            label="导出 JSON 备份"
            loading={exporting}
            onPress={() => void handleExport()}
            accessibilityLabel="导出 JSON 备份"
          />
          <SecondaryButton
            label="从 JSON 文件导入"
            loading={pickingImport}
            disabled={exporting || importing}
            onPress={() => void handlePickImport()}
            accessibilityLabel="从 JSON 文件导入"
          />
          <Text style={styles.note}>
            备份包含训练日志、训练组、动作、训练计划等业务表，导出的 app_settings
            仅含非敏感白名单项；导入前会先校验并展示预览。
          </Text>
        </View>
      </ScrollView>

      <SheetModal
        visible={pendingImport != null}
        title="导入备份预览"
        onClose={() => {
          if (!importing) {
            setPendingImport(null);
          }
        }}
        footer={
          <View style={styles.modalFooter}>
            <SecondaryButton
              label="取消"
              disabled={importing}
              onPress={() => setPendingImport(null)}
              style={styles.footerButton}
              accessibilityLabel="取消导入备份"
            />
            <PrimaryButton
              label="确认导入"
              loading={importing}
              onPress={() => void handleConfirmImport()}
              style={styles.footerButton}
              accessibilityLabel="确认导入备份"
            />
          </View>
        }
      >
        {preview ? (
          <ScrollView
            style={styles.previewScroll}
            contentContainerStyle={styles.previewContent}
          >
            <View style={styles.previewMetaCard}>
              <View style={styles.previewMetaRow}>
                <Text style={styles.previewMetaLabel}>导出时间</Text>
                <Text style={styles.previewMetaValue}>
                  {formatExportedAt(preview.exportedAt)}
                </Text>
              </View>
              <View style={styles.previewMetaRow}>
                <Text style={styles.previewMetaLabel}>版本号</Text>
                <Text style={styles.previewMetaValue}>
                  schema_version {preview.schemaVersion}
                </Text>
              </View>
              <View style={styles.previewMetaRow}>
                <Text style={styles.previewMetaLabel}>备份总条数</Text>
                <Text style={styles.previewMetaValue}>{preview.totalIncoming} 条</Text>
              </View>
            </View>

            <View style={styles.previewTotals}>
              <View style={styles.totalPill}>
                <Text style={styles.totalPillLabel}>预估新增</Text>
                <Text style={[styles.totalPillValue, styles.totalInsert]}>
                  {preview.totalInsert}
                </Text>
              </View>
              <View style={styles.totalPill}>
                <Text style={styles.totalPillLabel}>预估更新</Text>
                <Text style={[styles.totalPillValue, styles.totalUpdate]}>
                  {preview.totalUpdate}
                </Text>
              </View>
              <View style={styles.totalPill}>
                <Text style={styles.totalPillLabel}>预估跳过</Text>
                <Text style={styles.totalPillValue}>{preview.totalSkip}</Text>
              </View>
            </View>

            <Text style={styles.tableSectionLabel}>各表条数</Text>
            <View style={styles.tableList}>
              {preview.tables.map((item) => (
                <View key={item.table} style={styles.tableRow}>
                  <View style={styles.tableRowHeader}>
                    <Text style={styles.tableName}>
                      {TABLE_LABELS[item.table] ?? item.table}
                    </Text>
                    <Text style={styles.tableCount}>
                      共 {item.incomingCount} 条 · 本地 {item.localCount} 条
                    </Text>
                  </View>
                  <Text style={styles.tableBreakdown}>
                    新增 {item.insertCount} · 更新 {item.updateCount} · 跳过{' '}
                    {item.skipCount}
                  </Text>
                </View>
              ))}
            </View>

            <View style={styles.warningBox}>
              <Text style={styles.warningText}>
                同 ID 走 LWW 且已删除不复活、异常整事务回滚
              </Text>
            </View>
          </ScrollView>
        ) : null}
      </SheetModal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xxl,
    gap: spacing.lg,
  },
  card: {
    padding: spacing.lg,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.md,
  },
  countsLoading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.md,
  },
  countsLoadingLabel: {
    fontSize: 14,
    color: colors.textMuted,
  },
  statsGrid: {
    gap: spacing.lg,
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
  },
  cardHint: {
    fontSize: 12,
    lineHeight: 18,
    color: colors.textMuted,
  },
  section: {
    gap: spacing.sm,
  },
  note: {
    marginTop: spacing.xs,
    fontSize: 12,
    lineHeight: 18,
    color: colors.textMuted,
  },
  modalFooter: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  footerButton: {
    flex: 1,
  },
  previewScroll: {
    maxHeight: 480,
  },
  previewContent: {
    gap: spacing.md,
    paddingBottom: spacing.sm,
  },
  previewMetaCard: {
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceMuted,
    gap: spacing.xs,
  },
  previewMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  previewMetaLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textMuted,
  },
  previewMetaValue: {
    flexShrink: 1,
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
    textAlign: 'right',
  },
  previewTotals: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  totalPill: {
    flex: 1,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xs,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    gap: 2,
  },
  totalPillLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textMuted,
  },
  totalPillValue: {
    fontSize: 20,
    fontWeight: '800',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  totalInsert: {
    color: colors.accent,
  },
  totalUpdate: {
    color: colors.warmup,
  },
  tableSectionLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
  },
  tableList: {
    gap: spacing.sm,
  },
  tableRow: {
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.xs,
  },
  tableRowHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  tableName: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
  },
  tableCount: {
    flexShrink: 1,
    fontSize: 12,
    color: colors.textMuted,
    textAlign: 'right',
  },
  tableBreakdown: {
    fontSize: 12,
    color: colors.textMuted,
  },
  warningBox: {
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.warmupSoft,
    borderWidth: 1,
    borderColor: colors.warmupBorder,
  },
  warningText: {
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '600',
    color: colors.warmup,
  },
  diagRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  diagLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textMuted,
  },
  diagValue: {
    flex: 1,
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'right',
  },
  diagOk: {
    color: colors.done,
  },
  diagWarn: {
    color: colors.warmup,
  },
  logCount: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
  },
  logPreview: {
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.xs,
  },
  logLine: {
    fontSize: 12,
    lineHeight: 17,
    color: colors.textMuted,
  },
  pressed: {
    opacity: 0.6,
  },
  disabled: {
    opacity: 0.5,
  },
});
