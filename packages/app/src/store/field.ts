import { useMemo } from 'react';
import { buildCustomField, buildField, checkParams, type FieldDef } from '@fm/core';
import { useApp } from './index';

/** The field currently selected on the Field screen, or null if it cannot be built. */
export function useCurrentField(): FieldDef | null {
  const t = useApp((s) => s.fieldTemplate);
  const params = useApp((s) => s.fieldParams);
  const custom = useApp((s) => s.customJson);
  return useMemo(() => {
    try {
      if (t === 'custom') return custom ? buildCustomField(JSON.parse(custom)) : null;
      if (checkParams(t, params[t]).length > 0) return null;
      return buildField(t, params[t]);
    } catch {
      return null;
    }
  }, [t, params, custom]);
}
