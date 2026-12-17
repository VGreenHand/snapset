import type { MuscleGroup } from '../types/domain';

/**
 * 7 大肌群统一高对比色块令牌：浅底背景、深色主色、同色系描边与单字简称。
 * 训练日历、肌群图例与人体肌肉部位图共用同一套配色，避免各页面各写一套。
 */
export interface MuscleColorToken {
  bg: string;
  text: string;
  border: string;
  shortLabel: string;
}

export const MUSCLE_COLOR_TOKENS: Record<MuscleGroup, MuscleColorToken> = {
  胸: { bg: '#FDE8E4', text: '#B43B28', border: '#F2B9AF', shortLabel: '胸' },
  背: { bg: '#E4EFFB', text: '#1D5A9A', border: '#B4D1F2', shortLabel: '背' },
  肩: { bg: '#FEF2DC', text: '#A15C07', border: '#F2D299', shortLabel: '肩' },
  腿: { bg: '#E3F3EA', text: '#1B6E4A', border: '#A9DBBF', shortLabel: '腿' },
  手臂: { bg: '#EFE8FB', text: '#6134A8', border: '#CEB9F2', shortLabel: '臂' },
  核心: { bg: '#E0F4F4', text: '#146C73', border: '#A4DADA', shortLabel: '核' },
  全身: { bg: '#ECECE6', text: '#3E3E37', border: '#C8C8BE', shortLabel: '全' },
};

/** 7 大肌群固定顺序：训练日历色块、人体部位图与图例胶囊统一按此顺序渲染 */
export const MUSCLE_COLOR_GROUPS: readonly MuscleGroup[] = [
  '胸',
  '背',
  '肩',
  '腿',
  '手臂',
  '核心',
  '全身',
];

/** 运行时校验肌群名称，过滤统计聚合里的未知字符串 */
export function isMuscleGroup(value: string): value is MuscleGroup {
  return Object.prototype.hasOwnProperty.call(MUSCLE_COLOR_TOKENS, value);
}

/** 取肌群色块令牌；未知名称回落为「全身」中性令牌 */
export function getMuscleColor(group: MuscleGroup): MuscleColorToken {
  return MUSCLE_COLOR_TOKENS[group] ?? MUSCLE_COLOR_TOKENS['全身'];
}

/** 取肌群单字简称：胸 / 背 / 肩 / 腿 / 臂 / 核 / 全 */
export function getMuscleShortLabel(group: MuscleGroup): string {
  return getMuscleColor(group).shortLabel;
}
