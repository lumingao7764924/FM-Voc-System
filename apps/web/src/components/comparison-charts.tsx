import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';

const LEFT_COLOR = '#94a3b8';
const RIGHT_COLOR = '#38bdf8';

type Tip = { x: number; y: number; text: string } | null;

function niceMax(value: number) {
  if (value <= 0) return 1;
  const pow = Math.pow(10, Math.floor(Math.log10(value)));
  const scaled = value / pow;
  const nice = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 5 ? 5 : 10;
  return nice * pow;
}

function formatTick(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function useElementWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setWidth(el.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

function Legend({ leftLabel, rightLabel }: { leftLabel: string; rightLabel: string }) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
      <span className="inline-flex items-center gap-1.5">
        <span className="size-2.5 rounded-sm" style={{ background: LEFT_COLOR }} />
        {leftLabel}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="size-2.5 rounded-sm" style={{ background: RIGHT_COLOR }} />
        {rightLabel}
      </span>
    </div>
  );
}

function ChartFrame({
  title,
  leftLabel,
  rightLabel,
  children,
}: {
  title: string;
  leftLabel: string;
  rightLabel: string;
  children: ReactNode;
}) {
  return (
    <div className="w-full rounded-md border bg-card p-3">
      <p className="mb-1 text-sm font-medium">{title}</p>
      <Legend leftLabel={leftLabel} rightLabel={rightLabel} />
      {children}
    </div>
  );
}

function TipBox({ tip }: { tip: Tip }) {
  if (!tip) return null;
  return (
    <div
      className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-md border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md"
      style={{ left: tip.x, top: tip.y - 6 }}
    >
      {tip.text}
    </div>
  );
}

function placeTip(
  event: MouseEvent<SVGElement>,
  text: string,
  setTip: (tip: Tip) => void,
) {
  const bounds = (event.currentTarget.ownerSVGElement ?? event.currentTarget).getBoundingClientRect();
  const host = event.currentTarget.closest('[data-chart]')?.getBoundingClientRect();
  if (!host) return;
  setTip({
    x: bounds.left - host.left + bounds.width / 2,
    y: bounds.top - host.top,
    text,
  });
}

/** 类目多时用横向条，铺满卡片宽度，名称完整显示。 */
function HorizontalBars({
  categories,
  leftLabel,
  rightLabel,
  leftValues,
  rightValues,
  max,
}: {
  categories: string[];
  leftLabel: string;
  rightLabel: string;
  leftValues: number[];
  rightValues: number[];
  max: number;
}) {
  const ticks = [0, max / 2, max];
  return (
    <div className="w-full">
      <div className="space-y-3">
        {categories.map((name, index) => (
          <div key={`${name}-${index}`} className="flex items-center gap-3">
            <p className="w-36 shrink-0 text-right text-xs leading-5 text-foreground sm:w-44" title={name}>
              {name}
            </p>
            <div className="min-w-0 flex-1 space-y-1">
              <BarLane
                value={leftValues[index] ?? 0}
                max={max}
                color={LEFT_COLOR}
                label={`${leftLabel} · ${name}`}
              />
              <BarLane
                value={rightValues[index] ?? 0}
                max={max}
                color={RIGHT_COLOR}
                label={`${rightLabel} · ${name}`}
              />
            </div>
          </div>
        ))}
      </div>
      <div className="mt-2 flex gap-3">
        <div className="w-36 shrink-0 sm:w-44" />
        <div className="flex min-w-0 flex-1 gap-2">
          <div className="relative h-4 min-w-0 flex-1 text-[11px] text-muted-foreground">
            {ticks.map((tick, index) => (
              <span
                key={tick}
                className={
                  index === 0
                    ? 'absolute left-0'
                    : index === ticks.length - 1
                      ? 'absolute right-0'
                      : 'absolute left-1/2 -translate-x-1/2'
                }
              >
                {formatTick(tick)}
              </span>
            ))}
          </div>
          <div className="w-10 shrink-0" />
        </div>
      </div>
    </div>
  );
}

