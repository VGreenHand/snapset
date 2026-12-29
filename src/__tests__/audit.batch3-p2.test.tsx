import {
  makeExercise,
  makeSession,
  resetWorkoutStore,
} from './helpers/uiTestHelper';

import { fireEvent, render, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Alert } from 'react-native';

const mockRouter = {
  back: jest.fn(),
  replace: jest.fn(),
  push: jest.fn(),
  canGoBack: jest.fn(() => true),
};

jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => ({ id: 'ex-bw' }),
  useFocusEffect: (cb: () => void | (() => void)) => {
    const ReactMod = require('react');
    ReactMod.useEffect(() => cb(), [cb]);
  },
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn(async () => undefined),
}));

const mockGetDocumentAsync = jest.fn(async (..._args: unknown[]) => ({
  canceled: true,
  assets: [],
}));

jest.mock('expo-document-picker', () => ({
  getDocumentAsync: (...args: unknown[]) => mockGetDocumentAsync(...args),
}));

jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(async () => ({
    granted: true,
    status: 'granted',
    canAskAgain: true,
  })),
}));

jest.mock('expo-sharing', () => ({
  isAvailableAsync: jest.fn(async () => false),
  shareAsync: jest.fn(async () => undefined),
}));

const mockDeletedFileNames: string[] = [];
const mockCacheEntries: { name: string; uri: string; delete: () => void }[] = [];

jest.mock('expo-file-system', () => {
  class MockFsFile {
    name: string;
    uri: string;
    exists = true;
    constructor(_dir: unknown, name?: string) {
      this.name = name ?? 'mock.json';
      this.uri = `file:///cache/${this.name}`;
    }
    create() {}
    async write() {}
    async text() {
      return '';
    }
    delete() {
      mockDeletedFileNames.push(this.name);
    }
  }
  return {
    File: MockFsFile,
    Directory: class MockDirectory {
      list() {
        return mockCacheEntries;
      }
    },
    Paths: { cache: 'file:///cache', document: 'file:///doc' },
  };
});

jest.mock('../services/restTimer', () => ({
  getExactAlarmPermissionState: jest.fn(async () => 'granted'),
  requestExactAlarmPermissionState: jest.fn(async () => 'granted'),
  scheduleRestNotification: jest.fn(async () => null),
  cancelRestNotifications: jest.fn(async () => undefined),
  dismissPresentedRestNotifications: jest.fn(async () => undefined),
  installNotificationHandler: jest.fn(),
  installNotificationResponseListener: jest.fn(() => () => undefined),
}));

jest.mock('../services/logger', () => ({
  DIAGNOSTIC_LOG_COPY_LIMIT: 150,
  DIAGNOSTIC_LOG_MAX_ROWS: 800,
  buildDiagnosticLogText: jest.fn(async () => ''),
  countDiagnosticLogs: jest.fn(async () => 0),
  listDiagnosticLogs: jest.fn(async () => []),
  logDiagnostic: jest.fn(async () => undefined),
}));

jest.mock('../db/database', () => ({
  getDatabase: jest.fn(async () => ({
    getFirstAsync: jest.fn(async () => ({ count: 0 })),
  })),
}));

const mockExercise = makeExercise({
  id: 'ex-bw',
  name: '俯卧撑',
  muscleGroup: '胸',
  trackingType: 'weight_reps',
});

jest.mock('../db/repositories/exerciseRepo', () => ({
  getExerciseByIdIncludingDeleted: jest.fn(async () => mockExercise),
}));

