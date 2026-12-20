import { Dimensions, TextInput } from 'react-native';
import type { ScrollViewInstance } from 'react-native';

/** 页面上用于键盘避让的滚动容器引用 */
export interface ScrollViewRefLike {
  current: ScrollViewInstance | null;
}

/**
 * 把当前聚焦的输入框滚动到键盘上方可视区域内（自适应不同屏幕尺寸与 adjustResize）。
 * `windowY` 为输入框在屏幕坐标系中的顶部位置；`offsetY` 为 ScrollView 当前滚动偏移。
 */
export function scrollFieldIntoView(input: {
  scrollRef: ScrollViewRefLike;
  offsetY: number;
  windowY: number | null | undefined;
  keyboardHeight: number;
  topRatio?: number;
  inputHeight?: number;
}): void {
  const { scrollRef, offsetY, windowY, keyboardHeight } = input;
  if (windowY == null || !Number.isFinite(windowY)) {
    return;
  }
  const scroll = scrollRef.current;
  if (!scroll) {
    return;
  }

  const inputHeight = input.inputHeight ?? 48;
  const topRatio = input.topRatio ?? 0.25;
  const screenHeight = Dimensions.get('window').height;

  const performScroll = (scrollTop: number, scrollHeight: number) => {
    const safeScrollTop = Number.isFinite(scrollTop) ? Math.max(0, scrollTop) : 0;
    const safeScrollHeight =
      Number.isFinite(scrollHeight) && scrollHeight > 0
        ? scrollHeight
        : Math.max(240, screenHeight - safeScrollTop);
    const scrollBottom = safeScrollTop + safeScrollHeight;
    // 同时受 ScrollView 底部与键盘顶部约束，天然兼容 adjustResize 避免双减键盘高度
    const keyboardTop =
      keyboardHeight > 0
        ? Math.min(scrollBottom, screenHeight - keyboardHeight)
        : scrollBottom;
    const visibleTop = safeScrollTop + 12;
    const visibleBottom = Math.max(visibleTop + Math.max(72, inputHeight + 16), keyboardTop - 16);

    // 输入框已完整位于可视区内时不再滚动，避免无意义抖动
    if (windowY >= visibleTop && windowY + inputHeight <= visibleBottom) {
      return;
    }

    const desiredTop =
      visibleTop + Math.min(48, (visibleBottom - visibleTop) * topRatio);
    const delta = windowY - desiredTop;
    const targetY = Math.max(0, offsetY + delta);
    scroll.scrollTo({ y: targetY, animated: true });
  };

  try {
    const measurable = scroll as unknown as {
      measureInWindow?: (
        callback: (x: number, y: number, width: number, height: number) => void
      ) => void;
    };
    if (typeof measurable.measureInWindow === 'function') {
      measurable.measureInWindow((_x, y, _width, height) => {
        performScroll(y, height);
      });
      return;
    }
  } catch {
    // 平台或测试环境不支持 measureInWindow 时回退至窗口估算
  }

  performScroll(0, screenHeight);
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
