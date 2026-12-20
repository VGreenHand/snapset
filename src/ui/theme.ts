/**
 * 视觉令牌：所有界面只从这里取色值与间距，避免每个屏幕各写一套。
 * 术语见 GLOSSARY.md；这里只放样式，不放业务文案。
 */

export const colors = {
  background: '#F4F4F0',
  surface: '#FFFFFF',
  surfaceSubtle: '#F8F8F5',
  surfaceMuted: '#EDEDE7',
  border: '#E0E0D7',
  borderLight: '#ECECE5',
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
  md: 14,
  lg: 16,
  xl: 20,
  pill: 999,
} as const;

/** 柔和分层阴影（极简运动卡片风：用轻投影与留白代替重线框） */
export const shadows = {
  card: {
    shadowColor: '#161614',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  elevated: {
    shadowColor: '#161614',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 14,
    elevation: 4,
  },
  accentButton: {
    shadowColor: '#1F6F5C',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 10,
    elevation: 3,
  },
} as const;

/** 四级排版阶梯与等宽数字令牌 */
export const typography = {
  pageTitle: {
    fontSize: 26,
    lineHeight: 32,
    fontWeight: '800' as const,
    color: colors.text,
  },
  cardTitle: {
    fontSize: 19,
    lineHeight: 25,
    fontWeight: '800' as const,
    color: colors.text,
  },
  body: {
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '500' as const,
    color: colors.text,
  },
  caption: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600' as const,
    color: colors.textMuted,
  },
  metric: {
    fontSize: 22,
    fontWeight: '800' as const,
    fontVariant: ['tabular-nums'] as const,
    color: colors.text,
  },
} as const;

/** 单手拇指可达的最小命中区域，所有关键控件都不得低于它 */
export const MIN_TOUCH_SIZE = 44;
