import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';

import { useWorkoutStore } from '../src/store/workoutStore';
import {
  EmptyState,
  PrimaryButton,
  Screen,
  SectionTitle,
  Tag,
  TopBar,
} from '../src/ui/components';
import {
  formatSessionDate,
  formatSessionDuration,
} from '../src/ui/format';
import { colors, MIN_TOUCH_SIZE, radius, spacing } from '../src/ui/theme';

/**
 * 首页：恢复进行中的训练日志、空白开练、查看最近完成的训练。
 * 所有数据来自本地 SQLite，启动不依赖网络。
 */
export default function IndexScreen() {
  const router = useRouter();

  const initialized = useWorkoutStore((state) => state.initialized);
  const dbOpenMs = useWorkoutStore((state) => state.dbOpenMs);
  const activeSession = useWorkoutStore((state) => state.activeSession);
  const recentSessions = useWorkoutStore((state) => state.recentSessions);
  const bootstrap = useWorkoutStore((state) => state.bootstrap);
  const startBlankWorkout = useWorkoutStore((state) => state.startBlankWorkout);

  const [starting, setStarting] = useState(false);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  const handleStart = async () => {
    if (starting) {
      return;
    }
    if (activeSession) {
      router.push(`/workout/${activeSession.id}`);
      return;
    }

    setStarting(true);
    try {
      const session = await startBlankWorkout();
      router.push(`/workout/${session.id}`);
    } catch {
      Alert.alert('无法开始训练', '本地数据库尚未就绪，请稍后重试。');
    } finally {
      setStarting(false);
    }
  };

  if (!initialized) {
    return (
      <Screen>
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.loadingLabel}>正在打开本地训练日志…</Text>
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <TopBar
        title="训练"
        subtitle="本地优先 · 单手记组"
        right={
          <Pressable
            onPress={() => router.push('/exercises')}
            accessibilityRole="button"
            accessibilityLabel="打开动作库"
            style={({ pressed }) => [
              styles.libraryButton,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.libraryLabel}>动作库</Text>
          </Pressable>
        }
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        {activeSession ? (
          <View style={styles.activeCard}>
            <View style={styles.activeHeader}>
              <Tag label="进行中" tone="accent" />
              <Text style={styles.activeDate}>
                {formatSessionDate(activeSession.localDate)}
              </Text>
            </View>
            <Text style={styles.activeTitle}>
              {activeSession.title?.trim() || '今天的训练'}
            </Text>
            <Text style={styles.activeHint}>
              已记录的训练组都在本地，随时可以接着记。
            </Text>
            <Pressable
              onPress={() => router.push(`/workout/${activeSession.id}`)}
              accessibilityRole="button"
              accessibilityLabel="继续当前训练"
              style={({ pressed }) => [
                styles.resumeButton,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.resumeLabel}>继续训练 →</Text>
            </Pressable>
          </View>
        ) : null}

        <PrimaryButton
          label={activeSession ? '继续训练' : '开始空白训练'}
          loading={starting}
          onPress={() => void handleStart()}
          accessibilityLabel={activeSession ? '继续训练' : '开始空白训练'}
        />

        <View style={styles.section}>
          <SectionTitle>最近完成</SectionTitle>
          {recentSessions.length === 0 ? (
            <EmptyState
              title="还没有已完成的训练"
              body="完成第一次训练后，记录会出现在这里。"
            />
          ) : (
            <View style={styles.sessionList}>
              {recentSessions.map((session) => (
                <View key={session.id} style={styles.sessionCard}>
                  <View style={styles.sessionHeader}>
                    <Text style={styles.sessionDate}>
                      {formatSessionDate(session.localDate)}
                    </Text>
                    <Tag label="已完成" tone="done" />
                  </View>
                  <Text style={styles.sessionTitle} numberOfLines={1}>
                    {session.title?.trim() || '训练日志'}
                  </Text>
                  <Text style={styles.sessionMeta}>
                    {formatSessionDuration(session.startedAt, session.endedAt)}
                  </Text>
                </View>
              ))}
            </View>
          )}
        </View>

        <Text style={styles.footerNote}>
          断网、未登录也能完整记组；数据只保存在本机{dbOpenMs != null ? `（本地库 ${dbOpenMs}ms）` : ''}。
        </Text>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
  },
  loadingLabel: {
    fontSize: 14,
    color: colors.textMuted,
  },
  libraryButton: {
    minHeight: MIN_TOUCH_SIZE,
    minWidth: 72,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  libraryLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xxl,
    gap: spacing.lg,
  },
  activeCard: {
    padding: spacing.lg,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  activeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  activeDate: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textMuted,
  },
  activeTitle: {
    fontSize: 24,
    fontWeight: '800',
    color: colors.text,
  },
  activeHint: {
    fontSize: 14,
    lineHeight: 20,
    color: colors.textMuted,
  },
  resumeButton: {
    minHeight: MIN_TOUCH_SIZE,
    marginTop: spacing.xs,
    borderRadius: radius.md,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resumeLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.accent,
  },
  section: {
    gap: spacing.md,
  },
  sessionList: {
    gap: spacing.sm,
  },
  sessionCard: {
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.xs,
  },
  sessionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sessionDate: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
  },
  sessionTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.text,
  },
  sessionMeta: {
    fontSize: 13,
    color: colors.textMuted,
  },
  footerNote: {
    fontSize: 12,
    lineHeight: 18,
    color: colors.textFaint,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.6,
  },
});