function BarLane({
  value,
  max,
  color,
  label,
}: {
  value: number;
  max: number;
  color: string;
  label: string;
}) {
  const pct = max <= 0 ? 0 : Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div className="flex items-center gap-2" title={`${label} · ${formatTick(value)}`}>
      <div className="h-2 min-w-0 flex-1 rounded-full bg-muted">
        <div
          className="h-full rounded-full"
          style={{
            width: value <= 0 ? '0%' : `max(${pct}%, 3px)`,
            background: color,
          }}
        />
      </div>
      <span className="w-10 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">
        {formatTick(value)}
      </span>
    </div>
  );
}

/** 两组柱状图。类目少时竖向铺满宽度，类目多时横向。 */
export function GroupedBarChart({
  title,
  categories,
  leftLabel,
  rightLabel,
  leftValues,
  rightValues,
}: {
  title: string;
  categories: string[];
  leftLabel: string;
  rightLabel: string;
  leftValues: number[];
  rightValues: number[];
}) {
  const [tip, setTip] = useState<Tip>(null);
  const [hostRef, width] = useElementWidth();
  if (!categories.length) return null;
  const horizontal = categories.length > 4;
  const max = niceMax(Math.max(0, ...leftValues, ...rightValues));
  const height = 240;
  const padL = 40;
  const padR = 8;
  const plotW = Math.max(1, width - padL - padR);
  const plotH = 168;
  const ticks = [0, max / 2, max];

  return (
    <ChartFrame title={title} leftLabel={leftLabel} rightLabel={rightLabel}>
      <div ref={hostRef} className="relative w-full" data-chart>
        {horizontal ? (
          <HorizontalBars
            categories={categories}
            leftLabel={leftLabel}
            rightLabel={rightLabel}
            leftValues={leftValues}
            rightValues={rightValues}
            max={max}
          />
        ) : width > 0 ? (
          <svg
            width={width}
            height={height}
            viewBox={`0 0 ${width} ${height}`}
            className="block"
            role="img"
            aria-label={title}
          >
            {ticks.map((tick) => {
              const y = 16 + plotH - (tick / max) * plotH;
              return (
                <g key={tick}>
                  <line
                    x1={padL}
                    x2={padL + plotW}
                    y1={y}
                    y2={y}
                    className="stroke-border"
                    strokeWidth="1"
                  />
                  <text x={padL - 6} y={y + 4} textAnchor="end" className="fill-muted-foreground text-[11px]">
                    {formatTick(tick)}
                  </text>
                </g>
              );
            })}
            {categories.map((name, index) => {
              const groupW = plotW / categories.length;
              const x = padL + index * groupW;
              const barW = Math.min(28, groupW * 0.22);
              const leftH = (leftValues[index]! / max) * plotH;
              const rightH = (rightValues[index]! / max) * plotH;
              const leftX = x + groupW / 2 - barW - 3;
              const rightX = x + groupW / 2 + 3;
              const base = 16 + plotH;
              return (
                <g key={name}>
                  <rect
                    x={leftX}
                    y={base - leftH}
                    width={barW}
                    height={Math.max(leftH, 0)}
                    rx="2"
                    fill={LEFT_COLOR}
                    onMouseEnter={(event) =>
                      placeTip(event, `${leftLabel} · ${name} · ${leftValues[index]}`, setTip)
                    }
                    onMouseLeave={() => setTip(null)}
                  />
                  <rect
                    x={rightX}
                    y={base - rightH}
                    width={barW}
                    height={Math.max(rightH, 0)}
                    rx="2"
                    fill={RIGHT_COLOR}
                    onMouseEnter={(event) =>
                      placeTip(event, `${rightLabel} · ${name} · ${rightValues[index]}`, setTip)
                    }
                    onMouseLeave={() => setTip(null)}
                  />
                  <text
                    x={x + groupW / 2}
                    y={base + 22}
                    textAnchor="middle"
                    className="fill-muted-foreground text-[11px]"
                  >
                    {name}
                  </text>
                </g>
              );
            })}
          </svg>
        ) : (
          <div className="h-60 w-full" />
        )}
        <TipBox tip={tip} />
      </div>
    </ChartFrame>
  );
}

