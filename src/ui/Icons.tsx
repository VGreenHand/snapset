import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';

import { colors } from './theme';

/** 轻量线性矢量图标统一参数：尺寸、颜色与描边宽度 */
export interface IconProps {
  size?: number;
  color?: string;
  strokeWidth?: number;
}

interface ResolvedIconProps {
  size: number;
  color: string;
  strokeWidth: number;
  strokeProps: {
    stroke: string;
    strokeWidth: number;
    strokeLinecap: 'round';
    strokeLinejoin: 'round';
    fill: 'none';
  };
}

function resolveIconProps({
  size = 24,
  color = colors.text,
  strokeWidth = 2.2,
}: IconProps): ResolvedIconProps {
  return {
    size,
    color,
    strokeWidth,
    strokeProps: {
      stroke: color,
      strokeWidth,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      fill: 'none',
    },
  };
}

/** 训练计划：清单板 + 三条清单线 */
export function PlanIcon(props: IconProps) {
  const { size, strokeProps } = resolveIconProps(props);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Rect x={4} y={3} width={16} height={18} rx={3} {...strokeProps} />
      <Line x1={8} y1={8} x2={16} y2={8} {...strokeProps} />
      <Line x1={8} y1={12} x2={16} y2={12} {...strokeProps} />
      <Line x1={8} y1={16} x2={13} y2={16} {...strokeProps} />
    </Svg>
  );
}

/** 训练日历：日历框 + 挂耳 + 日期圆点 */
export function CalendarIcon(props: IconProps) {
  const { size, color, strokeProps } = resolveIconProps(props);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Rect x={3} y={5} width={18} height={16} rx={3} {...strokeProps} />
      <Line x1={3} y1={10} x2={21} y2={10} {...strokeProps} />
      <Line x1={8} y1={3} x2={8} y2={7} {...strokeProps} />
      <Line x1={16} y1={3} x2={16} y2={7} {...strokeProps} />
      <Circle cx={8} cy={14.5} r={1.3} fill={color} />
      <Circle cx={12} cy={14.5} r={1.3} fill={color} />
    </Svg>
  );
}

/** 哑铃：横杆 + 两侧铃片 */
export function DumbbellIcon(props: IconProps) {
  const { size, strokeProps } = resolveIconProps(props);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Line x1={7} y1={12} x2={17} y2={12} {...strokeProps} />
      <Rect x={3.5} y={8} width={4} height={8} rx={1.5} {...strokeProps} />
      <Rect x={16.5} y={8} width={4} height={8} rx={1.5} {...strokeProps} />
      <Line x1={2} y1={10} x2={2} y2={14} {...strokeProps} />
      <Line x1={22} y1={10} x2={22} y2={14} {...strokeProps} />
    </Svg>
  );
}

/** 数据备份：云朵 + 向下箭头 */
export function BackupIcon(props: IconProps) {
  const { size, strokeProps } = resolveIconProps(props);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        d="M7 18h9.2a4.1 4.1 0 0 0 .6-8.15A5.6 5.6 0 0 0 6.1 8.6 4.2 4.2 0 0 0 7 18Z"
        {...strokeProps}
      />
      <Line x1={12} y1={10.5} x2={12} y2={16} {...strokeProps} />
      <Path d="M9.8 13.8 12 16l2.2-2.2" {...strokeProps} />
    </Svg>
  );
}

/** 播放 / 开练：圆角三角形 */
export function PlayIcon(props: IconProps) {
  const { size, strokeProps } = resolveIconProps(props);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M8 5.2 18.6 12 8 18.8Z" {...strokeProps} />
    </Svg>
  );
}

/** 加号：单独加练 / 添加动作 */
export function PlusIcon(props: IconProps) {
  const { size, strokeProps } = resolveIconProps(props);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Line x1={12} y1={5} x2={12} y2={19} {...strokeProps} />
      <Line x1={5} y1={12} x2={19} y2={12} {...strokeProps} />
    </Svg>
  );
}

/** 闪电：快捷 / 开练强调 */
export function BoltIcon(props: IconProps) {
  const { size, strokeProps } = resolveIconProps(props);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M13 2.5 5.5 13.5H11L10 21.5l8.5-11H13Z" {...strokeProps} />
    </Svg>
  );
}

/** 个人 / 我的：圆头 + 肩弧 */
export function UserIcon(props: IconProps) {
  const { size, strokeProps } = resolveIconProps(props);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Circle cx={12} cy={8.5} r={4} {...strokeProps} />
      <Path d="M4.5 20c1.4-3.7 4.2-5.5 7.5-5.5s6.1 1.8 7.5 5.5" {...strokeProps} />
    </Svg>
  );
}
