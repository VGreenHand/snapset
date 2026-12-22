jest.mock('../services/restTimer', () => ({
  scheduleRestNotification: jest.fn(async () => null),
  cancelRestNotifications: jest.fn(async () => undefined),
  dismissPresentedRestNotifications: jest.fn(async () => undefined),
  installNotificationHandler: jest.fn(),
  installNotificationResponseListener: jest.fn(() => () => undefined),
}));

import { makeExercise, makeWorkoutSet } from './helpers/uiTestHelper';

import { act, fireEvent, render } from '@testing-library/react-native';
import React from 'react';

import { SetRow } from '../ui/SetRow';

describe('UI 回归：SetRow 自重/负重切换与计时结算', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('自重 / 负重切换：切到自重写入 weightKg=0 并隐藏输入框，切回负重不误清次数', async () => {
    const onPatch = jest.fn();
    const exercise = makeExercise({
      id: 'ex-pull',
      name: '引体向上',
      muscleGroup: '背',
      trackingType: 'weight_reps',
    });
    const initialSet = makeWorkoutSet({
      id: 'set-bw-1',
      exerciseId: exercise.id,
      weightKg: 10,
      reps: 8,
    });

    const screen = await render(
      <SetRow
        set={initialSet}
        exercise={exercise}
        displayIndex={1}
        onPatch={onPatch}
        onToggleWarmup={jest.fn()}
        onComplete={jest.fn()}
        onDelete={jest.fn()}
      />
    );

    // 初始为负重态，显示负重输入框
    expect(screen.getByTestId('set-weight-set-bw-1')).toBeTruthy();

    // 切换为自重：回调 onPatch({ weightKg: 0 })，隐藏负重输入框并显示自重提示
    await fireEvent.press(screen.getByLabelText('自重'));
    expect(onPatch).toHaveBeenCalledWith({ weightKg: 0 });
    expect(screen.queryByTestId('set-weight-set-bw-1')).toBeNull();
    expect(screen.getByText('自重（无需负重）')).toBeTruthy();

    // 父组件落盘后回传 weightKg: 0，切回负重后输入框重新出现且次数保留
    await screen.rerender(
      <SetRow
        set={{ ...initialSet, weightKg: 0 }}
        exercise={exercise}
        displayIndex={1}
        onPatch={onPatch}
        onToggleWarmup={jest.fn()}
        onComplete={jest.fn()}
        onDelete={jest.fn()}
      />
    );
    await fireEvent.press(screen.getByLabelText('负重'));
    expect(screen.getByTestId('set-weight-set-bw-1')).toBeTruthy();
    expect(screen.getByTestId('set-reps-set-bw-1').props.value).toBe('8');
  });

  it('计时动作：开始计时 → 前进 5 秒 → 暂停结算写回 elapsed，点完成也先结算再调 onComplete', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-22T08:00:00.000Z'));

    const callOrder: string[] = [];
    const onPatch = jest.fn(async (patch: { durationSeconds?: number | null }) => {
      callOrder.push(`patch:${patch.durationSeconds}`);
    });
    const onComplete = jest.fn(() => {
      callOrder.push('complete');
    });
    const onTimerStartedAtChange = jest.fn();

    const exercise = makeExercise({
      id: 'ex-plank',
      name: '平板支撑',
      muscleGroup: '核心',
      trackingType: 'duration',
    });
    const durationSet = makeWorkoutSet({
      id: 'set-dur-1',
      exerciseId: exercise.id,
      weightKg: null,
      reps: null,
      durationSeconds: null,
      targetReps: 60,
    });

    const screen = await render(
      <SetRow
        set={durationSet}
        exercise={exercise}
        displayIndex={1}
        onPatch={onPatch}
        onToggleWarmup={jest.fn()}
        onComplete={onComplete}
        onDelete={jest.fn()}
        onTimerStartedAtChange={onTimerStartedAtChange}
      />
    );

    // 开始计时 → 走表 5 秒 → 暂停结算
    await fireEvent.press(screen.getByLabelText('开始计时'));
    expect(onTimerStartedAtChange).toHaveBeenLastCalledWith(Date.now());

    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    expect(screen.getByLabelText('暂停计时')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('暂停计时'));
    expect(onPatch).toHaveBeenCalledWith({ durationSeconds: 5 });
    expect(onTimerStartedAtChange).toHaveBeenLastCalledWith(null);

    // 再次开始计时 3 秒后直接点「完成本组」，必须先写回 3 秒再回调 onComplete
    callOrder.length = 0;
    await fireEvent.press(screen.getByLabelText('开始计时'));
    await act(async () => {
      jest.advanceTimersByTime(3000);
    });
    await fireEvent.press(screen.getByTestId('set-complete-set-dur-1'));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(callOrder).toEqual(['patch:3', 'complete']);

    // 卸载时清理内部计时器，无句柄泄漏
    await screen.unmount();
  });

  it('计时走表中收起折叠行：自动停止计时并写回已流逝秒数', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-22T08:00:00.000Z'));

    const onPatch = jest.fn();
    const onTimerStartedAtChange = jest.fn();
    const exercise = makeExercise({
      id: 'ex-plank-2',
      name: '平板支撑',
      muscleGroup: '核心',
      trackingType: 'duration',
    });
    const durationSet = makeWorkoutSet({
      id: 'set-dur-2',
      exerciseId: exercise.id,
      weightKg: null,
      reps: null,
      durationSeconds: null,
    });

    const screen = await render(
      <SetRow
        set={durationSet}
        exercise={exercise}
        displayIndex={1}
        expanded
        onToggleExpanded={jest.fn()}
        onPatch={onPatch}
        onToggleWarmup={jest.fn()}
        onComplete={jest.fn()}
        onDelete={jest.fn()}
        onTimerStartedAtChange={onTimerStartedAtChange}
      />
    );

    await fireEvent.press(screen.getByLabelText('开始计时'));
    await act(async () => {
      jest.advanceTimersByTime(4000);
    });

    await screen.rerender(
      <SetRow
        set={durationSet}
        exercise={exercise}
        displayIndex={1}
        expanded={false}
        onToggleExpanded={jest.fn()}
        onPatch={onPatch}
        onToggleWarmup={jest.fn()}
        onComplete={jest.fn()}
        onDelete={jest.fn()}
        onTimerStartedAtChange={onTimerStartedAtChange}
      />
    );

    expect(onPatch).toHaveBeenCalledWith({ durationSeconds: 4 });
    expect(onTimerStartedAtChange).toHaveBeenLastCalledWith(null);
  });
});
