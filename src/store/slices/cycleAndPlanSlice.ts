import type { CycleSettings } from '../../types/domain';
import { getIsoWeekKey, resolveEffectiveWeekState } from '../../domain/plan';
import { toLocalDate } from '../../db/ids';
import {
  addPlanExercise,
  createPlan,
  getPlanWithDetails,
  listPlans,
  removePlanExercise,
  reorderPlanExercises,
  softDeletePlan,
  updatePlan,
  upsertPlanExerciseTarget,
} from '../../db/repositories/planRepo';
import { setActiveTrainingPhaseKind } from '../../db/repositories/cycleRepo';
import {
  deleteCustomCyclePreset as deleteCustomCyclePresetRecord,
  getCycleSettings,
  getCustomCyclePresets,
  saveCycleSettings,
  saveCustomCyclePreset as saveCustomCyclePresetRecord,
  setAutoOpenRestModal as setAutoOpenRestModalSetting,
} from '../../db/repositories/settingsRepo';
import {
  deriveEffectiveWeekState,
  getCycleOrder,
  normalizeCycleIndex,
  preferredCycleIndex,
  withPreferredCycleIndex,
} from '../workoutStoreHelpers';
import type {
  WorkoutStoreActions,
  WorkoutStoreGet,
  WorkoutStoreSet,
} from '../workoutStoreTypes';

type CycleAndPlanSliceActions = Pick<
  WorkoutStoreActions,
  | 'setCycleModeEnabled'
  | 'selectWeekTypeForCurrentWeek'
  | 'setCurrentWeekType'
  | 'confirmCurrentWeekType'
  | 'setCycleSequence'
  | 'setCycleStepIndex'
  | 'saveCustomCyclePreset'
  | 'deleteCustomCyclePreset'
  | 'setTrainingPhaseKind'
  | 'refreshPlans'
  | 'createNewPlan'
  | 'updatePlanInfo'
  | 'archivePlan'
  | 'deletePlan'
  | 'loadPlanDetail'
  | 'addExerciseToPlan'
  | 'removeExerciseFromPlan'
  | 'reorderExercisesInPlan'
  | 'savePlanTarget'
  | 'setAutoOpenRestModal'
>;

