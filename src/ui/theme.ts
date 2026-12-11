/**
 * 视觉令牌：所有界面只从这里取色值与间距，避免每个屏幕各写一套。
 * 术语见 GLOSSARY.md；这里只放样式，不放业务文案。
 */

export const colors = {
  background: '#F4F4F0',
  surface: '#FFFFFF',
  surfaceMuted: '#EDEDE7',
  border: '#E0E0D7',
  borderStrong: '#C9C9BE',
  text: '#161614',
  textMuted: '#6E6E64',
  textFaint: '#9A9A90',
  accent: '#1F6F5C',
  accentPressed: '#185848',
  accentSoft: '#E3F0EA',
  warmup: '#A66A14',
  warmupSoft: '#FAF0DD',
  warmupBorder: '#E7CFA1',
  done: '#2C7A57',
  doneSoft: '#E6F3EC',
  danger: '#B4472F',
  dangerSoft: '#F8E8E3',
  rest: '#161614',
  restMuted: '#C9C9C0',
  overlay: 'rgba(16, 16, 14, 0.42)',
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 28,
} as const;

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 22,
  pill: 999,
} as const;

/** 单手拇指可达的最小命中区域，所有关键控件都不得低于它 */
export const MIN_TOUCH_SIZE = 44;