export function DailyLineChart({
  title,
  leftLabel,
  rightLabel,
  labels,
  leftValues,
  rightValues,
}: {
  title: string;
  leftLabel: string;
  rightLabel: string;
  labels: string[];
  leftValues: Array<number | null>;
  rightValues: Array<number | null>;
}) {
  const [tip, setTip] = useState<Tip>(null);
  const [hostRef, width] = useElementWidth();
  if (!labels.length) return null;
  const max = niceMax(
    Math.max(0, ...leftValues.map((n) => n ?? 0), ...rightValues.map((n) => n ?? 0)),
  );
  const height = 240;
  const padL = 40;
  const padR = 12;
  const top = 16;
  const plotW = Math.max(1, width - padL - padR);
  const plotH = 168;
  const step = labels.length === 1 ? 0 : plotW / (labels.length - 1);
  const ticks = [0, max / 2, max];
  const labelStep = labels.length > 12 ? Math.ceil(labels.length / 8) : 1;

  function points(values: Array<number | null>) {
    return values.map((value, index) => {
      if (value == null) return null;
      const x = padL + index * step;
      const y = top + plotH - (value / max) * plotH;
      return { x, y, value, index };
    });
  }

  function path(values: Array<number | null>) {
    let d = '';
    let open = false;
    points(values).forEach((point) => {
      if (!point) {
        open = false;
        return;
      }
      d += `${open ? 'L' : 'M'}${point.x},${point.y} `;
      open = true;
    });
    return d.trim();
  }

  return (
    <ChartFrame title={title} leftLabel={leftLabel} rightLabel={rightLabel}>
      <div ref={hostRef} className="relative w-full" data-chart>
        {width > 0 ? (
          <svg
            width={width}
            height={height}
            viewBox={`0 0 ${width} ${height}`}
            className="block"
            role="img"
            aria-label={title}
          >
            {ticks.map((tick) => {
              const y = top + plotH - (tick / max) * plotH;
              return (
                <g key={tick}>
                  <line
                    x1={padL}
                    x2={padL + plotW}
                    y1={y}
                    y2={y}
                    className="stroke-border"
                    strokeWidth="1"
                  />
                  <text x={padL - 6} y={y + 4} textAnchor="end" className="fill-muted-foreground text-[11px]">
                    {formatTick(tick)}
                  </text>
                </g>
              );
            })}
            <path d={path(leftValues)} fill="none" stroke={LEFT_COLOR} strokeWidth="2" />
            <path d={path(rightValues)} fill="none" stroke={RIGHT_COLOR} strokeWidth="2" />
            {points(leftValues).map((point) =>
              point ? (
                <circle
                  key={`l-${point.index}`}
                  cx={point.x}
                  cy={point.y}
                  r="3.5"
                  fill={LEFT_COLOR}
                  onMouseEnter={(event) =>
                    placeTip(event, `${leftLabel} · ${labels[point.index]} · ${point.value}`, setTip)
                  }
                  onMouseLeave={() => setTip(null)}
                />
              ) : null,
            )}
            {points(rightValues).map((point) =>
              point ? (
                <circle
                  key={`r-${point.index}`}
                  cx={point.x}
                  cy={point.y}
                  r="3.5"
                  fill={RIGHT_COLOR}
                  onMouseEnter={(event) =>
                    placeTip(event, `${rightLabel} · ${labels[point.index]} · ${point.value}`, setTip)
                  }
                  onMouseLeave={() => setTip(null)}
                />
              ) : null,
            )}
            {labels.map((label, index) =>
              index % labelStep === 0 ? (
                <text
                  key={label + index}
                  x={padL + index * step}
                  y="214"
                  textAnchor="middle"
                  className="fill-muted-foreground text-[11px]"
                >
                  {label}
                </text>
              ) : null,
            )}
          </svg>
        ) : (
          <div className="h-60 w-full" />
        )}
        <TipBox tip={tip} />
      </div>
    </ChartFrame>
  );
}
