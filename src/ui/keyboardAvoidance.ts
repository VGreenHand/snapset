import { Dimensions, TextInput } from 'react-native';
import type { ScrollViewInstance } from 'react-native';

/** 页面上用于键盘避让的滚动容器引用 */
export interface ScrollViewRefLike {
  current: ScrollViewInstance | null;
}

/**
 * 把当前聚焦的输入框滚动到键盘上方可视区域的中上部。
 * `windowY` 为输入框在屏幕坐标系中的顶部位置；`offsetY` 为 ScrollView 当前滚动偏移。
 */
export function scrollFieldIntoView(input: {
  scrollRef: ScrollViewRefLike;
  offsetY: number;
  windowY: number | null | undefined;
  keyboardHeight: number;
  topRatio?: number;
}): void {
  const { scrollRef, offsetY, windowY, keyboardHeight } = input;
  if (windowY == null || !Number.isFinite(windowY)) {
    return;
  }
  const scroll = scrollRef.current;
  if (!scroll) {
    return;
  }
  const windowHeight = Dimensions.get('window').height;
  const visibleHeight = Math.max(240, windowHeight - keyboardHeight);
  const desiredTop = Math.max(96, visibleHeight * (input.topRatio ?? 0.3));
  const targetY = Math.max(0, offsetY + windowY - desiredTop);
  scroll.scrollTo({ y: targetY, animated: true });
}

/**
 * 查询当前聚焦输入框在屏幕中的顶部位置；平台 / 测试环境不支持时回调 null 安全兜底。
 */
export function measureCurrentlyFocusedInput(
  onMeasured: (windowY: number | null) => void
): void {
  try {
    const focused = TextInput.State.currentlyFocusedInput();
    if (focused && typeof focused.measureInWindow === 'function') {
      focused.measureInWindow((_x: number, y: number) => onMeasured(y));
      return;
    }
  } catch {
    // 无法查询焦点输入框时安全兜底
  }
  onMeasured(null);
}
