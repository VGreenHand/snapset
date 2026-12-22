import type { Exercise, SessionExercise, WorkoutSession, WorkoutSet } from '../../types/domain';
import { useWorkoutStore } from '../../store/workoutStore';

// Ensure React 19 act() environment flag is set for UI integration tests only.
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

// Parallel Jest workers compiling/initializing React Native + test-renderer
// on the first render can exceed the default 5s per-test timeout under CI load.
jest.setTimeout(15000);

export const INITIAL_WORKOUT_STORE_STATE = useWorkoutStore.getState();

export function resetWorkoutStore(
  overrides: Partial<ReturnType<typeof useWorkoutStore.getState>> = {}
): void {
  useWorkoutStore.setState(
    {
      ...INITIAL_WORKOUT_STORE_STATE,
      initialized: true,
      activeSession: null,
      sessionExercises: [],
      setsBySessionExercise: {},
      exercises: [],
      plans: [],
      weekTypes: [],
      inheritanceBySessionExercise: {},
      skippedExerciseIds: [],
      remainingRestSeconds: 0,
      restEndTimestampMs: null,
      restStartTimestamp: null,
      restSessionExerciseId: null,
      ...overrides,
    },
    true
  );
}

export function makeExercise(overrides: Partial<Exercise> = {}): Exercise {
  return {
    id: overrides.id ?? 'ex-1',
    name: overrides.name ?? '杠铃卧推',
    muscleGroup: overrides.muscleGroup ?? '胸',
    trackingType: overrides.trackingType ?? 'weight_reps',
    isUnilateral: overrides.isUnilateral ?? false,
    defaultRestSeconds: overrides.defaultRestSeconds ?? 120,
    isArchived: overrides.isArchived ?? false,
    sortOrder: overrides.sortOrder ?? 1,
    createdAt: overrides.createdAt ?? '2026-12-01T00:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-12-01T00:00:00.000Z',
    deletedAt: overrides.deletedAt ?? null,
    serverSeq: overrides.serverSeq ?? 0,
  };
}

export function makeSession(overrides: Partial<WorkoutSession> = {}): WorkoutSession {
  return {
    id: overrides.id ?? 'sess-1',
    planId: overrides.planId ?? null,
    weekTypeId: overrides.weekTypeId ?? 'wt-plain',
    phaseId: overrides.phaseId ?? null,
    title: overrides.title ?? '胸肩日',
    status: overrides.status ?? 'active',
    localDate: overrides.localDate ?? '2026-12-22',
    startedAt: overrides.startedAt ?? '2026-12-22T08:00:00.000Z',
    endedAt: overrides.endedAt ?? null,
    note: overrides.note ?? null,
    createdAt: overrides.createdAt ?? '2026-12-22T08:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-12-22T08:00:00.000Z',
    deletedAt: overrides.deletedAt ?? null,
    serverSeq: overrides.serverSeq ?? 0,
  };
}

export function makeSessionExercise(
  overrides: Partial<SessionExercise> = {}
): SessionExercise {
  return {
    id: overrides.id ?? 'se-1',
    sessionId: overrides.sessionId ?? 'sess-1',
    exerciseId: overrides.exerciseId ?? 'ex-1',
    position: overrides.position ?? 0,
    targetSets: overrides.targetSets ?? 3,
    targetReps: overrides.targetReps ?? 8,
    restSeconds: overrides.restSeconds ?? 90,
    createdAt: overrides.createdAt ?? '2026-12-22T08:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-12-22T08:00:00.000Z',
    deletedAt: overrides.deletedAt ?? null,
    serverSeq: overrides.serverSeq ?? 0,
  };
}

export function makeWorkoutSet(overrides: Partial<WorkoutSet> = {}): WorkoutSet {
  return {
    id: overrides.id ?? 'set-1',
    sessionId: overrides.sessionId ?? 'sess-1',
    sessionExerciseId: overrides.sessionExerciseId ?? 'se-1',
    exerciseId: overrides.exerciseId ?? 'ex-1',
    setIndex: overrides.setIndex ?? 1,
    setType: overrides.setType ?? 'normal',
    targetReps: overrides.targetReps ?? 8,
    weightKg: overrides.weightKg ?? 60,
    reps: overrides.reps ?? 8,
    repsLeft: overrides.repsLeft ?? null,
    repsRight: overrides.repsRight ?? null,
    durationSeconds: overrides.durationSeconds ?? null,
    assistWeightKg: overrides.assistWeightKg ?? null,
    isCompleted: overrides.isCompleted ?? false,
    completedAt: overrides.completedAt ?? null,
    createdAt: overrides.createdAt ?? '2026-12-22T08:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-12-22T08:00:00.000Z',
    deletedAt: overrides.deletedAt ?? null,
    serverSeq: overrides.serverSeq ?? 0,
  };
}
