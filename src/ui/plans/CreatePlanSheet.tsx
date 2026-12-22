import { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { PrimaryButton, SheetModal } from '../components';
import { colors, radius, spacing } from '../theme';

export interface CreatePlanSheetProps {
  visible: boolean;
  onClose: () => void;
  onCreate: (name: string, note: string | null) => Promise<string>;
  onCreated: (planId: string) => void;
}

/** 新建训练计划底部弹层 */
export function CreatePlanSheet({
  visible,
  onClose,
  onCreate,
  onCreated,
}: CreatePlanSheetProps) {
  const [newName, setNewName] = useState('');
  const [newNote, setNewNote] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setNewName('');
      setNewNote('');
      setCreateError(null);
    }
  }, [visible]);

  const handleCreatePlan = async () => {
    const name = newName.trim();
    if (name.length === 0) {
      setCreateError('请先填写训练计划名称。');
      return;
    }
    if (creating) {
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const note = newNote.trim();
      const planId = await onCreate(name, note.length > 0 ? note : null);
      onClose();
      onCreated(planId);
    } catch {
      setCreateError('新建训练计划失败，请稍后重试。');
    } finally {
      setCreating(false);
    }
  };

  return (
    <SheetModal
      visible={visible}
      title="新建训练计划"
      onClose={onClose}
      footer={
        <PrimaryButton
          label="创建"
          loading={creating}
          onPress={() => void handleCreatePlan()}
          accessibilityLabel="创建训练计划"
        />
      }
    >
      <View style={styles.sheetForm}>
        <Text style={styles.fieldLabel}>计划名称</Text>
        <TextInput
          value={newName}
          onChangeText={setNewName}
          placeholder="如：胸肩日"
          placeholderTextColor={colors.textFaint}
          maxLength={40}
          accessibilityLabel="训练计划名称"
          style={styles.input}
        />
        <Text style={[styles.fieldLabel, styles.fieldLabelSpaced]}>
          备注（可选）
        </Text>
        <TextInput
          value={newNote}
          onChangeText={setNewNote}
          placeholder="如：周一 / 周四"
          placeholderTextColor={colors.textFaint}
          maxLength={80}
          accessibilityLabel="训练计划备注"
          style={styles.input}
        />
        {createError ? <Text style={styles.errorText}>{createError}</Text> : null}
      </View>
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  sheetForm: {
    gap: spacing.sm,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
  },
  fieldLabelSpaced: {
    marginTop: spacing.xs,
  },
  input: {
    minHeight: 48,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    fontSize: 16,
    color: colors.text,
  },
  errorText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.danger,
  },
});
