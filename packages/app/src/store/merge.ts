import { deepMerge } from '@fm/core';

/** deepMerge for untyped patch objects. */
export const deepMergeLoose = (a: unknown, b: unknown): unknown => deepMerge(a as object, b as object);
