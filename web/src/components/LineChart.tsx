import { useEffect, useRef, useState } from "react";

import type { HistoryPoint } from "@/api/generated";
import {
  formatTick,
  formatTime,
  lineOf,
  nearestTime,
  project,
  type Scale,
  type TimedValue,
  ticksOf,
  timeTicksOf,
  valueAxisOf,
} from "@/lib/chart";

/**
 * 系列の色。この順に割り当てる (色覚の違いがあっても隣り合う色を見分けられる順で、dark は同じ色相を暗い背景向けに選び直した値)。
 * light の 2・3 番目は白い背景との contrast が 3:1 に届かないので、凡例・値の行・表でも系列を示す。
 */
const SERIES_COLORS = [
  {
    line: "stroke-[#257de0] dark:stroke-[#338ced]",
    marker: "fill-[#257de0] dark:fill-[#338ced]",
    key: "bg-[#257de0] dark:bg-[#338ced]",
  },
  {
    line: "stroke-[#f47230] dark:stroke-[#e76624]",
    marker: "fill-[#f47230] dark:fill-[#e76624]",
    key: "bg-[#f47230] dark:bg-[#e76624]",
  },
  {
    line: "stroke-[#00b894] dark:stroke-[#00a888]",
    marker: "fill-[#00b894] dark:fill-[#00a888]",
    key: "bg-[#00b894] dark:bg-[#00a888]",
  },
] as const;

/** 描画の高さ (px)。HTML の style 属性は CSP (default-src 'self') が止めるので、外側の高さは同じ値の class (h-48) で決める。 */
const HEIGHT = 192;
const MARGIN = { top: 8, right: 12, bottom: 24, left: 36 };
/** 軸の文字と軸の間 (px)。 */
const LABEL_GAP = 6;
/** x 軸の目盛り 1 つあたりに確保する幅 (px)。 */
const TIME_TICK_SPACING = 72;
const VALUE_TICKS = 4;
const MARKER_RADIUS = 4;
/** 前後に値が無く線にならない点の半径 (px)。線と同じ太さに見える点にする。 */
const ISOLATED_RADIUS = 2;

interface Props {
  /** グラフの名前。単系列では、何を描いているかをこれが示す。 */
  title: string;
  /** 3 系列まで。 */
  series: readonly ChartSeries[];
  start: Date;
  end: Date;
  /** 点の間隔 (ミリ秒)。 */
  stepMs: number;
  /** y 軸の範囲と目盛りの間隔。省くと値から決める。 */
  valueAxis?: { domain: readonly [number, number]; step: number };
  /** valueAxis を省いたときの、y 軸の目盛りの間隔の下限 (台数なら 1)。 */
  minValueStep?: number;
  formatValue: (value: number) => string;
}

interface ParsedSeries {
  label: string;
  points: TimedValue[];
}

