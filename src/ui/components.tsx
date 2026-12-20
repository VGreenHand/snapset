import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type StyleProp,
  type TextInputInstance,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { useResponsive } from './responsive';
import { colors, MIN_TOUCH_SIZE, radius, shadows, spacing } from './theme';

/** 页面外壳：只处理顶部安全区，底部由各页固定条自行处理 */
export function Screen({
  children,
  style,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <SafeAreaView edges={['top']} style={[styles.screen, style]}>
      {children}
    </SafeAreaView>
  );
}

export function TopBar({
  title,
  subtitle,
  onBack,
  right,
}: {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  right?: ReactNode;
}) {
  return (
    <View style={styles.topBar}>
      {onBack ? (
        <Pressable
          onPress={onBack}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="返回"
          style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}
        >
          <Text style={styles.backGlyph}>←</Text>
        </Pressable>
      ) : null}
      <View style={styles.topBarText}>
        <Text style={styles.topBarTitle} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={styles.topBarSubtitle} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right ? <View style={styles.topBarRight}>{right}</View> : null}
    </View>
  );
}

interface ButtonProps {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

export function PrimaryButton({
  label,
  onPress,
  disabled = false,
  loading = false,
  style,
  accessibilityLabel,
}: ButtonProps) {
  const inactive = disabled || loading;
  return (
    <Pressable
      onPress={onPress}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: inactive, busy: loading }}
      style={({ pressed }) => [
        styles.primaryButton,
        inactive && styles.buttonInactive,
        pressed && !inactive && styles.primaryPressed,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={colors.surface} />
      ) : (
        <Text style={styles.primaryLabel}>{label}</Text>
      )}
    </Pressable>
  );
}

export function SecondaryButton({
  label,
  onPress,
  disabled = false,
  loading = false,
  style,
  accessibilityLabel,
}: ButtonProps) {
  const inactive = disabled || loading;
  return (
    <Pressable
      onPress={onPress}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: inactive, busy: loading }}
      style={({ pressed }) => [
        styles.secondaryButton,
        inactive && styles.buttonInactive,
        pressed && !inactive && styles.pressed,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={colors.text} />
      ) : (
        <Text style={styles.secondaryLabel}>{label}</Text>
      )}
    </Pressable>
  );
}

