import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';

import {
  importPlanTemplate,
  parseAndValidateTemplate,
  previewTemplateImport,
  type PlanTemplateFile,
  type TemplateImportPreview,
} from '../../db/repositories/templateShareRepo';
import { useWorkoutStore } from '../../store/workoutStore';
import { PrimaryButton, SecondaryButton, SheetModal } from '../components';
import { trackingTypeLabel } from '../format';
import { colors, radius, spacing } from '../theme';

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface ImportTemplateSheetProps {
  visible: boolean;
  onClose: () => void;
  onImported: (planId: string) => void;
}

/** 导入训练计划模板（选择文件 / 粘贴 JSON / 预览确认）底部弹层 */
export function ImportTemplateSheet({
  visible,
  onClose,
  onImported,
}: ImportTemplateSheetProps) {
  const [importStage, setImportStage] = useState<'input' | 'preview'>('input');
  const [importText, setImportText] = useState('');
  const [importTemplate, setImportTemplate] = useState<PlanTemplateFile | null>(null);
  const [importPreview, setImportPreview] = useState<TemplateImportPreview | null>(null);
  const [importPlanName, setImportPlanName] = useState('');
  const [importBusy, setImportBusy] = useState<
    'file' | 'parse' | 'clipboard' | 'confirm' | null
  >(null);
  const [importError, setImportError] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setImportStage('input');
      setImportText('');
      setImportTemplate(null);
      setImportPreview(null);
      setImportPlanName('');
      setImportBusy(null);
      setImportError(null);
    }
  }, [visible]);

  const applyTemplateText = async (text: string) => {
    const template = parseAndValidateTemplate(text);
    const preview = await previewTemplateImport(undefined, template);
    setImportTemplate(template);
    setImportPreview(preview);
    setImportPlanName(template.plan.name);
    setImportStage('preview');
  };

  const handlePickTemplateFile = async () => {
    if (importBusy != null) {
      return;
    }
    setImportBusy('file');
    setImportError(null);
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: ['application/json', 'text/plain', 'application/octet-stream'],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (picked.canceled || picked.assets.length === 0) {
        return;
      }
      const file = new File(picked.assets[0].uri);
      if (!file.exists) {
        throw new Error('无法读取所选模板文件，请重新选择。');
      }
      const text = await file.text();
      await applyTemplateText(text);
    } catch (error) {
      setImportError(describeError(error));
    } finally {
      setImportBusy(null);
    }
  };

  const handleParsePastedTemplate = async () => {
    if (importBusy != null) {
      return;
    }
    if (importText.trim().length === 0) {
      setImportError('请先粘贴训练计划模板 JSON 文本。');
      return;
    }
    setImportBusy('parse');
    setImportError(null);
    try {
      await applyTemplateText(importText);
    } catch (error) {
      setImportError(describeError(error));
    } finally {
      setImportBusy(null);
    }
  };

  const handlePasteFromClipboard = async () => {
    if (importBusy != null) {
      return;
    }
    setImportBusy('clipboard');
    setImportError(null);
    try {
      const text = await Clipboard.getStringAsync();
      if (text.trim().length === 0) {
        setImportError('剪贴板里没有可用的训练计划模板 JSON 文本。');
        return;
      }
      setImportText(text);
    } catch (error) {
      setImportError(describeError(error));
    } finally {
      setImportBusy(null);
    }
  };

  const handleConfirmTemplateImport = async () => {
    if (!importTemplate || importBusy != null) {
      return;
    }
    const name = importPlanName.trim();
    if (name.length === 0) {
      setImportError('请先填写训练计划名称。');
      return;
    }
    setImportBusy('confirm');
    setImportError(null);
    try {
      const newPlanId = await importPlanTemplate(undefined, importTemplate, name);
      useWorkoutStore.setState({ initialized: false });
      await useWorkoutStore.getState().bootstrap();
      onClose();
      onImported(newPlanId);
    } catch (error) {
      setImportError(describeError(error));
    } finally {
      setImportBusy(null);
    }
  };

  return (
    <SheetModal
      visible={visible}
      title={importStage === 'preview' ? '导入预览' : '导入训练计划模板'}
      onClose={() => {
        if (importBusy == null) {
          onClose();
        }
      }}
      footer={
        importStage === 'preview' ? (
          <View style={styles.formFooter}>
            <SecondaryButton
              label="返回"
              disabled={importBusy != null}
              onPress={() => {
                setImportError(null);
                setImportStage('input');
              }}
              style={styles.footerButton}
              accessibilityLabel="返回模板输入"
            />
            <PrimaryButton
              label="确认导入"
              loading={importBusy === 'confirm'}
              disabled={importBusy != null}
              onPress={() => void handleConfirmTemplateImport()}
              style={styles.footerButton}
              accessibilityLabel="确认导入训练计划模板"
            />
          </View>
        ) : (
          <PrimaryButton
            label="解析并预览"
            loading={importBusy === 'parse'}
            disabled={importBusy != null}
            onPress={() => void handleParsePastedTemplate()}
            accessibilityLabel="解析并预览训练计划模板"
          />
        )
      }
    >
      {importStage === 'preview' && importTemplate && importPreview ? (
        <ScrollView
          style={styles.importScroll}
          contentContainerStyle={styles.importPreviewContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          <Text style={styles.fieldLabel}>计划名称（可修改）</Text>
          <TextInput
            value={importPlanName}
            onChangeText={setImportPlanName}
            placeholder="训练计划名称"
            placeholderTextColor={colors.textFaint}
            maxLength={40}
            accessibilityLabel="导入后的训练计划名称"
            style={styles.input}
          />

          <Text style={[styles.fieldLabel, styles.fieldLabelSpaced]}>
            动作顺序清单（{importTemplate.plan.exercises.length} 个）
          </Text>
          <View style={styles.importExerciseList}>
            {importTemplate.plan.exercises.length === 0 ? (
              <Text style={styles.importEmptyText}>模板中没有动作条目</Text>
            ) : (
              importTemplate.plan.exercises.map((exercise, index) => (
                <View
                  key={`${exercise.name}-${index}`}
                  style={styles.importExerciseRow}
                >
                  <Text style={styles.importExerciseIndex}>{index + 1}.</Text>
                  <View style={styles.importExerciseText}>
                    <Text style={styles.importExerciseName}>{exercise.name}</Text>
                    <Text style={styles.importExerciseMeta}>
                      {exercise.muscle_group} ·{' '}
                      {trackingTypeLabel(exercise.tracking_type)}
                      {exercise.is_unilateral ? ' · 单侧' : ''}
                    </Text>
                  </View>
                </View>
              ))
            )}
          </View>

          <View style={styles.importSummaryCard}>
            <View style={styles.importSummaryRow}>
              <Text style={styles.importSummaryLabel}>将自动新建动作</Text>
              <Text style={styles.importSummaryValue}>
                {importPreview.newExercises.length} 个
              </Text>
            </View>
            {importPreview.newExercises.length > 0 ? (
              <Text style={styles.importSummaryDetail}>
                {importPreview.newExercises.map((item) => item.name).join('、')}
              </Text>
            ) : null}
            <View style={styles.importSummaryDivider} />
            <View style={styles.importSummaryRow}>
              <Text style={styles.importSummaryLabel}>训练周类型</Text>
              <Text style={styles.importSummaryValue}>
                {importTemplate.plan.week_types.length > 0
                  ? importTemplate.plan.week_types.map((item) => item.name).join(' / ')
                  : '未声明'}
              </Text>
            </View>
            <View style={styles.importSummaryRow}>
              <Text style={styles.importSummaryLabel}>将自动新建训练周类型</Text>
              <Text style={styles.importSummaryValue}>
                {importPreview.newWeekTypes.length} 个
              </Text>
            </View>
            {importPreview.newWeekTypes.length > 0 ? (
              <Text style={styles.importSummaryDetail}>
                {importPreview.newWeekTypes.map((item) => item.name).join('、')}
              </Text>
            ) : null}
            <Text style={styles.importSummaryNote}>
              已存在 {importPreview.existingExerciseCount} 个动作、
              {importPreview.existingWeekTypeCount} 个训练周类型将直接复用
            </Text>
          </View>

          {importError ? <Text style={styles.errorText}>{importError}</Text> : null}
        </ScrollView>
      ) : (
        <View style={styles.importInputBlock}>
          <Text style={styles.importHint}>
            选择导出的训练计划模板 .json 文件，或粘贴模板 JSON 文本。模板仅含动作清单与目标组次，不含任何重量。
          </Text>
          <PrimaryButton
            label="选择模板文件"
            loading={importBusy === 'file'}
            disabled={importBusy != null}
            onPress={() => void handlePickTemplateFile()}
            accessibilityLabel="选择模板文件"
          />
          <Text style={[styles.fieldLabel, styles.fieldLabelSpaced]}>
            或粘贴 JSON 文本
          </Text>
          <TextInput
            value={importText}
            onChangeText={setImportText}
            placeholder="在此粘贴训练计划模板 JSON 文本"
            placeholderTextColor={colors.textFaint}
            multiline
            textAlignVertical="top"
            accessibilityLabel="训练计划模板 JSON 文本"
            style={styles.importTextArea}
          />
          <SecondaryButton
            label="从剪贴板粘贴"
            loading={importBusy === 'clipboard'}
            disabled={importBusy != null}
            onPress={() => void handlePasteFromClipboard()}
            accessibilityLabel="从剪贴板粘贴模板 JSON 文本"
          />
          {importError ? <Text style={styles.errorText}>{importError}</Text> : null}
        </View>
      )}
    </SheetModal>
  );
}

