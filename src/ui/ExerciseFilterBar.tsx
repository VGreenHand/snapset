import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { colors, MIN_TOUCH_SIZE, radius, spacing } from './theme';
import { ChipRow } from './components';
import { MUSCLE_FILTERS, type MuscleFilter } from './format';

/** 搜索 + 7 大肌群筛选，动作库与「添加动作」弹层共用 */
export function ExerciseFilterBar({
  query,
  onQueryChange,
  muscleGroup,
  onMuscleGroupChange,
}: {
  query: string;
  onQueryChange: (query: string) => void;
  muscleGroup: MuscleFilter;
  onMuscleGroupChange: (muscleGroup: MuscleFilter) => void;
}) {
  return (
    <View style={styles.wrapper}>
      <View style={styles.searchBox}>
        <Text style={styles.searchGlyph}>⌕</Text>
        <TextInput
          value={query}
          onChangeText={onQueryChange}
          placeholder="搜索动作"
          placeholderTextColor={colors.textFaint}
          returnKeyType="search"
          autoCorrect={false}
          accessibilityLabel="搜索动作"
          style={styles.searchInput}
        />
        {query.length > 0 ? (
          <Pressable
            onPress={() => onQueryChange('')}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="清空搜索"
            style={styles.clearButton}
          >
            <Text style={styles.clearGlyph}>×</Text>
          </Pressable>
        ) : null}
      </View>
      <ChipRow
        options={MUSCLE_FILTERS}
        value={muscleGroup}
        onChange={onMuscleGroupChange}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
  },
  searchGlyph: {
    fontSize: 18,
    color: colors.textMuted,
    marginRight: spacing.sm,
  },
  searchInput: {
    flex: 1,
    minHeight: 46,
    paddingVertical: 0,
    fontSize: 16,
    color: colors.text,
  },
  clearButton: {
    width: MIN_TOUCH_SIZE,
    height: MIN_TOUCH_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearGlyph: {
    fontSize: 22,
    lineHeight: 24,
    color: colors.textMuted,
  },
});