export function ChipRow<T extends string>({
  options,
  value,
  onChange,
}: {
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.chipRow}
      keyboardShouldPersistTaps="handled"
    >
      {options.map((option) => {
        const selected = option === value;
        return (
          <Pressable
            key={option}
            onPress={() => onChange(option)}
            hitSlop={4}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            accessibilityLabel={`筛选：${option}`}
            style={({ pressed }) => [
              styles.chip,
              selected && styles.chipSelected,
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.chipLabel, selected && styles.chipLabelSelected]}>
              {option}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export function Tag({
  label,
  tone = 'neutral',
}: {
  label: string;
  tone?: 'neutral' | 'accent' | 'warmup' | 'done';
}) {
  return (
    <View
      style={[
        styles.tag,
        tone === 'accent' && styles.tagAccent,
        tone === 'warmup' && styles.tagWarmup,
        tone === 'done' && styles.tagDone,
      ]}
    >
      <Text
        style={[
          styles.tagLabel,
          tone === 'accent' && styles.tagLabelAccent,
          tone === 'warmup' && styles.tagLabelWarmup,
          tone === 'done' && styles.tagLabelDone,
        ]}
        numberOfLines={1}
        maxFontSizeMultiplier={1.2}
      >
        {label}
      </Text>
    </View>
  );
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <View style={styles.sectionTitleRow}>
      <Text style={styles.sectionTitle}>{children}</Text>
      {right}
    </View>
  );
}

export function StatBlock({
  label,
  value,
  unit,
}: {
  label: string;
  value: string;
  unit?: string;
}) {
  return (
    <View style={styles.statBlock}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue}>
        {value}
        {unit ? <Text style={styles.statUnit}> {unit}</Text> : null}
      </Text>
    </View>
  );
}

export function EmptyState({
  title,
  body,
  action,
}: {
  title: string;
  body?: string;
  action?: ReactNode;
}) {
  return (
    <View style={styles.emptyState}>
      <Text style={styles.emptyTitle}>{title}</Text>
      {body ? <Text style={styles.emptyBody}>{body}</Text> : null}
      {action ? <View style={styles.emptyAction}>{action}</View> : null}
    </View>
  );
}

/** 底部弹层：统一处理遮罩、关闭、键盘与底部安全区 */
export function SheetModal({
  visible,
  title,
  onClose,
  children,
  footer,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const [androidKeyboardHeight, setAndroidKeyboardHeight] = useState(0);

  useEffect(() => {
    if (Platform.OS !== 'android') {
      return;
    }
    if (!visible) {
      setAndroidKeyboardHeight(0);
      return;
    }
    const showSubscription = Keyboard.addListener('keyboardDidShow', (event) => {
      setAndroidKeyboardHeight(Math.max(0, event.endCoordinates.height));
    });
    const hideSubscription = Keyboard.addListener('keyboardDidHide', () => {
      setAndroidKeyboardHeight(0);
    });
    return () => {
      showSubscription.remove();
      hideSubscription.remove();
    };
  }, [visible]);

  const androidSheetMaxHeight =
    Platform.OS === 'android'
      ? Math.max(
          240,
          Math.floor((windowHeight - androidKeyboardHeight - insets.top) * 0.9)
        )
      : undefined;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.sheetRoot}
      >
        <Pressable
          style={styles.sheetBackdrop}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="关闭弹层"
        />
        <View
          style={[
            styles.sheet,
            {
              paddingBottom:
                androidKeyboardHeight > 0
                  ? spacing.md
                  : Math.max(insets.bottom, spacing.lg),
            },
            androidKeyboardHeight > 0 && { marginBottom: androidKeyboardHeight },
            androidSheetMaxHeight != null && { maxHeight: androidSheetMaxHeight },
          ]}
        >
          <View style={styles.sheetHandle} />
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle}>{title}</Text>
            <Pressable
              onPress={onClose}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="关闭"
              style={({ pressed }) => [styles.sheetClose, pressed && styles.pressed]}
            >
              <Text style={styles.sheetCloseGlyph}>×</Text>
            </Pressable>
          </View>
          {children}
          {footer ? <View style={styles.sheetFooter}>{footer}</View> : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/**
 * 数字输入：输入过程中保留用户原文（允许「12.」「0.」），失焦后按外部值回填；
 * 外部步进改变数值时（未聚焦）同步刷新。
 */
export function NumberField({
  value,
  onValueChange,
  placeholder,
  suffix,
  accessibilityLabel,
  integerOnly = false,
  style,
  inputStyle,
  testID,
  onFocus,
}: {
  value: number | null;
  onValueChange: (value: number | null) => void;
  placeholder?: string;
  suffix?: string;
  accessibilityLabel?: string;
  /** 仅接受整数：使用 number-pad 并过滤小数输入 */
  integerOnly?: boolean;
  style?: StyleProp<ViewStyle>;
  inputStyle?: StyleProp<TextStyle>;
  testID?: string;
  /** 获得焦点时回调输入框在屏幕坐标系中的顶部位置，供页面平滑滚动避让键盘 */
  onFocus?: (windowY: number | null) => void;
}) {
  const [focused, setFocused] = useState(false);
  const focusedRef = useRef(false);
  const inputRef = useRef<TextInputInstance>(null);
  const [draft, setDraft] = useState(value == null ? '' : String(value));
  const valueRef = useRef(value);
  valueRef.current = value;

  useEffect(() => {
    if (!focusedRef.current) {
      setDraft(value == null ? '' : String(value));
    }
  }, [value]);

  return (
    <View style={[styles.numberField, focused && styles.numberFieldFocused, style]}>
      <TextInput
        ref={inputRef}
        testID={testID}
        value={draft}
        onChangeText={(text) => {
          const cleaned = integerOnly
            ? text.replace(/[^\d]/g, '')
            : text.replace(',', '.').replace(/[^\d.]/g, '');
          setDraft(cleaned);
          if (cleaned.trim() === '') {
            onValueChange(null);
            return;
          }
          const parsed = Number(cleaned);
          onValueChange(Number.isFinite(parsed) ? parsed : null);
        }}
        onFocus={() => {
          focusedRef.current = true;
          setFocused(true);
          if (onFocus) {
            const input = inputRef.current;
            if (input && typeof input.measureInWindow === 'function') {
              input.measureInWindow((_x: number, y: number) => onFocus(y));
            } else {
              onFocus(null);
            }
          }
        }}
        onBlur={() => {
          focusedRef.current = false;
          setFocused(false);
          // 失焦后强制对齐到最新外部值（如整数四舍五入结果 / 切换训练周类型后的新目标）
          const latest = valueRef.current;
          setDraft(latest == null ? '' : String(latest));
        }}
        keyboardType={integerOnly ? 'number-pad' : 'decimal-pad'}
        inputMode={integerOnly ? 'numeric' : 'decimal'}
        selectTextOnFocus
        placeholder={placeholder}
        placeholderTextColor={colors.textFaint}
        accessibilityLabel={accessibilityLabel}
        maxFontSizeMultiplier={1.2}
        style={[styles.numberInput, inputStyle]}
      />
      {suffix ? (
        <Text
          style={styles.numberSuffix}
          numberOfLines={1}
          maxFontSizeMultiplier={1.2}
        >
          {suffix}
        </Text>
      ) : null}
    </View>
  );
}

export interface StepperStep {
  /** 按钮上显示的增量，如「+2.5」 */
  label: string;
  delta: number;
  accessibilityLabel: string;
}

/** 把输入原文规范成最多一个小数点的数字草稿（保留前导负号便于下限拦截） */
function normalizeStepperDraft(text: string): string {
  const replaced = text.replace(',', '.').replace(/[^\d.-]/g, '');
  const negative = replaced.startsWith('-');
  const unsigned = replaced.replace(/-/g, '');
  const firstDot = unsigned.indexOf('.');
  const clean =
    firstDot < 0
      ? unsigned
      : unsigned.slice(0, firstDot + 1) + unsigned.slice(firstDot + 1).replace(/\./g, '');
  return negative ? `-${clean}` : clean;
}

/**
 * 左右各两个步进按钮，拇指可直接触达；按钮命中区固定 ≥ 44。
 * 传入 `onValueChange` 时中间数值改为可直接键盘输入（支持整数 / 小数，下限 0），
 * 未传时保持只读文案显示（如计时动作的 mm:ss）。
 */
export function Stepper({
  valueLabel,
  steps,
  onStep,
  value,
  onValueChange,
  accessibilityLabel,
}: {
  valueLabel?: string;
  steps: readonly StepperStep[];
  onStep: (delta: number) => void;
  value?: number | null;
  onValueChange?: (value: number) => void;
  accessibilityLabel?: string;
}) {
  const editable = typeof onValueChange === 'function';
  const [focused, setFocused] = useState(false);
  const focusedRef = useRef(false);
  const inputRef = useRef<TextInputInstance>(null);
  const [draft, setDraft] = useState(value == null ? '0' : String(value));
  const { rf } = useResponsive();

  useEffect(() => {
    if (!focusedRef.current) {
      setDraft(value == null ? '0' : String(value));
    }
  }, [value]);

  const handleStep = (delta: number) => {
    // 点步进按钮前先提交输入框草稿，避免键盘仍聚焦时显示值与实际值脱节
    if (editable) {
      inputRef.current?.blur();
    }
    onStep(delta);
  };

  const commitDraft = (text: string) => {
    if (!onValueChange) {
      return;
    }
    const normalized = normalizeStepperDraft(text);
    if (normalized === '' || normalized === '.' || normalized === '-') {
      onValueChange(0);
      return;
    }
    const parsed = Number(normalized);
    onValueChange(Number.isFinite(parsed) ? Math.max(0, parsed) : 0);
  };

  const before = steps.slice(0, 2);
  const after = steps.slice(2);
  return (
    <View style={styles.stepper}>
      {before.map((step) => (
        <Pressable
          key={step.label}
          onPress={() => handleStep(step.delta)}
          accessibilityRole="button"
          accessibilityLabel={step.accessibilityLabel}
          style={({ pressed }) => [styles.stepButton, pressed && styles.stepButtonPressed]}
        >
          <Text
            style={[styles.stepButtonLabel, { fontSize: rf(14) }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.7}
            maxFontSizeMultiplier={1.2}
          >
            {step.label}
          </Text>
        </Pressable>
      ))}
      <View style={styles.stepValue}>
        {editable ? (
          <TextInput
            ref={inputRef}
            value={draft}
            onChangeText={(text) => {
              const cleaned = normalizeStepperDraft(text);
              setDraft(cleaned);
              commitDraft(cleaned);
            }}
            onFocus={() => {
              focusedRef.current = true;
              setFocused(true);
            }}
            onBlur={() => {
              focusedRef.current = false;
              setFocused(false);
              const normalized = normalizeStepperDraft(draft);
              const parsed = Number(normalized);
              const safe =
                normalized === '' ||
                normalized === '.' ||
                normalized === '-' ||
                !Number.isFinite(parsed)
                  ? 0
                  : Math.max(0, parsed);
              setDraft(String(safe));
              onValueChange?.(safe);
            }}
            keyboardType="decimal-pad"
            inputMode="decimal"
            selectTextOnFocus
            accessibilityLabel={accessibilityLabel}
            maxFontSizeMultiplier={1.2}
            style={[
              styles.stepValueInput,
              { fontSize: rf(16) },
              focused && styles.stepValueInputFocused,
            ]}
          />
        ) : (
          <Text
            style={[styles.stepValueLabel, { fontSize: rf(16) }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.7}
            maxFontSizeMultiplier={1.2}
          >
            {valueLabel}
          </Text>
        )}
      </View>
      {after.map((step) => (
        <Pressable
          key={step.label}
          onPress={() => handleStep(step.delta)}
          accessibilityRole="button"
          accessibilityLabel={step.accessibilityLabel}
          style={({ pressed }) => [styles.stepButton, pressed && styles.stepButtonPressed]}
        >
          <Text
            style={[styles.stepButtonLabel, { fontSize: rf(14) }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.7}
            maxFontSizeMultiplier={1.2}
          >
            {step.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    minHeight: 56,
    gap: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderLight,
    backgroundColor: colors.background,
  },
  backButton: {
    width: 48,
    height: 48,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceMuted,
  },
  backGlyph: {
    fontSize: 22,
    lineHeight: 26,
    color: colors.text,
  },
  topBarText: {
    flex: 1,
    minWidth: 0,
  },
  topBarTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.text,
  },
  topBarSubtitle: {
    marginTop: 2,
    fontSize: 13,
    color: colors.textMuted,
  },
  topBarRight: {
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.6,
  },
  primaryButton: {
    minHeight: 56,
    borderRadius: radius.md,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    ...shadows.accentButton,
  },
  primaryPressed: {
    backgroundColor: colors.accentPressed,
    transform: [{ scale: 0.985 }],
  },
  primaryLabel: {
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: 0.2,
    color: colors.surface,
  },
  secondaryButton: {
    minHeight: 52,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  secondaryLabel: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.text,
  },
  buttonInactive: {
    opacity: 0.45,
  },
  chipRow: {
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  chip: {
    minHeight: 48,
    minWidth: 52,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipSelected: {
    backgroundColor: colors.text,
    borderColor: colors.text,
  },
  chipLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textMuted,
  },
  chipLabelSelected: {
    color: colors.surface,
  },
  tag: {
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
  },
  tagAccent: {
    backgroundColor: colors.accentSoft,
  },
  tagWarmup: {
    backgroundColor: colors.warmupSoft,
  },
  tagDone: {
    backgroundColor: colors.doneSoft,
  },
  tagLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textMuted,
  },
  tagLabelAccent: {
    color: colors.accent,
  },
  tagLabelWarmup: {
    color: colors.warmup,
  },
  tagLabelDone: {
    color: colors.done,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.text,
  },
  statBlock: {
    flex: 1,
  },
  statLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textMuted,
    letterSpacing: 0.4,
  },
  statValue: {
    marginTop: 2,
    fontSize: 22,
    fontWeight: '800',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  statUnit: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textMuted,
  },
  emptyState: {
    alignItems: 'center',
    paddingVertical: spacing.xxl,
    paddingHorizontal: spacing.xl,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
    textAlign: 'center',
  },
  emptyBody: {
    marginTop: spacing.sm,
    fontSize: 14,
    lineHeight: 20,
    color: colors.textMuted,
    textAlign: 'center',
  },
  emptyAction: {
    marginTop: spacing.lg,
    alignSelf: 'stretch',
  },
  sheetRoot: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheetBackdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: colors.overlay,
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    maxHeight: '90%',
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 44,
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.border,
    marginBottom: spacing.sm,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: spacing.md,
  },
  sheetTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.text,
  },
  sheetClose: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
  },
  sheetCloseGlyph: {
    fontSize: 22,
    lineHeight: 24,
    color: colors.textMuted,
  },
  sheetFooter: {
    paddingTop: spacing.md,
  },
  numberField: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: MIN_TOUCH_SIZE,
    minWidth: 68,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
  },
  numberFieldFocused: {
    borderColor: colors.accent,
  },
  numberInput: {
    flex: 1,
    minHeight: MIN_TOUCH_SIZE - 2,
    paddingVertical: 0,
    fontSize: 17,
    fontWeight: '600',
    color: colors.text,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  numberSuffix: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textMuted,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  stepButton: {
    flex: 1,
    minWidth: 0,
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.xs,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepButtonPressed: {
    backgroundColor: colors.border,
  },
  stepButtonLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  stepValue: {
    flex: 1,
    minWidth: 0,
    height: MIN_TOUCH_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
  },
  stepValueLabel: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  stepValueInput: {
    width: '100%',
    minWidth: 0,
    minHeight: MIN_TOUCH_SIZE - 2,
    paddingVertical: 0,
    paddingHorizontal: spacing.xs,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  stepValueInputFocused: {
    borderColor: colors.accent,
  },
});
