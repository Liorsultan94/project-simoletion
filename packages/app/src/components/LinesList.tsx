import { useMemo } from 'react';
import { primitiveLength, type FieldDef } from '@fm/core';
import { useApp } from '../store';
import { t, tk } from '../i18n';
import { Icon } from './Icon';

export interface LineGroup {
  key: string;
  ids: string[];
  length: number;
  count: number;
}

/** 'penalty-area-w-2' → 'penalty-area': numbered parts and both ends of the field share one row. */
const groupKey = (id: string) => id.replace(/-s?\d+$/, '').replace(/-(w|e)$/, '');

export function lineGroups(f: FieldDef | null): LineGroup[] {
  if (!f) return [];
  const by = new Map<string, LineGroup>();
  for (const p of f.primitives) {
    const key = groupKey(p.id);
    const g = by.get(key) ?? { key, ids: [], length: 0, count: 0 };
    g.ids.push(p.id);
    g.length += primitiveLength(p);
    g.count++;
    by.set(key, g);
  }
  return [...by.values()];
}

export const lineName = (key: string) => {
  const k = `line.${key}`;
  const s = tk(k);
  return s === k ? key : s;
};

/** What will be painted, one row per kind of line; a row can be highlighted on the map. */
export function LinesList({ field, selected, onSelect }: { field: FieldDef | null; selected: string | null; onSelect: (key: string | null) => void }) {
  const groups = useMemo(() => lineGroups(field), [field]);
  const mission = useApp((s) => s.telemetry?.mission);
  const plan = useApp((s) => s.plan);
  const site = useApp((s) => s.site);
  const state = useApp((s) => s.telemetry?.state);
  // each line's status from the plan order and the robot's progress
  const status = useMemo(() => {
    const m = new Map<string, 'done' | 'now'>();
    if (!plan || !mission) return m;
    plan.items.forEach((it, i) => {
      const st = i < mission.itemIndex || state === 'DONE' ? 'done' : i === mission.itemIndex && state === 'MARKING' ? 'now' : null;
      if (st) for (const id of it.ids) m.set(id, st);
    });
    return m;
  }, [plan, mission, state]);
  const skipIds = useApp((s) => s.skipIds);
  const toggleSkip = useApp((s) => s.toggleSkip);
  const skip = useMemo(() => new Set(skipIds), [skipIds]);
  // the choice is open until the robot starts marking
  const canChoose = !state || state === 'IDLE' || state === 'PLANNED' || state === 'DONE';
  const isSkipped = (g: LineGroup) => g.ids.every((id) => skip.has(id));
  // parts the planner left out because they run through a no-go zone (decision 57)
  const zoned = useMemo(() => new Set(plan?.skippedIds ?? []), [plan]);
  const zonedShare = (g: LineGroup) => g.ids.filter((id) => zoned.has(id) && !skip.has(id)).length / Math.max(1, g.ids.length);
  const total = groups.reduce((a, g) => a + (isSkipped(g) ? 0 : g.length * (1 - zonedShare(g))), 0);
  const painted = mission?.paintedLen ?? 0;

  return (
    <section className="panel lines-panel">
      <div className="panel-head">
        <h3>{t('lines.title')}</h3>
        <span className="muted num">
          {Math.round(painted)} / {Math.round(total)} m
        </span>
      </div>
      {groups.length === 0 ? (
        <p className="pempty">{t(site ? 'lines.empty' : 'lines.scanFirst')}</p>
      ) : (
        <>
          <ul className="lines" role="listbox" aria-label={t('lines.title')}>
            {groups.map((g) => {
              const on = selected === g.key;
              const sts = g.ids.map((id) => status.get(id));
              const st = sts.every((x) => x === 'done') ? 'done' : sts.some((x) => x === 'now') ? 'now' : 'todo';
              const off = isSkipped(g);
              return (
                <li key={g.key} className={off ? 'skip' : ''}>
                  <input
                    type="checkbox"
                    className="pick"
                    checked={!off}
                    disabled={!canChoose}
                    onChange={() => toggleSkip(g.ids)}
                    aria-label={t('lines.pick', { name: lineName(g.key) })}
                    data-testid={`pick-${g.key}`}
                  />
                  <button
                    type="button"
                    role="option"
                    aria-selected={on}
                    className={on ? 'on' : ''}
                    onClick={() => onSelect(on ? null : g.key)}
                    data-testid={`line-${g.key}`}
                  >
                    {(!canChoose || state === 'DONE') && (
                      <span className={`st ${st}`} title={tk(`lines.${st}`)} aria-label={tk(`lines.${st}`)} data-st={st}>
                        <Icon name="check" />
                      </span>
                    )}
                    <span className="nm">{lineName(g.key)}</span>
                    {!off && zonedShare(g) > 0 && (
                      <span className="zoned" title={t('lines.zoned')} aria-label={t('lines.zoned')}>
                        <Icon name="nogo" />
                      </span>
                    )}
                    {g.length < 0.05 ? (
                      <span className="meta">
                        {g.count > 1 ? t('lines.points', { n: g.count }) : t('lines.point')}
                      </span>
                    ) : (
                      <span className="meta num">
                        {g.count > 1 ? `${g.count} × ` : ''}
                        {g.length >= 10 ? Math.round(g.length) : g.length.toFixed(1)} m
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="lines-hint">{t(skip.size ? 'lines.hintSkip' : 'lines.hint')}</p>
        </>
      )}
    </section>
  );
}
