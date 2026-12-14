import React, { useId } from 'react';

export type MetricTone = 'navy' | 'gold' | 'emerald' | 'crimson' | 'neutral';

export interface MetricCardProps {
  label: string;
  value: string;
  unit?: string;
  meta?: string;
  note?: string;
  tone?: MetricTone;
  trend?: number[];
  compact?: boolean;
  onClick?: () => void;
}

const VALUE_TONE_CLASSES: Record<MetricTone, string> = {
  navy: 'text-slate-900 dark:text-white',
  gold: 'text-slate-900 dark:text-white',
  emerald: 'text-emerald-700 dark:text-emerald-400',
  crimson: 'text-red-600 dark:text-red-400',
  neutral: 'text-slate-900 dark:text-white',
};

const SPARK_STROKE: Record<MetricTone, string> = {
  navy: '#0A1628',
  gold: '#B3883F',
  emerald: '#047857',
  crimson: '#DC2626',
  neutral: '#64748B',
};

const SPARK_STROKE_DARK: Record<MetricTone, string> = {
  navy: '#CBD5E1',
  gold: '#D1AC66',
  emerald: '#34D399',
  crimson: '#F87171',
  neutral: '#94A3B8',
};

const MicroSparkline: React.FC<{ data: number[]; tone: MetricTone }> = ({ data, tone }) => {
  const gradId = useId();
  if (data.length < 2) return null;

  const w = 76;
  const h = 28;
  const padX = 3;
  const padY = 4;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;

  const points = data.map((v, i) => {
    const x = padX + (i / (data.length - 1)) * (w - padX * 2);
    const y = padY + (1 - (v - min) / range) * (h - padY * 2);
    return { x, y };
  });

  const linePath = points
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${h} L ${points[0].x.toFixed(1)} ${h} Z`;
  const last = points[points.length - 1];

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="w-[72px] h-[26px] shrink-0 overflow-visible"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={SPARK_STROKE[tone]} stopOpacity="0.16" />
          <stop offset="100%" stopColor={SPARK_STROKE[tone]} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradId})`} className="dark:opacity-60" />
      <path
        d={linePath}
        fill="none"
        stroke={SPARK_STROKE[tone]}
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="dark:hidden"
      />
      <path
        d={linePath}
        fill="none"
        stroke={SPARK_STROKE_DARK[tone]}
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="hidden dark:block"
      />
      <circle cx={last.x} cy={last.y} r="2.2" fill={SPARK_STROKE[tone]} className="dark:hidden" />
      <circle cx={last.x} cy={last.y} r="2.2" fill={SPARK_STROKE_DARK[tone]} className="hidden dark:block" />
    </svg>
  );
};

export const MetricCard: React.FC<MetricCardProps> = ({
  label,
  value,
  unit,
  meta,
  note,
  tone = 'navy',
  trend,
  compact = false,
  onClick,
}) => {
  const interactive = Boolean(onClick);
  const Wrapper: 'button' | 'div' = interactive ? 'button' : 'div';

  return (
    <Wrapper
      type={interactive ? 'button' : undefined}
      onClick={onClick}
      className={`group text-left w-full rounded-xl bg-white dark:bg-[#0C1424] border border-slate-200/85 dark:border-white/[0.08] shadow-[0_1px_2px_rgba(10,22,40,0.03)] transition-colors ${
        compact ? 'px-4 py-4' : 'px-5 py-5'
      } ${
        interactive
          ? 'cursor-pointer hover:border-slate-300 dark:hover:border-white/[0.16]'
          : 'hover:border-slate-300/80 dark:hover:border-white/[0.12]'
      } flex flex-col justify-between min-w-0`}
    >
      {/* Header Row */}
      <div className="flex items-center justify-between gap-2 min-w-0">
        <span className="text-[12.5px] font-medium text-slate-500 dark:text-slate-400 truncate">
          {label}
        </span>
        {note && (
          <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500 tabular-nums whitespace-nowrap shrink-0">
            {note}
          </span>
        )}
      </div>

      {/* Primary Figure + Micro-Sparkline */}
      <div className={`flex items-end justify-between gap-2 ${compact ? 'mt-2.5' : 'mt-3.5'}`}>
        <div className="flex items-baseline gap-1.5 min-w-0">
          <span
            className={`font-semibold tracking-[-0.03em] tabular-nums whitespace-nowrap leading-none ${
              compact ? 'text-[1.2rem] xl:text-[1.32rem]' : 'text-[1.4rem] xl:text-[1.6rem]'
            } ${VALUE_TONE_CLASSES[tone]}`}
          >
            {value}
          </span>
          {unit && (
            <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500 tracking-normal whitespace-nowrap shrink-0">
              {unit}
            </span>
          )}
        </div>

        {trend && trend.length >= 2 && <MicroSparkline data={trend} tone={tone} />}
      </div>

      {/* Subtle Hairline Footer Context */}
      {meta && (
        <div
          className={`pt-3 border-t border-slate-100 dark:border-white/[0.06] ${
            compact ? 'mt-3' : 'mt-4'
          }`}
        >
          <p className="text-[11.5px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
            {meta}
          </p>
        </div>
      )}
    </Wrapper>
  );
};
