import { StyleSheet, Text, View } from 'react-native';
import Body, {
  type ExtendedBodyPart,
  type Slug,
} from 'react-native-body-highlighter';

import type { MuscleGroup } from '../types/domain';
import { getMuscleColor, MUSCLE_COLOR_GROUPS } from './muscleColors';
import { colors, radius, spacing } from './theme';

export interface BodyMuscleMapProps {
  activeGroups: MuscleGroup[];
  groupDayCounts?: Partial<Record<MuscleGroup, number>>;
  title?: string;
  subtitle?: string;
}

const INACTIVE_FILL = '#E6E6DF';
const BODY_BORDER = '#CFCFC6';

type PrimaryMuscleGroup = Exclude<MuscleGroup, '全身'>;

interface MuscleSlugMapping {
  intensity: number;
  slugs: readonly Slug[];
}

/** 6 大具体肌群到人体部位 Slug 的精确映射；intensity 同时作为颜色数组下标（1..6） */
const MUSCLE_SLUG_MAP: Record<PrimaryMuscleGroup, MuscleSlugMapping> = {
  胸: { intensity: 1, slugs: ['chest'] },
  背: { intensity: 2, slugs: ['upper-back', 'trapezius', 'lower-back'] },
  肩: { intensity: 3, slugs: ['deltoids'] },
  腿: {
    intensity: 4,
    slugs: [
      'quadriceps',
      'hamstring',
      'gluteal',
      'calves',
      'adductors',
      'tibialis',
    ],
  },
  手臂: { intensity: 5, slugs: ['biceps', 'triceps', 'forearm'] },
  核心: { intensity: 6, slugs: ['abs', 'obliques'] },
};

const PRIMARY_GROUPS: readonly PrimaryMuscleGroup[] = [
  '胸',
  '背',
  '肩',
  '腿',
  '手臂',
  '核心',
];

/** colors 数组按 intensity 1..6 顺序与 6 大肌群主色一一对应 */
const BODY_COLORS: ReadonlyArray<string> = PRIMARY_GROUPS.map(
  (group) => getMuscleColor(group).text
);

function buildBodyData(activeGroups: readonly MuscleGroup[]): ExtendedBodyPart[] {
  const activeSet = new Set<MuscleGroup>(activeGroups);
  const wholeBodyActive = activeSet.has('全身');
  const data: ExtendedBodyPart[] = [];
  for (const group of PRIMARY_GROUPS) {
    if (!wholeBodyActive && !activeSet.has(group)) {
      continue;
    }
    const mapping = MUSCLE_SLUG_MAP[group];
    const color = getMuscleColor(group).text;
    for (const slug of mapping.slugs) {
      data.push({
        slug,
        color,
        intensity: mapping.intensity,
      });
    }
  }
  return data;
}

/**
 * 正面 + 背面人体肌肉部位分色高亮图与 7 大肌群图例胶囊。
 * 高亮肌群使用统一的肌群主色，未激活部位浅灰；图例与训练日历色块同色。
 */
export function BodyMuscleMap({
  activeGroups,
  groupDayCounts,
  title = '本月肌群分布',
  subtitle,
}: BodyMuscleMapProps) {
  const data = buildBodyData(activeGroups);

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.title}>{title}</Text>
        {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
      </View>

      <View style={styles.figuresRow}>
        <View style={styles.figureColumn}>
          <Text style={styles.figureLabel}>正面</Text>
          <Body
            data={data}
            colors={BODY_COLORS}
            side="front"
            scale={0.72}
            border={BODY_BORDER}
            defaultFill={INACTIVE_FILL}
          />
        </View>
        <View style={styles.figureColumn}>
          <Text style={styles.figureLabel}>背面</Text>
          <Body
            data={data}
            colors={BODY_COLORS}
            side="back"
            scale={0.72}
            border={BODY_BORDER}
            defaultFill={INACTIVE_FILL}
          />
        </View>
      </View>

      <View style={styles.legend}>
        {groupDayCounts ? (
          MUSCLE_COLOR_GROUPS.map((group) => {
            const token = getMuscleColor(group);
            const days = groupDayCounts[group] ?? 0;
            return (
              <View
                key={group}
                style={[
                  styles.legendPill,
                  { backgroundColor: token.bg, borderColor: token.border },
                ]}
              >
                <Text style={[styles.legendLabel, { color: token.text }]}>
                  {group} · {days}天
                </Text>
              </View>
            );
          })
        ) : activeGroups.length > 0 ? (
          activeGroups.map((group) => {
            const token = getMuscleColor(group);
            return (
              <View
                key={group}
                style={[
                  styles.legendPill,
                  { backgroundColor: token.bg, borderColor: token.border },
                ]}
              >
                <Text style={[styles.legendLabel, { color: token.text }]}>
                  {group}
                </Text>
              </View>
            );
          })
        ) : (
          <Text style={styles.emptyLegend}>当日暂无训练部位记录</Text>
        )}
      </View>
    </View>
  );
}

export default BodyMuscleMap;

const styles = StyleSheet.create({
  card: {
    padding: spacing.lg,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.md,
  },
  header: {
    gap: 4,
  },
  title: {
    fontSize: 19,
    lineHeight: 26,
    fontWeight: '800',
    color: colors.text,
  },
  subtitle: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    color: colors.textMuted,
  },
  figuresRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  figureColumn: {
    flex: 1,
    alignItems: 'center',
    gap: spacing.xs,
  },
  figureLabel: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '800',
    color: colors.textMuted,
  },
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    marginTop: spacing.xs,
  },
  legendPill: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  legendLabel: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  emptyLegend: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    color: colors.textMuted,
  },
});