export function createCycleAndPlanSlice(
  set: WorkoutStoreSet,
  get: WorkoutStoreGet
): CycleAndPlanSliceActions {
  return {
    setCycleModeEnabled: async (enabled) => {
      await saveCycleSettings({ cycleModeEnabled: enabled });
      const cycleSettings = await getCycleSettings();
      set({ cycleSettings, ...deriveEffectiveWeekState(cycleSettings) });
    },

    selectWeekTypeForCurrentWeek: async (weekTypeId) => {
      await get().setCurrentWeekType(weekTypeId);
    },

    setCurrentWeekType: async (weekTypeId) => {
      const normalized = weekTypeId.trim();
      if (normalized.length === 0) {
        return;
      }
      const current = get().cycleSettings;
      const sequence = current.cycleSequenceIds.filter((id) => id.trim().length > 0);
      const patch: Partial<CycleSettings> = {
        currentWeekTypeId: normalized,
        confirmedWeekKey: getIsoWeekKey(toLocalDate()),
      };
      // 手动覆盖的周类型在周期顺序中时，把下标对齐到它的位置，下一自然周从其后继续推进
      const sequenceIndex = sequence.indexOf(normalized);
      if (sequenceIndex >= 0) {
        patch.cycleSequenceIndex = sequenceIndex;
        patch.cycleIndex = sequenceIndex;
      }
      await saveCycleSettings(patch);
      const cycleSettings = await getCycleSettings();
      set({ cycleSettings, ...deriveEffectiveWeekState(cycleSettings) });
    },

    confirmCurrentWeekType: async () => {
      const current = get().cycleSettings;
      const nowWeekKey = getIsoWeekKey(toLocalDate());
      const resolved = resolveEffectiveWeekState(
        withPreferredCycleIndex(current),
        toLocalDate()
      );
      const order = getCycleOrder(current);
      const nextIndex =
        order.length > 0
          ? normalizeCycleIndex(order.length, resolved.nextSequenceIndex)
          : Number.isFinite(current.cycleSequenceIndex)
            ? current.cycleSequenceIndex
            : preferredCycleIndex(current, 0);
      await saveCycleSettings({
        currentWeekTypeId: resolved.suggestedWeekTypeId,
        confirmedWeekKey: nowWeekKey,
        cycleIndex: nextIndex,
        cycleSequenceIndex: nextIndex,
      });
      const cycleSettings = await getCycleSettings();
      set({ cycleSettings, ...deriveEffectiveWeekState(cycleSettings) });
    },

    setCycleSequence: async (weekTypeIds) => {
      const current = get().cycleSettings;
      const newOrder = weekTypeIds.filter((id) => id.trim().length > 0);
      const oldIndex = Number.isFinite(current.cycleIndex)
        ? Math.max(0, Math.trunc(current.cycleIndex))
        : Number.isFinite(current.cycleSequenceIndex)
          ? Math.max(0, Math.trunc(current.cycleSequenceIndex))
          : 0;
      const safeIndex =
        newOrder.length > 0 && oldIndex >= newOrder.length ? 0 : oldIndex;
      const alignedWeekTypeId =
        newOrder.length > 0 && safeIndex < newOrder.length
          ? newOrder[safeIndex]
          : undefined;
      const patch: Partial<CycleSettings> = {
        cycleSequenceIds: [...weekTypeIds],
        cycleIndex: newOrder.length > 0 ? safeIndex : 0,
        // 兼容旧字段与既有断言：切换周期顺序时旧下标字段仍重置为 0
        cycleSequenceIndex: 0,
      };
      if (alignedWeekTypeId !== undefined) {
        patch.currentWeekTypeId = alignedWeekTypeId;
      }
      await saveCycleSettings(patch);
      const cycleSettings = await getCycleSettings();
      set({ cycleSettings, ...deriveEffectiveWeekState(cycleSettings) });
    },

    setCycleStepIndex: async (index) => {
      const current = get().cycleSettings;
      const order = getCycleOrder(current);
      if (order.length === 0) {
        return;
      }
      const nextIndex = normalizeCycleIndex(order.length, index);
      const nextWeekTypeId = order[nextIndex];
      await saveCycleSettings({
        cycleIndex: nextIndex,
        cycleSequenceIndex: nextIndex,
        currentWeekTypeId: nextWeekTypeId,
        confirmedWeekKey: getIsoWeekKey(toLocalDate()),
      });
      const cycleSettings = await getCycleSettings();
      set({ cycleSettings, ...deriveEffectiveWeekState(cycleSettings) });
    },

    saveCustomCyclePreset: async (name, sequence) => {
      const saved = await saveCustomCyclePresetRecord(name, sequence);
      const customCyclePresets = await getCustomCyclePresets();
      set({ customCyclePresets });
      return saved;
    },

    deleteCustomCyclePreset: async (id) => {
      await deleteCustomCyclePresetRecord(id);
      const customCyclePresets = await getCustomCyclePresets();
      set({ customCyclePresets });
    },

    setTrainingPhaseKind: async (kind) => {
      const activePhase = await setActiveTrainingPhaseKind(kind);
      set({ activePhase });
      return activePhase;
    },

    refreshPlans: async () => {
      const allPlans = await listPlans({ includeArchived: true });
      set({
        plans: allPlans.filter((plan) => !plan.isArchived),
        archivedPlans: allPlans.filter((plan) => plan.isArchived),
      });
    },

    createNewPlan: async (name, note) => {
      const plan = await createPlan({ name, note: note ?? null });
      await get().refreshPlans();
      return plan;
    },

    updatePlanInfo: async (planId, patch) => {
      const updated = await updatePlan(planId, patch);
      await get().refreshPlans();
      return updated;
    },

    archivePlan: async (planId, isArchived) => {
      const updated = await updatePlan(planId, { isArchived });
      await get().refreshPlans();
      return updated;
    },

    deletePlan: async (planId) => {
      await softDeletePlan(planId);
      await get().refreshPlans();
    },

    loadPlanDetail: async (planId) => getPlanWithDetails(planId),

    addExerciseToPlan: async (planId, exerciseId) => {
      await addPlanExercise({ planId, exerciseId });
      await get().refreshPlans();
    },

    removeExerciseFromPlan: async (planExerciseId) => {
      await removePlanExercise(planExerciseId);
    },

    reorderExercisesInPlan: async (planId, orderedPlanExerciseIds) => {
      await reorderPlanExercises(planId, orderedPlanExerciseIds);
    },

    savePlanTarget: async (input) => {
      await upsertPlanExerciseTarget(input);
    },

    setAutoOpenRestModal: async (enabled) => {
      await setAutoOpenRestModalSetting(enabled);
      set({ autoOpenRestModal: enabled });
    },
  };
}
