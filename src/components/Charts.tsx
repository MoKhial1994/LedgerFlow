import React from 'react';

export function formatMoney(amount: number, currency = 'USD'): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

interface TimeSeriesPoint {
  label: string;
  amount: number;
  forecast: number | null;
}

export function SpendTimeSeriesChart({
  data,
  currency = 'USD',
  onSelectPeriod,
}: {
  data: TimeSeriesPoint[];
  currency?: string;
  onSelectPeriod?: (label: string) => void;
}) {
  if (data.length === 0) {
    return (
      <div className="h-56 flex items-center justify-center text-sm text-slate-500 dark:text-slate-400">
        No time-series expense data for this filter.
      </div>
    );
  }

  const maxVal = Math.max(...data.map((d) => Math.max(d.amount, d.forecast ?? 0)), 1);
  const width = 640;
  const height = 220;
  const padX = 44;
  const padY = 24;
  const chartW = width - padX * 2;
  const chartH = height - padY * 2;
  const stepX = chartW / Math.max(data.length, 1);
  const barW = Math.min(34, Math.max(10, stepX * 0.56));

  const forecastPoints = data
    .map((d, i) => {
      if (d.forecast === null) return null;
      const x = padX + i * stepX + stepX / 2;
      const y = padY + chartH - (d.forecast / maxVal) * chartH;
      return `${x},${y}`;
    })
    .filter(Boolean)
    .join(' ');

  return (
    <div className="w-full overflow-x-auto">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-56 select-none">
        {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
          const y = padY + chartH - ratio * chartH;
          const val = Math.round(maxVal * ratio);
          return (
            <g key={ratio}>
              <line
                x1={padX}
                y1={y}
                x2={width - padX}
                y2={y}
                className="stroke-slate-200 dark:stroke-slate-800"
                strokeWidth="1"
              />
              <text
                x={padX - 8}
                y={y + 4}
                textAnchor="end"
                className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono"
              >
                ${val}
              </text>
            </g>
          );
        })}

        {data.map((d, i) => {
          const barH = Math.max(2, (d.amount / maxVal) * chartH);
          const x = padX + i * stepX + (stepX - barW) / 2;
          const y = padY + chartH - barH;
          return (
            <g
              key={d.label}
              className={onSelectPeriod ? 'cursor-pointer group' : ''}
              onClick={() => onSelectPeriod?.(d.label)}
            >
              <rect
                x={x}
                y={y}
                width={barW}
                height={barH}
                rx="3"
                className="fill-slate-900 dark:fill-slate-200 group-hover:fill-blue-600 dark:group-hover:fill-blue-400 transition-colors"
              />
              <title>{`${d.label}: ${formatMoney(d.amount, currency)}`}</title>
              <text
                x={x + barW / 2}
                y={height - 6}
                textAnchor="middle"
                className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono"
              >
                {d.label.length > 7 ? d.label.slice(5) : d.label}
              </text>
            </g>
          );
        })}

        {forecastPoints && (
          <polyline
            fill="none"
            stroke="#2563EB"
            strokeWidth="2"
            strokeDasharray="4 3"
            points={forecastPoints}
          />
        )}
      </svg>
      <div className="flex items-center justify-end gap-5 text-xs text-slate-500 dark:text-slate-400 mt-1">
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 inline-block bg-slate-900 dark:bg-slate-200 rounded-xs" />
          Actual Spend
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-4 h-0.5 inline-block border-t-2 border-dashed border-blue-600" />
          3-Period Moving Avg
        </span>
      </div>
    </div>
  );
}

export function MonthlyCalendarHeatmap({
  dailyTotals,
  selectedDate,
  onSelectDate,
}: {
  dailyTotals: Array<{ date: string; total: number; count: number }>;
  selectedDate: string | null;
  onSelectDate: (date: string | null) => void;
}) {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstDayOffset = new Date(year, month, 1).getDay();
  const map = new Map(dailyTotals.map((d) => [d.date, d]));
  const maxDay = Math.max(...dailyTotals.map((d) => d.total), 1);

  const cells: Array<{ day: number | null; iso: string | null }> = [];
  for (let i = 0; i < firstDayOffset; i++) cells.push({ day: null, iso: null });
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    cells.push({ day: d, iso });
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          {now.toLocaleString('en-US', { month: 'long', year: 'numeric' })}
        </div>
        {selectedDate && (
          <button
            type="button"
            onClick={() => onSelectDate(null)}
            className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
          >
            Clear Day Filter
          </button>
        )}
      </div>
      <div className="grid grid-cols-7 gap-1.5 text-center text-xs text-slate-500 dark:text-slate-400 mb-1.5">
        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
          <div key={d} className="py-1 font-medium">
            {d}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1.5">
        {cells.map((cell, idx) => {
          if (!cell.day || !cell.iso) {
            return <div key={`empty_${idx}`} className="h-14 rounded-md bg-slate-50/50 dark:bg-slate-900/30" />;
          }
          const info = map.get(cell.iso);
          const intensity = info ? Math.min(1, info.total / maxDay) : 0;
          const isSelected = selectedDate === cell.iso;
          const bgClass = !info
            ? 'bg-slate-50 dark:bg-slate-900/60 border-slate-200 dark:border-slate-800'
            : intensity > 0.65
              ? 'bg-blue-600 text-white border-blue-700'
              : intensity > 0.25
                ? 'bg-blue-100 dark:bg-blue-950/70 border-blue-200 dark:border-blue-800 text-slate-900 dark:text-slate-100'
                : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-slate-900 dark:text-slate-100';

          return (
            <button
              key={cell.iso}
              type="button"
              onClick={() => onSelectDate(isSelected ? null : cell.iso)}
              className={`h-14 p-1.5 rounded-md border text-left flex flex-col justify-between transition-colors ${bgClass} ${
                isSelected ? 'ring-2 ring-blue-500' : ''
              }`}
            >
              <span className="text-[11px] font-mono">{cell.day}</span>
              {info && (
                <span className="text-[10px] font-mono tabular-nums truncate w-full">
                  ${Math.round(info.total)}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
