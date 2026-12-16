import { useId, useMemo, useState } from 'react';
import {
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native';
import Svg, {
  Circle,
  Defs,
  G,
  Line,
  LinearGradient,
  Path,
  Stop,
  Text as SvgText,
} from 'react-native-svg';

import { EmptyState } from './components';
import { formatKg } from './format';
import { colors, radius, spacing } from './theme';

/** 折线图数据点：label 为 X 轴标签（通常为本地日期 YYYY-MM-DD），value 为 Y 轴数值 */
export interface LineChartPoint {
  label: string;
  value: number;
}

export interface LineChartProps {
  points: readonly LineChartPoint[];
  /** 受控的选中数据点下标（对应传入 points 的下标） */
  selectedIndex?: number | null;
  onSelectPoint?: (index: number) => void;
  /** 数值展示（用于图内选中点 / 单点标签） */
  formatValue?: (value: number) => string;
  /** Y 轴刻度展示，默认使用 formatKg */
  formatYAxis?: (value: number) => string;
  /** X 轴日期标签展示，默认把 YYYY-MM-DD 缩成 MM/DD */
  formatLabel?: (label: string) => string;
  height?: number;
  emptyTitle?: string;
  emptyBody?: string;
  singlePointNote?: string;
}

function defaultFormatLabel(label: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(label);
  if (!match) {
    return label;
  }
  return `${match[2]}/${match[3]}`;
}

function roundCoord(value: number): number {
  return Math.round(value * 100) / 100;
}

function pickLabelIndices(count: number): number[] {
  if (count <= 4) {
    return Array.from({ length: count }, (_, index) => index);
  }
  const last = count - 1;
  return Array.from(
    new Set([
      0,
      Math.round(last / 3),
      Math.round((last * 2) / 3),
      last,
    ])
  );
}

/**
 * 极简折线图：主题绿折线 + 淡绿渐变面积填充 + 可点击圆点高亮。
 * 数据点不足 2 个时：0 个展示空态，1 个展示居中单点；所有坐标先做有限值校验，绝不产生 NaN。
 */
export function LineChart({
  points,
  selectedIndex = null,
  onSelectPoint,
  formatValue = formatKg,
  formatYAxis = formatKg,
  formatLabel = defaultFormatLabel,
  height = 220,
  emptyTitle = '暂无趋势数据',
  emptyBody = '完成正式组后，这里会出现折线图。',
  singlePointNote = '仅 1 个数据点',
}: LineChartProps) {
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const { width: windowWidth } = useWindowDimensions();
  const rawId = useId();
  const gradientId = useMemo(() => {
    const safe = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
    return `line-chart-area-${safe.length > 0 ? safe : 'gradient'}`;
  }, [rawId]);

  // 保留传入下标，过滤掉非有限数值（null / NaN / Infinity）以免后续坐标计算出现 NaN
  const valid = useMemo(
    () =>
      points
        .map((point, index) => ({ point, index }))
        .filter((entry) => Number.isFinite(entry.point.value)),
    [points]
  );

  const chartWidth = Math.max(
    measuredWidth > 0 ? measuredWidth : windowWidth - 64,
    240
  );
  const chartHeight = Math.max(height, 150);

  const handleLayout = (event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth > 0 && Math.abs(nextWidth - measuredWidth) > 1) {
      setMeasuredWidth(nextWidth);
    }
  };

  if (valid.length === 0) {
    return (
      <View style={styles.wrapper} onLayout={handleLayout}>
        <EmptyState title={emptyTitle} body={emptyBody} />
      </View>
    );
  }

  const rawValues = valid.map((entry) => entry.point.value);
  const rawMin = Math.min(...rawValues);
  const rawMax = Math.max(...rawValues);
  let min = rawMin;
  let max = rawMax;
  if (min === max) {
    const pad = min === 0 ? 1 : Math.abs(min) * 0.1;
    min = rawMin - pad;
    max = rawMax + pad;
  } else {
    const pad = (rawMax - rawMin) * 0.15;
    min = rawMin - pad;
    max = rawMax + pad;
  }
  if (rawMin >= 0 && min < 0) {
    min = 0;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) {
    max = min + 1;
  }
  const span = max - min;

  const padLeft = 56;
  const padRight = 14;
  const padTop = 28;
  const padBottom = 28;
  const plotWidth = Math.max(chartWidth - padLeft - padRight, 1);
  const plotHeight = Math.max(chartHeight - padTop - padBottom, 1);
  const baseY = padTop + plotHeight;

  const xFor = (position: number): number => {
    if (valid.length === 1) {
      return padLeft + plotWidth / 2;
    }
    return padLeft + (position / (valid.length - 1)) * plotWidth;
  };
  const yFor = (value: number): number => {
    const ratio = (max - value) / span;
    const y = padTop + Math.min(Math.max(ratio, 0), 1) * plotHeight;
    return Number.isFinite(y) ? y : padTop + plotHeight / 2;
  };

  const selectedPos =
    selectedIndex == null
      ? -1
      : valid.findIndex((entry) => entry.index === selectedIndex);
  const selectedEntry = selectedPos >= 0 ? valid[selectedPos] : null;

  const linePath =
    valid.length >= 2
      ? valid
          .map((entry, position) => {
            const command = position === 0 ? 'M' : 'L';
            return `${command} ${roundCoord(xFor(position))} ${roundCoord(
              yFor(entry.point.value)
            )}`;
          })
          .join(' ')
      : '';
  const areaPath =
    valid.length >= 2
      ? `${linePath} L ${roundCoord(xFor(valid.length - 1))} ${roundCoord(
          baseY
        )} L ${roundCoord(xFor(0))} ${roundCoord(baseY)} Z`
      : '';

  const ticks = [max, min + span / 2, min];
  const labelIndices = pickLabelIndices(valid.length);

  return (
    <View style={styles.wrapper} onLayout={handleLayout}>
      <Svg width={chartWidth} height={chartHeight}>
        <Defs>
          <LinearGradient
            id={gradientId}
            x1="0"
            y1="0"
            x2="0"
            y2="1"
          >
            <Stop offset="0" stopColor={colors.accent} stopOpacity="0.26" />
            <Stop offset="1" stopColor={colors.accent} stopOpacity="0" />
          </LinearGradient>
        </Defs>

        {ticks.map((tick, index) => {
          const y = yFor(tick);
          return (
            <G key={`tick-${index}`}>
              <Line
                x1={padLeft}
                y1={y}
                x2={padLeft + plotWidth}
                y2={y}
                stroke={index === ticks.length - 1 ? colors.borderStrong : colors.border}
                strokeWidth={1}
                strokeDasharray={index === ticks.length - 1 ? undefined : '3 4'}
              />
              <SvgText
                x={padLeft - 6}
                y={y + 3}
                fontSize={10}
                fill={colors.textFaint}
                textAnchor="end"
              >
                {formatYAxis(Number.isFinite(tick) ? tick : 0)}
              </SvgText>
            </G>
          );
        })}

        {selectedEntry ? (
          <Line
            x1={xFor(selectedPos)}
            y1={yFor(selectedEntry.point.value)}
            x2={xFor(selectedPos)}
            y2={baseY}
            stroke={colors.accent}
            strokeOpacity={0.28}
            strokeWidth={1}
            strokeDasharray="3 3"
          />
        ) : null}

        {areaPath.length > 0 ? <Path d={areaPath} fill={`url(#${gradientId})`} /> : null}
        {linePath.length > 0 ? (
          <Path
            d={linePath}
            stroke={colors.accent}
            strokeWidth={2.5}
            strokeLinejoin="round"
            strokeLinecap="round"
            fill="none"
          />
        ) : null}

        {labelIndices.map((position) => {
          const x = xFor(position);
          const anchor =
            valid.length === 1
              ? 'middle'
              : position === 0
                ? 'start'
                : position === valid.length - 1
                  ? 'end'
                  : 'middle';
          return (
            <SvgText
              key={`x-label-${position}`}
              x={x}
              y={baseY + 18}
              fontSize={10}
              fill={colors.textFaint}
              textAnchor={anchor}
            >
              {formatLabel(valid[position].point.label)}
            </SvgText>
          );
        })}

        {valid.map((entry, position) => {
          const cx = xFor(position);
          const cy = yFor(entry.point.value);
          const isSelected = entry.index === selectedIndex;
          const handlePress = () => {
            onSelectPoint?.(entry.index);
          };
          return (
            <G key={`point-${entry.index}`}>
              {isSelected ? (
                <Circle cx={cx} cy={cy} r={9} fill={colors.accentSoft} />
              ) : null}
              <Circle
                cx={cx}
                cy={cy}
                r={isSelected ? 5 : 3.5}
                fill={isSelected ? colors.accent : colors.surface}
                stroke={colors.accent}
                strokeWidth={2}
                onPress={handlePress}
              />
              <Circle
                cx={cx}
                cy={cy}
                r={18}
                fill={colors.accent}
                fillOpacity={0.01}
                onPress={handlePress}
              />
            </G>
          );
        })}

        {selectedEntry ? (
          <SvgText
            x={xFor(selectedPos)}
            y={Math.max(yFor(selectedEntry.point.value) - 12, 12)}
            fontSize={11}
            fontWeight="700"
            fill={colors.accent}
            textAnchor={
              valid.length === 1
                ? 'middle'
                : selectedPos === 0
                  ? 'start'
                  : selectedPos === valid.length - 1
                    ? 'end'
                    : 'middle'
            }
          >
            {formatValue(selectedEntry.point.value)}
          </SvgText>
        ) : valid.length === 1 ? (
          <SvgText
            x={xFor(0)}
            y={Math.max(yFor(valid[0].point.value) - 12, 12)}
            fontSize={11}
            fontWeight="700"
            fill={colors.accent}
            textAnchor="middle"
          >
            {formatValue(valid[0].point.value)}
          </SvgText>
        ) : null}
      </Svg>

      {valid.length === 1 ? (
        <Text style={styles.singleNote}>{singlePointNote}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    width: '100%',
    borderRadius: radius.lg,
    overflow: 'hidden',
  },
  singleNote: {
    marginTop: spacing.xs,
    fontSize: 12,
    color: colors.textFaint,
    textAlign: 'center',
  },
});
