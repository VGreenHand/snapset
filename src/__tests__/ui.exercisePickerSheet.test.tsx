jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('../services/restTimer', () => ({
  scheduleRestNotification: jest.fn(async () => null),
  cancelRestNotifications: jest.fn(async () => undefined),
  dismissPresentedRestNotifications: jest.fn(async () => undefined),
  installNotificationHandler: jest.fn(),
  installNotificationResponseListener: jest.fn(() => () => undefined),
}));

import { makeExercise } from './helpers/uiTestHelper';

import { fireEvent, render, waitFor } from '@testing-library/react-native';
import React from 'react';

import { ExercisePickerSheet } from '../ui/ExercisePickerSheet';

describe('UI 回归：ExercisePickerSheet 搜索筛选与训练中新建自定义动作', () => {
  const sampleExercises = [
    makeExercise({ id: 'ex-bench', name: '杠铃卧推', muscleGroup: '胸', trackingType: 'weight_reps' }),
    makeExercise({ id: 'ex-fly', name: '哑铃飞鸟', muscleGroup: '胸', trackingType: 'weight_reps' }),
    makeExercise({ id: 'ex-row', name: '杠铃划船', muscleGroup: '背', trackingType: 'weight_reps' }),
    makeExercise({ id: 'ex-plank', name: '平板支撑', muscleGroup: '核心', trackingType: 'duration' }),
  ];

  it('按关键词搜索与按肌群筛选准确收窄列表，清空搜索恢复', async () => {
    const onAddExercise = jest.fn();
    const screen = await render(
      <ExercisePickerSheet
        visible
        onClose={jest.fn()}
        exercises={sampleExercises}
        addedExerciseIds={new Set(['ex-bench'])}
        addingExerciseId={null}
        pickerError={null}
        onAddExercise={onAddExercise}
        allowCreate
        onCreateExercise={jest.fn()}
      />
    );

    // 初始 4 个动作可见，已添加动作不可重复点击
    expect(screen.getByText('杠铃卧推')).toBeTruthy();
    expect(screen.getByText('哑铃飞鸟')).toBeTruthy();
    expect(screen.getByText('杠铃划船')).toBeTruthy();
    expect(screen.getByText('平板支撑')).toBeTruthy();

    // 关键词筛选「杠铃」
    await fireEvent.changeText(screen.getByLabelText('搜索动作'), '杠铃');
    expect(screen.getByText('杠铃卧推')).toBeTruthy();
    expect(screen.getByText('杠铃划船')).toBeTruthy();
    expect(screen.queryByText('哑铃飞鸟')).toBeNull();
    expect(screen.queryByText('平板支撑')).toBeNull();

    // 叠加肌群筛选「背」
    await fireEvent.press(screen.getByText('背'));
    expect(screen.queryByText('杠铃卧推')).toBeNull();
    expect(screen.getByText('杠铃划船')).toBeTruthy();

    // 添加未加入动作
    await fireEvent.press(screen.getByLabelText('添加杠铃划船'));
    expect(onAddExercise).toHaveBeenCalledWith('ex-row');

    // 清空搜索 + 切回全部恢复完整列表
    await fireEvent.press(screen.getByLabelText('清空搜索'));
    await fireEvent.press(screen.getByText('全部'));
    expect(screen.getByText('哑铃飞鸟')).toBeTruthy();
    expect(screen.getByText('平板支撑')).toBeTruthy();
  });

  it('训练中新建自定义动作：预填搜索词、拦截同名、按术语字段提交并关闭弹窗', async () => {
    const onCreateExercise = jest.fn(async () => true);
    const onClose = jest.fn();

    const screen = await render(
      <ExercisePickerSheet
        visible
        onClose={onClose}
        exercises={sampleExercises}
        addedExerciseIds={new Set()}
        addingExerciseId={null}
        pickerError={null}
        onAddExercise={jest.fn()}
        allowCreate
        onCreateExercise={onCreateExercise}
      />
    );

    // 搜索不存在的动作 → 点击新建自动预填关键词
    await fireEvent.changeText(screen.getByLabelText('搜索动作'), '绳索面拉');
    expect(screen.getByText('没有匹配的动作')).toBeTruthy();
    await fireEvent.press(screen.getAllByLabelText('新建自定义动作')[0]);

    expect(screen.getByLabelText('动作名称').props.value).toBe('绳索面拉');

    // 同名校验拦截
    await fireEvent.changeText(screen.getByLabelText('动作名称'), '杠铃卧推');
    await fireEvent.press(screen.getByLabelText('保存并添加动作'));
    expect(screen.getByText('已有同名动作，请换一个名称。')).toBeTruthy();
    expect(onCreateExercise).not.toHaveBeenCalled();

    // 改为合法新动作：选「肩」肌群 + 助力 × 次数 + 开启单侧动作
    await fireEvent.changeText(screen.getByLabelText('动作名称'), '单臂绳索面拉');
    await fireEvent.press(screen.getByText('肩'));
    await fireEvent.press(screen.getByLabelText('记录方式：助力 × 次数'));
    await fireEvent(screen.getByLabelText('单侧动作'), 'valueChange', true);

    await fireEvent.press(screen.getByLabelText('保存并添加动作'));

    await waitFor(() => {
      expect(onCreateExercise).toHaveBeenCalledWith({
        name: '单臂绳索面拉',
        muscleGroup: '肩',
        trackingType: 'assist_reps',
        isUnilateral: true,
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('切换到计时记录方式时强制关闭单侧动作标记', async () => {
    const onCreateExercise = jest.fn(async () => true);

    const screen = await render(
      <ExercisePickerSheet
        visible
        onClose={jest.fn()}
        exercises={sampleExercises}
        addedExerciseIds={new Set()}
        addingExerciseId={null}
        pickerError={null}
        onAddExercise={jest.fn()}
        allowCreate
        onCreateExercise={onCreateExercise}
      />
    );

    await fireEvent.press(screen.getByLabelText('新建自定义动作'));
    await fireEvent.changeText(screen.getByLabelText('动作名称'), '死吊悬挂');
    await fireEvent(screen.getByLabelText('单侧动作'), 'valueChange', true);
    await fireEvent.press(screen.getByLabelText('记录方式：计时'));

    // 计时动作下不再展示单侧动作开关，且提交时 isUnilateral 强制为 false
    expect(screen.queryByLabelText('单侧动作')).toBeNull();
    await fireEvent.press(screen.getByLabelText('保存并添加动作'));

    await waitFor(() => {
      expect(onCreateExercise).toHaveBeenCalledWith({
        name: '死吊悬挂',
        muscleGroup: '胸',
        trackingType: 'duration',
        isUnilateral: false,
      });
    });
  });
});
