import { useMemo } from 'react';
import { useWindowDimensions } from 'react-native';

/**
 * 适老化屏幕自适应工具：
 * - 以 390dp 为基准宽度，缩放系数 scale = clamp(width / 390, 0.85, 1.15)；
 * - rs 用于尺寸 / 间距 / 圆角，rf 用于字号；
 * - isCompact 判定 320–360dp 窄屏（含 360dp），便于窄屏改为纵向弹性布局。
 * 纯函数部分不依赖 React Native 运行时，兼容 Jest 单测环境。
 */
export const RESPONSIVE_BASE_WIDTH = 390;
export const RESPONSIVE_MIN_SCALE = 0.85;
export const RESPONSIVE_MAX_SCALE = 1.15;
export const COMPACT_SCREEN_MAX_WIDTH = 360;

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

/** 以 390 为基准计算缩放系数；非法 / 非正宽度回退为 1，兼容测试环境 */
export function computeResponsiveScale(width: number): number {
  if (typeof width !== 'number' || !Number.isFinite(width) || width <= 0) {
    return 1;
  }
  return clamp(width / RESPONSIVE_BASE_WIDTH, RESPONSIVE_MIN_SCALE, RESPONSIVE_MAX_SCALE);
}

/** 窄屏判定：320–360dp（含 360dp）视为紧凑屏；非法宽度回退为非紧凑 */
export function isCompactWidth(width: number): boolean {
  if (typeof width !== 'number' || !Number.isFinite(width) || width <= 0) {
    return false;
  }
  return width <= COMPACT_SCREEN_MAX_WIDTH;
}

/** 尺寸缩放：四舍五入到整数像素 */
export function scaleSize(size: number, scale: number = 1): number {
  const safeScale = typeof scale === 'number' && Number.isFinite(scale) && scale > 0 ? scale : 1;
  return Math.round(size * safeScale);
}

/** 字号缩放：保留一位小数，避免多行累计偏差 */
export function scaleFont(size: number, scale: number = 1): number {
  const safeScale = typeof scale === 'number' && Number.isFinite(scale) && scale > 0 ? scale : 1;
  return Math.round(size * safeScale * 10) / 10;
}

/** 响应式尺寸（responsive size） */
export function rs(size: number, scale: number = 1): number {
  return scaleSize(size, scale);
}

/** 响应式字号（responsive font） */
export function rf(size: number, scale: number = 1): number {
  return scaleFont(size, scale);
}

export interface ResponsiveMetrics {
  width: number;
  scale: number;
  isCompact: boolean;
  rs: (size: number) => number;
  rf: (size: number) => number;
}

/** 按给定宽度生成一套响应式尺寸工具（纯函数，便于单测） */
export function getResponsiveMetrics(width: number): ResponsiveMetrics {
  const safeWidth =
    typeof width === 'number' && Number.isFinite(width) && width > 0
      ? width
      : RESPONSIVE_BASE_WIDTH;
  const scale = computeResponsiveScale(safeWidth);
  return {
    width: safeWidth,
    scale,
    isCompact: isCompactWidth(safeWidth),
    rs: (size: number) => scaleSize(size, scale),
    rf: (size: number) => scaleFont(size, scale),
  };
}

/** 基于 useWindowDimensions().width 的响应式 hook */
export function useResponsive(): ResponsiveMetrics {
  const { width } = useWindowDimensions();
  return useMemo(() => getResponsiveMetrics(width), [width]);
}
