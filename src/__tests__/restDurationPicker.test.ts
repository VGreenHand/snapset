import {
  REST_DURATION_OPTIONS,
  findNearestRestDurationOption,
  formatRestDurationLabel,
} from '../ui/RestDurationPicker';

describe('RestDurationPicker 预设休息时长档位与格式化', () => {
  it('REST_DURATION_OPTIONS 为 1:00 ~ 5:00 共 9 档，步长 30 秒', () => {
    expect(REST_DURATION_OPTIONS).toEqual([
      60, 90, 120, 150, 180, 210, 240, 270, 300,
    ]);
    expect(REST_DURATION_OPTIONS).toHaveLength(9);
    for (let index = 1; index < REST_DURATION_OPTIONS.length; index += 1) {
      expect(REST_DURATION_OPTIONS[index] - REST_DURATION_OPTIONS[index - 1]).toBe(
        30
      );
    }
  });

  it('formatRestDurationLabel 输出 m:ss，非 30 秒整倍如 45 原样展示 0:45', () => {
    expect(formatRestDurationLabel(60)).toBe('1:00');
    expect(formatRestDurationLabel(90)).toBe('1:30');
    expect(formatRestDurationLabel(120)).toBe('2:00');
    expect(formatRestDurationLabel(150)).toBe('2:30');
    expect(formatRestDurationLabel(210)).toBe('3:30');
    expect(formatRestDurationLabel(270)).toBe('4:30');
    expect(formatRestDurationLabel(300)).toBe('5:00');
    expect(formatRestDurationLabel(45)).toBe('0:45');
    expect(formatRestDurationLabel(0)).toBe('0:00');
    expect(formatRestDurationLabel(Number.NaN)).toBe('0:00');
  });

  it('打开弹层时当前值不在 9 档内自动吸附到最近档位', () => {
    expect(findNearestRestDurationOption(60)).toBe(60);
    expect(findNearestRestDurationOption(45)).toBe(60);
    expect(findNearestRestDurationOption(84)).toBe(90);
    expect(findNearestRestDurationOption(110)).toBe(120);
    expect(findNearestRestDurationOption(299)).toBe(300);
    expect(findNearestRestDurationOption(null)).toBe(120);
  });

  it('1:00 ~ 5:00 每一档吸附到自身，越界值落到端点档位', () => {
    for (const option of REST_DURATION_OPTIONS) {
      expect(findNearestRestDurationOption(option)).toBe(option);
    }
    expect(findNearestRestDurationOption(-10)).toBe(60);
    expect(findNearestRestDurationOption(999)).toBe(300);
  });
});
