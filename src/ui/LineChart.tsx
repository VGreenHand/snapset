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

/**
 * 多系列折线图数据点：`xIndex` 对应共享横轴 `xLabels` 的下标；
 * 同一 `xIndex` 下允许出现不同系列的多个点（同日不同训练周类型分别成点）。
 */
export interface LineChartSeriesPoint {
  xIndex: number;
  value: number;
  /** 点击 / 选中该点时的展示标签，默认回落到 `xLabels[xIndex]` 或 `chartIndex` */
  label?: string;
  /** 所属训练周类型名称（多系列时用于选中提示） */
  weekTypeName?: string;
  /** 展示用附加信息（如当日正式组数），可选 */
  detail?: string;
}

export interface LineChartSeries {
  /** 系列唯一键（如训练周类型 key）；缺省时按下标生成 */
  key?: string;
  /** 系列名称（如「力量周」），多系列时用于选中提示 */
  name?: string;
  /** 系列颜色；缺省时回落到主题主色 */
  color?: string;
  points: readonly LineChartSeriesPoint[];
}

export interface LineChartProps {
  /** 兼容旧入参：单系列点列表（与 series 二选一） */
  points?: readonly LineChartPoint[];
  /** 多系列入参：每个系列独立绘制一条折线 / 圆点，绝不跨系列连线 */
  series?: readonly LineChartSeries[];
  /** 多系列共享横轴标签（升序去重后的日期序列），下标对应 `xIndex` */
  xLabels?: readonly string[];
  /** 受控的选中点下标（对应 `points` 下标，或 `series` 展平后的全局下标） */
  selectedIndex?: number | null;
  onSelectPoint?: (index: number) => void;
  /** 数值展示（用于图内选中点 / 单点标签） */
  formatValue?: (value: number) => string;
  /** Y 轴刻度展示，默认使用 formatKg */
  formatYAxis?: (value: number) => string;
  /** X 轴日期标签展示，默认把 YYYY-MM-DD 缩成 MM/DD */
  formatLabel?: (label: string) => string;
  /** 点标签展示（默认同 formatLabel） */
  formatPointLabel?: (label: string) => string;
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

/** 内部统一的多系列渲染模型：每个系列只持有已过滤非有限值的点 */
interface RenderPoint {
  /** 该点在 `series` 展平后的全局下标（兼容 onSelectPoint(index)） */
  index: number;
  /** 共享横轴位置 */
  xIndex: number;
  /** 横轴标签 */
  label: string;
  /** Y 轴数值 */
  value: number;
  /** 点击 / 选中提示里的日期标签文本 */
  pointLabel: string;
  /** 所属训练周类型名称 */
  weekTypeName: string;
  /** 附加展示信息 */
  detail?: string;
}

interface RenderSeries {
  key: string;
  name: string;
  color: string;
  points: RenderPoint[];
}

function seriesKeyOf(series: LineChartSeries, seriesPosition: number): string {
  const key = series.key?.trim();
  return key && key.length > 0 ? key : `series-${seriesPosition}`;
}

/**
 * 极简折线图：单系列（主题绿折线 + 淡绿渐变面积填充 + 可点击圆点高亮）与
 * 多系列（按系列颜色各自独立折线，绝不跨系列连线；多系列时不画面积填充）共用同一套坐标。
 * - 所有可见系列共享统一 Y 轴刻度与共享 X 轴位置（按 `xIndex` 映射到横坐标）；
 * - 某系列只有 1 个点时跳过折线 Path，仅绘制该系列颜色的独立圆点；
 * - 无任何可用点时展示空态；所有坐标先做有限值校验，绝不产生 NaN。
 */
export function LineChart({
  points,
  series,
  xLabels,
  selectedIndex = null,
  onSelectPoint,
  formatValue = formatKg,
  formatYAxis = formatKg,
  formatLabel = defaultFormatLabel,
  formatPointLabel = formatLabel,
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

  const isMultiSeries = series != null;

  // 统一成多系列模型：两种入参都走同一套坐标 / 绘制逻辑；全局下标保持稳定
  const renderSeries = useMemo<RenderSeries[]>(() => {
    if (series != null) {
      let runningIndex = 0;
      const result: RenderSeries[] = [];
      series.forEach((entry, seriesPosition) => {
        const key = seriesKeyOf(entry, seriesPosition);
        const color = entry.color?.trim() || colors.accent;
        const entryPoints: RenderPoint[] = [];
        // 保持输入顺序的稳定下标（即使某些点因非有限值被过滤，其余点下标不变）
        for (const point of entry.points) {
          const index = runningIndex;
          runningIndex += 1;
          if (!Number.isFinite(point.value)) {
            continue;
          }
          const label = point.label ?? xLabels?.[point.xIndex] ?? '';
          entryPoints.push({
            index,
            xIndex: point.xIndex,
            label,
            value: point.value,
            pointLabel: formatPointLabel(label),
            weekTypeName: point.weekTypeName ?? entry.name ?? '',
            detail: point.detail,
          });
        }
        result.push({
          key,
          name: entry.name ?? '',
          color,
          points: entryPoints,
        });
      });
      return result;
    }

    const legacyPoints = points ?? [];
    const rendered: RenderPoint[] = [];
    legacyPoints.forEach((point, index) => {
      if (!Number.isFinite(point.value)) {
        return;
      }
      rendered.push({
        index,
        xIndex: index,
        label: point.label,
        value: point.value,
        pointLabel: formatPointLabel(point.label),
        weekTypeName: '',
      });
    });
    return rendered.length > 0
      ? [
          {
            key: 'series-0',
            name: '',
            color: colors.accent,
            points: rendered,
          },
        ]
      : [];
  }, [formatPointLabel, points, series, xLabels]);

  const visibleSeries = useMemo(
    () => renderSeries.filter((entry) => entry.points.length > 0),
    [renderSeries]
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

  const totalPoints = visibleSeries.reduce((sum, entry) => sum + entry.points.length, 0);

  if (totalPoints === 0) {
    return (
      <View style={styles.wrapper} onLayout={handleLayout}>
        <EmptyState title={emptyTitle} body={emptyBody} />
      </View>
    );
  }

  // 共享横轴：多系列优先用显式 xLabels，否则取所有点的 xIndex 升序去重
  let axisLabels: string[];
  let axisCount: number;
  if (isMultiSeries) {
    if (xLabels != null && xLabels.length > 0) {
      axisLabels = [...xLabels];
      axisCount = xLabels.length;
    } else {
      const xIndexSet = new Set<number>();
      for (const entry of visibleSeries) {
        for (const point of entry.points) {
          xIndexSet.add(point.xIndex);
        }
      }
      const sortedX = Array.from(xIndexSet).sort((left, right) => left - right);
      axisLabels = sortedX.map((xIndex) => {
        const matched = visibleSeries
          .flatMap((entry) => entry.points)
          .find((point) => point.xIndex === xIndex);
        return matched?.label ?? '';
      });
      axisCount = sortedX.length;
    }
  } else {
    const legacy = visibleSeries[0];
    axisLabels = legacy ? legacy.points.map((point) => point.label) : [];
    axisCount = axisLabels.length;
  }
  if (axisCount <= 0) {
    axisCount = 1;
    axisLabels = [''];
  }

  // 统一 Y 轴刻度：所有可见系列的点一起参与 min / max 计算
  const allValues: number[] = [];
  for (const entry of visibleSeries) {
    for (const point of entry.points) {
      allValues.push(point.value);
    }
  }
  const rawMin = Math.min(...allValues);
  const rawMax = Math.max(...allValues);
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

  const xFor = (xIndex: number): number => {
    if (axisCount === 1) {
      return padLeft + plotWidth / 2;
    }
    const safeX = Math.min(Math.max(xIndex, 0), axisCount - 1);
    return padLeft + (safeX / (axisCount - 1)) * plotWidth;
  };
  const yFor = (value: number): number => {
    const ratio = (max - value) / span;
    const y = padTop + Math.min(Math.max(ratio, 0), 1) * plotHeight;
    return Number.isFinite(y) ? y : padTop + plotHeight / 2;
  };

  // 选中点查找（按全局下标）
  const selectedPoint: RenderPoint | null = (() => {
    if (selectedIndex == null) {
      return null;
    }
    for (const entry of visibleSeries) {
      const found = entry.points.find((point) => point.index === selectedIndex);
      if (found) {
        return found;
      }
    }
    return null;
  })();
  const selectedSeries = selectedPoint
    ? visibleSeries.find((entry) => entry.points.includes(selectedPoint)) ?? null
    : null;
  const selectedXIndex = selectedPoint?.xIndex ?? null;

  const ticks = [max, min + span / 2, min];
  const labelIndices = pickLabelIndices(axisCount);

  const selectedInfoParts: string[] = [];
  if (selectedPoint && selectedSeries) {
    if (selectedPoint.pointLabel.length > 0) {
      selectedInfoParts.push(selectedPoint.pointLabel);
    }
    if (isMultiSeries && selectedSeries.name.length > 0) {
      selectedInfoParts.push(selectedSeries.name);
    }
    if (selectedPoint.detail && selectedPoint.detail.length > 0) {
      selectedInfoParts.push(selectedPoint.detail);
    }
  }
  const selectedInfoText = selectedInfoParts.join(' · ');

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
            <Stop
              offset="0"
              stopColor={visibleSeries[0]?.color ?? colors.accent}
              stopOpacity="0.26"
            />
            <Stop
              offset="1"
              stopColor={visibleSeries[0]?.color ?? colors.accent}
              stopOpacity="0"
            />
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

        {selectedPoint && selectedXIndex != null ? (
          <Line
            x1={xFor(selectedXIndex)}
            y1={yFor(selectedPoint.value)}
            x2={xFor(selectedXIndex)}
            y2={baseY}
            stroke={selectedSeries?.color ?? colors.accent}
            strokeOpacity={0.28}
            strokeWidth={1}
            strokeDasharray="3 3"
          />
        ) : null}

        {visibleSeries.map((entry) => {
          // 仅连接该系列内部的点，绝不跨系列连线；单点系列跳过 Path，仅保留圆点
          if (entry.points.length < 2) {
            return null;
          }
          const path = entry.points
            .map((point, position) => {
              const command = position === 0 ? 'M' : 'L';
              return `${command} ${roundCoord(xFor(point.xIndex))} ${roundCoord(
                yFor(point.value)
              )}`;
            })
            .join(' ');
          const showArea = visibleSeries.length === 1;
          const area = showArea
            ? `${path} L ${roundCoord(
                xFor(entry.points[entry.points.length - 1].xIndex)
              )} ${roundCoord(baseY)} L ${roundCoord(
                xFor(entry.points[0].xIndex)
              )} ${roundCoord(baseY)} Z`
            : '';
          return (
            <G key={`series-${entry.key}`}>
              {area.length > 0 ? (
                <Path d={area} fill={`url(#${gradientId})`} />
              ) : null}
              <Path
                d={path}
                stroke={entry.color}
                strokeWidth={2.5}
                strokeLinejoin="round"
                strokeLinecap="round"
                fill="none"
              />
            </G>
          );
        })}

        {labelIndices.map((position) => {
          const x = xFor(position);
          const anchor =
            axisCount === 1
              ? 'middle'
              : position === 0
                ? 'start'
                : position === axisCount - 1
                  ? 'end'
                  : 'middle';
          const rawLabel = axisLabels[position] ?? '';
          return (
            <SvgText
              key={`x-label-${position}`}
              x={x}
              y={baseY + 18}
              fontSize={10}
              fill={colors.textFaint}
              textAnchor={anchor}
            >
              {formatLabel(rawLabel)}
            </SvgText>
          );
        })}

        {visibleSeries.map((entry) =>
          entry.points.map((point) => {
            const cx = xFor(point.xIndex);
            const cy = yFor(point.value);
            const isSelected = point.index === selectedIndex;
            const handlePress = () => {
              onSelectPoint?.(point.index);
            };
            return (
              <G key={`point-${entry.key}-${point.index}`}>
                {isSelected ? (
                  <Circle cx={cx} cy={cy} r={9} fill={entry.color} fillOpacity={0.18} />
                ) : null}
                <Circle
                  cx={cx}
                  cy={cy}
                  r={isSelected ? 5 : 3.5}
                  fill={isSelected ? entry.color : colors.surface}
                  stroke={entry.color}
                  strokeWidth={2}
                  onPress={handlePress}
                />
                <Circle
                  cx={cx}
                  cy={cy}
                  r={18}
                  fill={entry.color}
                  fillOpacity={0.01}
                  onPress={handlePress}
                />
              </G>
            );
          })
        )}

        {selectedPoint && selectedXIndex != null ? (
          <SvgText
            x={xFor(selectedXIndex)}
            y={Math.max(yFor(selectedPoint.value) - 12, 12)}
            fontSize={11}
            fontWeight="700"
            fill={selectedSeries?.color ?? colors.accent}
            textAnchor={
              axisCount === 1
                ? 'middle'
                : selectedXIndex <= 0
                  ? 'start'
                  : selectedXIndex >= axisCount - 1
                    ? 'end'
                    : 'middle'
            }
          >
            {formatValue(selectedPoint.value)}
          </SvgText>
        ) : totalPoints === 1 ? (
          (() => {
            const onlySeries = visibleSeries.find((entry) => entry.points.length > 0);
            const onlyPoint = onlySeries?.points[0];
            if (!onlySeries || !onlyPoint) {
              return null;
            }
            return (
              <SvgText
                x={xFor(onlyPoint.xIndex)}
                y={Math.max(yFor(onlyPoint.value) - 12, 12)}
                fontSize={11}
                fontWeight="700"
                fill={onlySeries.color}
                textAnchor="middle"
              >
                {formatValue(onlyPoint.value)}
              </SvgText>
            );
          })()
        ) : null}
      </Svg>

      {selectedInfoText.length > 0 ? (
        <Text style={styles.selectionNote}>{selectedInfoText}</Text>
      ) : null}

      {totalPoints === 1 ? (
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
  selectionNote: {
    marginTop: spacing.xs,
    fontSize: 12,
    fontWeight: '600',
    color: colors.textMuted,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
});
