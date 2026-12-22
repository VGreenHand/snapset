jest.mock('../services/restTimer', () => ({
  scheduleRestNotification: jest.fn(async () => null),
  cancelRestNotifications: jest.fn(async () => undefined),
  dismissPresentedRestNotifications: jest.fn(async () => undefined),
  installNotificationHandler: jest.fn(),
  installNotificationResponseListener: jest.fn(() => () => undefined),
}));

import './helpers/uiTestHelper';

import { act, fireEvent, render } from '@testing-library/react-native';
import React from 'react';

import { NumberField } from '../ui/components';

describe('UI 回归：NumberField 聚焦草稿与失焦回写', () => {
  it('聚焦编辑中间态（空串 / 尾随小数点）不被外部 value 覆盖，失焦时对齐最新外部值', async () => {
    const onValueChange = jest.fn<void, [number | null]>();
    const screen = await render(
      <NumberField
        testID="num-input"
        value={80}
        onValueChange={onValueChange}
        accessibilityLabel="负重输入"
      />
    );

    const input = screen.getByTestId('num-input');
    expect(input.props.value).toBe('80');

    // 聚焦后清空再输入尾随小数点，草稿必须保持用户原文
    await fireEvent(input, 'focus');
    await fireEvent.changeText(input, '');
    expect(onValueChange).toHaveBeenLastCalledWith(null);
    expect(screen.getByTestId('num-input').props.value).toBe('');

    // 即使外部 value 在聚焦期间变化，也绝不抢夺用户草稿
    await screen.rerender(
      <NumberField
        testID="num-input"
        value={75}
        onValueChange={onValueChange}
        accessibilityLabel="负重输入"
      />
    );
    expect(screen.getByTestId('num-input').props.value).toBe('');

    await fireEvent.changeText(screen.getByTestId('num-input'), '82,5');
    expect(onValueChange).toHaveBeenLastCalledWith(82.5);
    expect(screen.getByTestId('num-input').props.value).toBe('82.5');

    await fireEvent.changeText(screen.getByTestId('num-input'), '82.');
    expect(onValueChange).toHaveBeenLastCalledWith(82);
    expect(screen.getByTestId('num-input').props.value).toBe('82.');

    // 父组件收到 82 后回传 value=82，失焦后草稿对齐到最新外部值 "82"
    await screen.rerender(
      <NumberField
        testID="num-input"
        value={82}
        onValueChange={onValueChange}
        accessibilityLabel="负重输入"
      />
    );
    expect(screen.getByTestId('num-input').props.value).toBe('82.');

    await fireEvent(screen.getByTestId('num-input'), 'blur');
    expect(screen.getByTestId('num-input').props.value).toBe('82');

    // 非聚焦态下外部步进改变 value，应立即同步刷新
    await screen.rerender(
      <NumberField
        testID="num-input"
        value={85}
        onValueChange={onValueChange}
        accessibilityLabel="负重输入"
      />
    );
    expect(screen.getByTestId('num-input').props.value).toBe('85');
  });

  it('integerOnly 模式过滤小数点与非数字字符，失焦回填合法整数', async () => {
    const onValueChange = jest.fn<void, [number | null]>();
    const screen = await render(
      <NumberField
        testID="int-input"
        value={10}
        integerOnly
        onValueChange={onValueChange}
        accessibilityLabel="次数输入"
      />
    );

    const input = screen.getByTestId('int-input');
    await fireEvent(input, 'focus');
    await fireEvent.changeText(input, '12.9abc');
    expect(screen.getByTestId('int-input').props.value).toBe('129');
    expect(onValueChange).toHaveBeenLastCalledWith(129);

    await screen.rerender(
      <NumberField
        testID="int-input"
        value={15}
        integerOnly
        onValueChange={onValueChange}
        accessibilityLabel="次数输入"
      />
    );
    expect(screen.getByTestId('int-input').props.value).toBe('129');

    await fireEvent(screen.getByTestId('int-input'), 'blur');
    expect(screen.getByTestId('int-input').props.value).toBe('15');
  });
});
