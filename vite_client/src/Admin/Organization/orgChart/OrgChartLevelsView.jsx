import React, { useMemo } from 'react';
import { FiInfo, FiLayers } from 'react-icons/fi';
import { ORG_POSITION_LEVELS } from '../../../constants/orgPositionLevels';

const STANDARD_LEVELS = ORG_POSITION_LEVELS;

export default function OrgChartLevelsView({ employees, positionLevelsFromApi = [] }) {
  const counts = useMemo(() => {
    const map = new Map();
    for (const e of employees) {
      const level = e.position || 'Unassigned';
      map.set(level, (map.get(level) || 0) + 1);
    }
    return map;
  }, [employees]);

  const displayLevels = useMemo(() => {
    const seen = new Set(STANDARD_LEVELS);
    const custom = [...counts.keys()].filter((l) => !seen.has(l)).sort();
    return [...STANDARD_LEVELS, ...custom];
  }, [counts]);

  const apiExtras = positionLevelsFromApi.filter(
    (l) => !STANDARD_LEVELS.includes(l) && !counts.has(l)
  );

  return (
    <div className="levels-view space-y-3">
      <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-emerald-50 text-emerald-800">
          <FiLayers aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-slate-900">Position levels</h2>
          <p className="text-sm text-slate-600">Employee counts by position level</p>
        </div>
      </div>

      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))] gap-3" aria-label="Position level counts">
        {displayLevels.map((level) => {
          const count = counts.get(level) || 0;
          const isStandard = STANDARD_LEVELS.includes(level);
          return (
            <li
              key={level}
              className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3"
            >
              <div className="min-w-0">
                <strong className="block break-words text-sm font-semibold text-slate-900">{level}</strong>
                {!isStandard && <small className="text-xs text-slate-600">Custom</small>}
              </div>
              <span className={`shrink-0 rounded-full px-2 py-1 text-xs font-medium tabular-nums ${count ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
                {count} {count === 1 ? 'person' : 'people'}
              </span>
            </li>
          );
        })}
        {apiExtras.map((level) => (
          <li
            key={`api-${level}`}
            className="flex items-center justify-between gap-2 rounded-xl border border-dashed border-slate-200 bg-slate-50 p-3"
          >
            <div className="min-w-0">
              <strong className="block break-words text-sm font-semibold text-slate-700">{level}</strong>
              <small className="text-xs text-slate-600">Catalog</small>
            </div>
            <span className="shrink-0 rounded-full bg-slate-100 px-2 py-1 text-xs font-medium text-slate-600">0 people</span>
          </li>
        ))}
      </ul>

      <div className="flex gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-950 sm:text-sm">
        <FiInfo className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div>
          <p>Position levels describe roles. Assigned managers determine who reports to whom in the chart.</p>
        </div>
      </div>
    </div>
  );
}