/** 要素の幅を、変わるたびに読み直す。描くまでは 0。 */
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (element === null) {
      return;
    }
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) {
        setWidth(entry.contentRect.width);
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

function valueAt(points: readonly TimedValue[], time: number): number | undefined {
  return points.find((point) => point.time === time)?.value;
}

/** 選んだ時刻 (選んでいなければ最新) の、各系列の値。 */
function Readout({
  series,
  time,
  formatValue,
}: {
  series: readonly ParsedSeries[];
  time: number | undefined;
  formatValue: Props["formatValue"];
}) {
  return (
    <p className="flex min-h-6 flex-wrap items-center gap-x-4 text-sm">
      {time !== undefined && (
        <>
          <span className="text-slate-600 dark:text-slate-300">{formatTime(new Date(time))}</span>
          {series.map(({ label, points }, index) => {
            const value = valueAt(points, time);
            return (
              <span className="flex items-center gap-1.5 whitespace-nowrap" key={label}>
                <span
                  aria-hidden="true"
                  className={`h-0.5 w-3 rounded-full ${SERIES_COLORS[index]?.key ?? ""}`}
                />
                {series.length > 1 && (
                  <span className="text-slate-600 dark:text-slate-300">{label}</span>
                )}
                <span className="font-semibold tabular-nums">
                  {value === undefined ? "記録なし" : formatValue(value)}
                </span>
              </span>
            );
          })}
        </>
      )}
    </p>
  );
}

export interface ChartSeries {
  label: string;
  points: readonly HistoryPoint[];
}

/** 時刻の推移の折れ線グラフ。ポインターかキーボード (左右の矢印) で選んだ時刻の値を、グラフの上に出す。 */
export function LineChart({
  title,
  series,
  start,
  end,
  stepMs,
  valueAxis,
  minValueStep = 0,
  formatValue,
}: Props) {
  const { ref, width } = useWidth<HTMLDivElement>();
  // 読み直して点が入れ替わっても同じ点を指すよう、times の中の位置ではなく時刻 (UNIX 時刻のミリ秒) で持つ。
  const [selected, setSelected] = useState<number | null>(null);

  const parsed: ParsedSeries[] = series.map(({ label, points }) => ({
    label,
    points: points.map(({ time, value }) => ({ time: Date.parse(time), value })),
  }));
  // いずれかの系列に点がある時刻。系列どうしは同じ間隔の時刻に点を持つ。
  const times = [...new Set(parsed.flatMap(({ points }) => points.map(({ time }) => time)))].sort(
    (a, b) => a - b,
  );
  const yAxis =
    valueAxis === undefined
      ? valueAxisOf(
          parsed.flatMap(({ points }) => points.map(({ value }) => value)),
          { count: VALUE_TICKS, minStep: minValueStep },
        )
      : { domain: valueAxis.domain, ticks: ticksOf(valueAxis.domain, valueAxis.step) };
  const x: Scale = {
    domain: [start.getTime(), end.getTime()],
    range: [MARGIN.left, Math.max(MARGIN.left, width - MARGIN.right)],
  };
  const y: Scale = {
    domain: yAxis?.domain ?? [0, 1],
    range: [HEIGHT - MARGIN.bottom, MARGIN.top],
  };
  const timeTicks = timeTicksOf(
    start,
    end,
    Math.floor((x.range[1] - x.range[0]) / TIME_TICK_SPACING),
  );
  const lastIndex = times.length - 1;
  // 選んだ点が期間から外れて無くなれば、選んでいないときと同じ最新の点にする。
  const selectedIndex = selected === null ? -1 : times.indexOf(selected);
  const index = selectedIndex === -1 ? lastIndex : selectedIndex;
  const shownTime = times[index];
  const shownText =
    shownTime === undefined
      ? undefined
      : [
          formatTime(new Date(shownTime)),
          ...parsed.map(({ label, points }) => {
            const value = valueAt(points, shownTime);
            return `${label} ${value === undefined ? "記録なし" : formatValue(value)}`;
          }),
        ].join("、");

  return (
    <div className="flex flex-col gap-1">
      <Readout formatValue={formatValue} series={parsed} time={shownTime} />
      <div className="relative h-48" ref={ref}>
        {width > 0 && (
          <svg aria-hidden="true" className="absolute inset-0" height={HEIGHT} width={width}>
            {yAxis?.ticks.map((tick) => (
              <g key={tick}>
                <line
                  className="stroke-slate-200 dark:stroke-slate-700"
                  x1={x.range[0]}
                  x2={x.range[1]}
                  y1={project(y, tick)}
                  y2={project(y, tick)}
                />
                <text
                  className="fill-slate-500 text-xs tabular-nums dark:fill-slate-400"
                  dominantBaseline="middle"
                  textAnchor="end"
                  x={x.range[0] - LABEL_GAP}
                  y={project(y, tick)}
                >
                  {tick}
                </text>
              </g>
            ))}
            {timeTicks.ticks.map((tick) => (
              <text
                className="fill-slate-500 text-xs tabular-nums dark:fill-slate-400"
                key={tick.getTime()}
                textAnchor="middle"
                x={project(x, tick.getTime())}
                y={HEIGHT - LABEL_GAP}
              >
                {formatTick(tick, timeTicks.daily)}
              </text>
            ))}
            {selectedIndex !== -1 && shownTime !== undefined && (
              <line
                className="stroke-slate-400 dark:stroke-slate-500"
                x1={project(x, shownTime)}
                x2={project(x, shownTime)}
                y1={y.range[1]}
                y2={y.range[0]}
              />
            )}
            {parsed.map(({ label, points }, seriesIndex) => {
              const value = shownTime === undefined ? undefined : valueAt(points, shownTime);
              const color = SERIES_COLORS[seriesIndex];
              const line = lineOf(points, { x, y, stepMs });
              return (
                <g key={label}>
                  <path
                    className={color?.line}
                    d={line.path}
                    fill="none"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                  />
                  {line.isolated.map((point) => (
                    <circle
                      className={color?.marker}
                      cx={project(x, point.time)}
                      cy={project(y, point.value)}
                      key={point.time}
                      r={ISOLATED_RADIUS}
                    />
                  ))}
                  {shownTime !== undefined && value !== undefined && (
                    // 線と重なっても見えるよう、背景色の縁を付ける。
                    <circle
                      className={`stroke-white dark:stroke-slate-900 ${color?.marker ?? ""}`}
                      cx={project(x, shownTime)}
                      cy={project(y, value)}
                      r={MARKER_RADIUS}
                      strokeWidth={2}
                    />
                  )}
                </g>
              );
            })}
          </svg>
        )}
        {times.length === 0 ? (
          <p className="absolute inset-0 flex items-center justify-center text-slate-600 text-sm dark:text-slate-300">
            この期間の記録はありません
          </p>
        ) : (
          <div
            aria-label={`${title}のグラフ。左右の矢印キーで時刻を選ぶ`}
            aria-valuemax={lastIndex}
            aria-valuemin={0}
            aria-valuenow={index}
            aria-valuetext={shownText}
            // 縦のスクロールはブラウザに任せ、横の動きだけで時刻を選ぶ。
            className="absolute inset-0 touch-pan-y rounded-lg focus-visible:outline-2 focus-visible:outline-sky-600"
            onBlur={() => setSelected(null)}
            onKeyDown={(event) => {
              const next = {
                ArrowLeft: index - 1,
                ArrowRight: index + 1,
                Home: 0,
                End: lastIndex,
              }[event.key];
              if (next !== undefined) {
                event.preventDefault();
                setSelected(times[Math.max(0, Math.min(lastIndex, next))] ?? null);
              }
            }}
            onPointerLeave={() => setSelected(null)}
            onPointerMove={(event) =>
              setSelected(
                nearestTime(
                  times,
                  x,
                  event.clientX - event.currentTarget.getBoundingClientRect().left,
                ),
              )
            }
            role="slider"
            tabIndex={0}
          />
        )}
      </div>
    </div>
  );
}

/** 凡例。2 系列以上のグラフに付ける (色だけで系列を見分けさせない)。 */
export function Legend({ labels }: { labels: readonly string[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-slate-700 text-sm dark:text-slate-200">
      {labels.map((label, index) => (
        <li className="flex items-center gap-2" key={label}>
          <span
            aria-hidden="true"
            className={`h-0.5 w-4 rounded-full ${SERIES_COLORS[index]?.key ?? ""}`}
          />
          {label}
        </li>
      ))}
    </ul>
  );
}
