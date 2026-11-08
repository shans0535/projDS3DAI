import type { BenchmarkFixtureSize } from "./benchmark-fixtures";

export type PerformanceBudget = {
  minimumEntities: number;
  maximumSerializedBytes: number;
  maximumValidationMs: number;
  maximumRoundTripMs: number;
  maximumQuantityMs: number;
  maximumRenderSceneMs: number;
};

export const PERFORMANCE_BUDGETS: Record<
  BenchmarkFixtureSize,
  PerformanceBudget
> = {
  small: {
    minimumEntities: 33,
    maximumSerializedBytes: 64_000,
    maximumValidationMs: 500,
    maximumRoundTripMs: 500,
    maximumQuantityMs: 500,
    maximumRenderSceneMs: 1_000,
  },
  medium: {
    minimumEntities: 772,
    maximumSerializedBytes: 1_500_000,
    maximumValidationMs: 2_000,
    maximumRoundTripMs: 2_000,
    maximumQuantityMs: 2_000,
    maximumRenderSceneMs: 4_000,
  },
  stress: {
    minimumEntities: 5_128,
    maximumSerializedBytes: 10_000_000,
    maximumValidationMs: 10_000,
    maximumRoundTripMs: 10_000,
    maximumQuantityMs: 10_000,
    maximumRenderSceneMs: 20_000,
  },
};

export const TRANSACTION_BUDGET = {
  commandCount: 100,
  maximumApplyMs: 5_000,
} as const;