jest.mock('../db/repositories/statsRepo', () => ({
  getExerciseHistoryRows: jest.fn(async () => [
    {
      id: 'set-bw-1',
      sessionId: 'sess-done-1',
      sessionExerciseId: 'se-1',
      exerciseId: 'ex-bw',
      localDate: '2026-12-20',
      weekTypeId: null,
      weekTypeCode: null,
      weekTypeName: '不分周',
      sessionTitle: '自重胸',
      sessionStartedAt: '2026-12-20T09:00:00.000Z',
      sessionEndedAt: '2026-12-20T09:30:00.000Z',
      setIndex: 1,
      setType: 'normal',
      targetReps: 15,
      weightKg: 0,
      reps: 15,
      repsLeft: null,
      repsRight: null,
      durationSeconds: null,
      assistWeightKg: null,
      isCompleted: true,
      isWarmup: false,
      completedAt: '2026-12-20T09:10:00.000Z',
      createdAt: '2026-12-20T09:10:00.000Z',
      updatedAt: '2026-12-20T09:10:00.000Z',
      deletedAt: null,
      serverSeq: 0,
    },
  ]),
}));

import { File as MockExpoFile, Paths } from 'expo-file-system';

import DataBackupScreen from '../../app/settings/data';
import ExerciseStatsScreen from '../../app/stats/exercise/[id]';
import { cleanupExportCacheFiles } from '../services/exportCache';
import { formatWeightOrBodyweight } from '../ui/format';

describe('第三批回归测试（P1-3 / P2-1 / P2-3）', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockDeletedFileNames.length = 0;
    mockCacheEntries.length = 0;
  });

  it('P1-3 回归：训练进行中点击导入备份时拦截并弹窗提示，不调起文件选择', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert');
    resetWorkoutStore({
      initialized: true,
      activeSession: makeSession({ id: 'sess-active-1', status: 'active' }),
      bootstrap: jest.fn(async () => undefined),
    });

    const screen = await render(<DataBackupScreen />);
    await waitFor(() => {
      expect(screen.getByLabelText('从 JSON 文件导入')).toBeTruthy();
    });

    await fireEvent.press(screen.getByLabelText('从 JSON 文件导入'));

    expect(alertSpy).toHaveBeenCalledWith(
      '请先结束当前训练',
      expect.stringContaining('进行中的训练日志'),
      expect.any(Array)
    );
    expect(mockGetDocumentAsync).not.toHaveBeenCalled();
    alertSpy.mockRestore();
  });

  it('P2-1 回归：纯自重动作（weightKg=0）在 PR 摘要与格式工具中显示「自重」而非 0 kg', async () => {
    expect(formatWeightOrBodyweight(0)).toBe('自重');
    expect(formatWeightOrBodyweight(0, true)).toBe('自重');
    expect(formatWeightOrBodyweight(60)).toBe('60 kg');
    expect(formatWeightOrBodyweight(60, true)).toBe('60kg');

    const screen = await render(<ExerciseStatsScreen />);
    await waitFor(() => {
      expect(screen.getByText('最大重量 PR')).toBeTruthy();
    });
    expect(screen.getByText('15次 自重')).toBeTruthy();
    expect(screen.queryByText('15次 0kg')).toBeNull();

    await waitFor(() => {
      expect(screen.getByText('重量 自重')).toBeTruthy();
    });
    expect(screen.queryByText('重量 0 kg')).toBeNull();
  });

  it('P2-3 回归：cleanupExportCacheFiles 清理同类旧缓存文件且保留 snapset-pre-import-backup.json', () => {
    mockCacheEntries.push(
      new MockExpoFile(Paths.cache, 'snapset-backup-2026-12-20.json'),
      new MockExpoFile(Paths.cache, 'snapset-backup-2026-12-21.json'),
      new MockExpoFile(Paths.cache, 'snapset-pre-import-backup.json'),
      new MockExpoFile(Paths.cache, 'snapset-diagnostic-2026-12-20.log')
    );

    cleanupExportCacheFiles('snapset-backup-', '.json');

    expect(mockDeletedFileNames).toEqual([
      'snapset-backup-2026-12-20.json',
      'snapset-backup-2026-12-21.json',
    ]);
    expect(mockDeletedFileNames).not.toContain('snapset-pre-import-backup.json');
    expect(mockDeletedFileNames).not.toContain('snapset-diagnostic-2026-12-20.log');
  });
});