const styles = StyleSheet.create({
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
  formFooter: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  footerButton: {
    flex: 1,
  },
  importInputBlock: {
    gap: spacing.sm,
  },
  importHint: {
    fontSize: 13,
    lineHeight: 19,
    color: colors.textMuted,
  },
  importTextArea: {
    minHeight: 140,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    fontSize: 13,
    lineHeight: 19,
    color: colors.text,
  },
  importScroll: {
    maxHeight: 480,
  },
  importPreviewContent: {
    gap: spacing.sm,
    paddingBottom: spacing.sm,
  },
  importExerciseList: {
    gap: spacing.sm,
  },
  importExerciseRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
  },
  importExerciseIndex: {
    minWidth: 22,
    fontSize: 14,
    fontWeight: '800',
    color: colors.accent,
    fontVariant: ['tabular-nums'],
  },
  importExerciseText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  importExerciseName: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text,
  },
  importExerciseMeta: {
    fontSize: 12,
    color: colors.textMuted,
  },
  importEmptyText: {
    fontSize: 13,
    color: colors.textMuted,
  },
  importSummaryCard: {
    marginTop: spacing.xs,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.xs,
  },
  importSummaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  importSummaryLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
  },
  importSummaryValue: {
    flexShrink: 1,
    fontSize: 13,
    fontWeight: '800',
    color: colors.text,
    textAlign: 'right',
  },
  importSummaryDetail: {
    fontSize: 12,
    lineHeight: 18,
    color: colors.textMuted,
  },
  importSummaryDivider: {
    height: 1,
    backgroundColor: colors.border,
    marginVertical: spacing.xs,
  },
  importSummaryNote: {
    marginTop: spacing.xs,
    fontSize: 12,
    lineHeight: 18,
    color: colors.textMuted,
  },
});
