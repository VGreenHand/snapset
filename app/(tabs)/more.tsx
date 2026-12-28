import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { getAppReleaseVersion } from '../../src/services/appVersion';
import { useWorkoutStore } from '../../src/store/workoutStore';
import { BackupIcon, DumbbellIcon } from '../../src/ui/Icons';
import { Screen, TopBar } from '../../src/ui/components';
import { useResponsive } from '../../src/ui/responsive';
import { colors, MIN_TOUCH_SIZE, radius, spacing } from '../../src/ui/theme';

/** 「未活跃自动结束训练」可选阈值（分钟）：0 表示关闭 */
const INACTIVITY_TIMEOUT_OPTIONS: readonly { minutes: number; label: string }[] = [
  { minutes: 0, label: '关闭' },
  { minutes: 60, label: '60分钟' },
  { minutes: 90, label: '90分钟' },
  { minutes: 120, label: '120分钟' },
  { minutes: 180, label: '180分钟' },
];

/**
 * 「我的」分类页：收拢动作库、数据备份等低频管理入口，
 * 并为后续 M4 云备份与账号设置预留清晰的位置。
 */
export default function MoreTabScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { rf } = useResponsive();
  const dbOpenMs = useWorkoutStore((state) => state.dbOpenMs);
  const exerciseCount = useWorkoutStore((state) => state.exercises.length);
  const autoOpenRestModal = useWorkoutStore((state) => state.autoOpenRestModal);
  const setAutoOpenRestModal = useWorkoutStore(
    (state) => state.setAutoOpenRestModal
  );
  const inactivityTimeoutMinutes = useWorkoutStore(
    (state) => state.inactivityTimeoutMinutes
  );
  const setInactivityTimeoutMinutes = useWorkoutStore(
    (state) => state.setInactivityTimeoutMinutes
  );
  const releaseVersion = getAppReleaseVersion();

  return (
    <Screen>
      <TopBar
        title="我的"
        subtitle="动作库管理 · 训练偏好 · 本地数据备份"
      />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: Math.max(insets.bottom, spacing.xxl) },
        ]}
      >
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { fontSize: rf(13) }]}>
            训练资产
          </Text>

          <Pressable
            onPress={() => router.push('/exercises')}
            accessibilityRole="button"
            accessibilityLabel="进入动作库：管理动作与查看曲线"
            style={({ pressed }) => [styles.card, pressed && styles.pressed]}
          >
            <View style={styles.iconBadge}>
              <DumbbellIcon size={26} color={colors.accent} />
            </View>
            <View style={styles.cardBody}>
              <Text style={[styles.cardTitle, { fontSize: rf(17) }]}>
                动作库
              </Text>
              <Text style={[styles.cardSubtitle, { fontSize: rf(13) }]}>
                {exerciseCount > 0
                  ? `已收录 ${exerciseCount} 个动作 · 支持自定义与曲线查看`
                  : '管理内置与自定义动作 · 查看单动作曲线'}
              </Text>
            </View>
            <Text style={styles.chevron}>›</Text>
          </Pressable>
        </View>

        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { fontSize: rf(13) }]}>
            训练偏好
          </Text>

          <View style={styles.card}>
            <View style={styles.cardBody}>
              <Text style={[styles.cardTitle, { fontSize: rf(17) }]}>
                自动大屏倒计时
              </Text>
              <Text style={[styles.cardSubtitle, { fontSize: rf(13) }]}>
                完成正式训练组后自动弹出大屏倒计时；关闭时仅显示底部倒计时条
              </Text>
            </View>
            <Switch
              value={autoOpenRestModal}
              onValueChange={(enabled) => {
                void setAutoOpenRestModal(enabled).catch(() => undefined);
              }}
              accessibilityLabel="自动大屏倒计时"
              testID="more-auto-open-rest-switch"
              trackColor={{ false: colors.borderStrong, true: colors.accent }}
              thumbColor={colors.surface}
            />
          </View>

          <View style={styles.cardColumn}>
            <View style={styles.cardBody}>
              <Text style={[styles.cardTitle, { fontSize: rf(17) }]}>
                未活跃自动结束训练
              </Text>
              <Text style={[styles.cardSubtitle, { fontSize: rf(13) }]}>
                进行中的训练日志超过该时长没有任何已完成训练组时，回到首页或重新打开 App 会自动按最后一组时间完成；0 组则自动清理空会话
              </Text>
            </View>
            <View style={styles.optionRow}>
              {INACTIVITY_TIMEOUT_OPTIONS.map((option) => {
                const selected = inactivityTimeoutMinutes === option.minutes;
                return (
                  <Pressable
                    key={option.minutes}
                    onPress={() => {
                      void setInactivityTimeoutMinutes(option.minutes).catch(
                        () => undefined
                      );
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`未活跃自动结束训练阈值：${option.label}`}
                    testID={`more-inactivity-timeout-${option.minutes}`}
                    style={({ pressed }) => [
                      styles.optionChip,
                      selected && styles.optionChipSelected,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text
                      style={[
                        styles.optionChipLabel,
                        selected && styles.optionChipLabelSelected,
                      ]}
                    >
                      {option.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { fontSize: rf(13) }]}>
            数据与备份
          </Text>

          <Pressable
            onPress={() => router.push('/settings/data')}
            accessibilityRole="button"
            accessibilityLabel="进入数据备份：JSON 导出与导入"
            style={({ pressed }) => [styles.card, pressed && styles.pressed]}
          >
            <View style={styles.iconBadge}>
              <BackupIcon size={26} color={colors.accent} />
            </View>
            <View style={styles.cardBody}>
              <Text style={[styles.cardTitle, { fontSize: rf(17) }]}>
                数据备份
              </Text>
              <Text style={[styles.cardSubtitle, { fontSize: rf(13) }]}>
                本地 JSON 导出与导入 · 断网完整可用
              </Text>
            </View>
            <Text style={styles.chevron}>›</Text>
          </Pressable>
        </View>

        <View style={styles.infoCard}>
          <Text style={[styles.infoTitle, { fontSize: rf(14) }]}>
            本地优先 · 极简记录
          </Text>
          <Text style={[styles.infoBody, { fontSize: rf(13) }]}>
            所有训练日志、训练计划与统计均保存在本地数据库；断网或未登录时完整可用。
            {dbOpenMs != null ? `\n本地数据库启动耗时：${dbOpenMs}ms` : ''}
            {`\n版本 ${releaseVersion}`}
          </Text>
        </View>
      </ScrollView>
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
    gap: spacing.xl,
  },
  section: {
    gap: spacing.sm,
  },
  sectionTitle: {
    fontWeight: '700',
    color: colors.textMuted,
    paddingHorizontal: spacing.xs,
  },
  card: {
    minHeight: Math.max(MIN_TOUCH_SIZE + 24, 72),
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  iconBadge: {
    width: 48,
    height: 48,
    borderRadius: radius.lg,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  cardBody: {
    flex: 1,
    gap: 2,
  },
  cardColumn: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  optionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  optionChip: {
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionChipSelected: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  optionChipLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text,
  },
  optionChipLabelSelected: {
    color: colors.surface,
  },
  cardTitle: {
    fontWeight: '700',
    color: colors.text,
  },
  cardSubtitle: {
    color: colors.textMuted,
  },
  chevron: {
    fontSize: 24,
    fontWeight: '600',
    color: colors.textFaint,
  },
  infoCard: {
    padding: spacing.lg,
    borderRadius: radius.xl,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.xs,
  },
  infoTitle: {
    fontWeight: '700',
    color: colors.text,
  },
  infoBody: {
    color: colors.textMuted,
    lineHeight: 20,
  },
  pressed: {
    opacity: 0.72,
  },
});
