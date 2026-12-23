import { type ReactNode, useState } from "react";

import { type History, type HistoryPoint, HistoryRange } from "@/api/generated";
import { type ChartSeries, Legend, LineChart } from "@/components/LineChart";
import { ProblemText } from "@/components/ProblemText";
import { useHistory } from "@/components/useHistory";
import { formatTime } from "@/lib/chart";

const MS_PER_SECOND = 1000;
const KBPS_PER_MBPS = 1000;
const PERCENT = 100;
const PERCENT_AXIS = { domain: [0, PERCENT], step: 25 } as const;

const RANGE_LABELS: Record<HistoryRange, string> = {
  "6h": "6 時間",
  "24h": "24 時間",
  "7d": "7 日",
  "30d": "30 日",
};

/** 推移の 1 つの値。グラフの系列と表の列に使う。points は表示の単位に直した値。 */
interface Measure {
  label: string;
  points: (history: History) => readonly HistoryPoint[];
  format: (value: number) => string;
}

function scaled(points: readonly HistoryPoint[], factor: number): HistoryPoint[] {
  return points.map(({ time, value }) => ({ time, value: value * factor }));
}

const formatMbps = (value: number) => `${value.toFixed(1)} Mbps`;
const formatPercent = (value: number) => `${Math.round(value)}%`;
// 途切れが短くても 100% と出さないよう、四捨五入せずに切り捨てる。
const formatUptime = (value: number) => `${Math.floor(value * 10) / 10}%`;
const formatCount = (value: number) => `${Number(value.toFixed(1))} 台`;

const TRAFFIC: readonly Measure[] = [
  { label: "下り", points: (h) => scaled(h.down_kbps, 1 / KBPS_PER_MBPS), format: formatMbps },
  { label: "上り", points: (h) => scaled(h.up_kbps, 1 / KBPS_PER_MBPS), format: formatMbps },
];
const SPEEDTEST: readonly Measure[] = [
  {
    label: "測った下り",
    points: (h) => scaled(h.speedtest_down_kbps, 1 / KBPS_PER_MBPS),
    format: formatMbps,
  },
  {
    label: "測った上り",
    points: (h) => scaled(h.speedtest_up_kbps, 1 / KBPS_PER_MBPS),
    format: formatMbps,
  },
];
const INTERNET: Measure = {
  label: "インターネット",
  points: (h) => scaled(h.internet_online, PERCENT),
  format: formatUptime,
};
const CLIENTS: Measure = {
  label: "機器",
  points: (h) => h.online_clients,
  format: formatCount,
};
const NODES: Measure = { label: "Deco", points: (h) => h.online_nodes, format: formatCount };
const USAGE: readonly Measure[] = [
  { label: "CPU", points: (h) => scaled(h.cpu_usage_ratio, PERCENT), format: formatPercent },
  {
    label: "メモリ",
    points: (h) => scaled(h.memory_usage_ratio, PERCENT),
    format: formatPercent,
  },
];
const MEASURES: readonly Measure[] = [...TRAFFIC, ...SPEEDTEST, INTERNET, CLIENTS, NODES, ...USAGE];

function seriesOf(history: History, measures: readonly Measure[]): ChartSeries[] {
  return measures.map(({ label, points }) => ({ label, points: points(history) }));
}

function Chart({
  title,
  hint,
  children,
  measures,
}: {
  title: string;
  hint: string;
  children: ReactNode;
  measures: readonly Measure[];
}) {
  return (
    <figure className="flex flex-col gap-2">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span>
          <span className="block font-semibold">{title}</span>
          <span className="muted block text-sm">{hint}</span>
        </span>
        {measures.length > 1 && <Legend labels={measures.map(({ label }) => label)} />}
      </figcaption>
      {children}
    </figure>
  );
}

/** グラフの値を、時刻の新しい順に並べた表。 */
function HistoryTable({ history }: { history: History }) {
  const byColumn = MEASURES.map((measure) => ({
    ...measure,
    values: new Map(measure.points(history).map(({ time, value }) => [Date.parse(time), value])),
  }));
  const times = [...new Set(byColumn.flatMap(({ values }) => [...values.keys()]))].sort(
    (a, b) => b - a,
  );
  return (
    <details className="text-sm">
      <summary className="cursor-pointer">数値を表で見る</summary>
      <div className="mt-2 max-h-80 overflow-auto">
        <table className="w-full text-right tabular-nums">
          <thead className="sticky top-0 bg-white dark:bg-slate-900">
            <tr>
              <th className="px-2 py-1 text-left font-medium" scope="col">
                時刻
              </th>
              {byColumn.map(({ label }) => (
                <th className="whitespace-nowrap px-2 py-1 font-medium" key={label} scope="col">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {times.map((time) => (
              <tr className="border-slate-100 border-t dark:border-slate-800" key={time}>
                <th className="whitespace-nowrap px-2 py-1 text-left font-normal" scope="row">
                  {formatTime(new Date(time))}
                </th>
                {byColumn.map(({ label, values, format }) => {
                  const value = values.get(time);
                  return (
                    <td className="whitespace-nowrap px-2" key={label}>
                      {value === undefined ? "—" : format(value)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function Charts({ history }: { history: History }) {
  const range = {
    start: new Date(history.start),
    end: new Date(history.end),
    stepMs: history.step_seconds * MS_PER_SECOND,
  };
  const chart = (
    measures: readonly Measure[],
    {
      title,
      hint,
      axis,
    }: {
      title: string;
      hint: string;
      /** percent は 0〜100% で固定し、count は 1 台より細かい目盛りにしない。省くと値から決める。 */
      axis?: "percent" | "count";
    },
  ) => (
    <Chart hint={hint} measures={measures} title={title}>
      <LineChart
        {...range}
        formatValue={measures[0]?.format ?? String}
        series={seriesOf(history, measures)}
        title={title}
        {...(axis === "percent" && { valueAxis: PERCENT_AXIS })}
        {...(axis === "count" && { minValueStep: 1 })}
      />
    </Chart>
  );
  return (
    <>
      {chart(TRAFFIC, {
        title: "通信量 (Mbps)",
        hint: "つながっている機器の通信量の合計。機器どうしの家の中の通信も含みます",
      })}
      {chart(SPEEDTEST, {
        title: "回線の速さ (Mbps)",
        hint: "その時点で最後に測ったスピードテストの結果",
      })}
      {chart([INTERNET], {
        title: "インターネットにつながっていた割合 (%)",
        hint: "100% より低いところは、回線が切れていた時間があります",
        axis: "percent",
      })}
      {chart([CLIENTS], {
        title: "つながっている機器 (台)",
        hint: "オンラインの機器の数",
        axis: "count",
      })}
      {chart([NODES], {
        title: "オンラインの Deco (台)",
        hint: "動いている Wi-Fi ルーターの数",
        axis: "count",
      })}
      {chart(USAGE, {
        title: "Deco の CPU・メモリ (%)",
        hint: "ルーターの処理と作業領域の混み具合",
        axis: "percent",
      })}
      <HistoryTable history={history} />
    </>
  );
}

/**
 * ネットワークの状態の推移。API が推移を出せない (記録先が設定されていない) ときと、
 * 出せるかが応答で分かるまでは何も出さない (出せない環境で、欄が一瞬出て消えないように)。
 */
export function HistoryPanel() {
  const [range, setRange] = useState<HistoryRange>("24h");
  const { history: latest, stale, problem, loading, available } = useHistory(range);
  if (available !== true) {
    return null;
  }
  // 選んだ期間を読めなかったときは、前の期間のグラフを今の期間のものと取り違えないよう出さない。
  const history = stale && problem !== null ? null : latest;
  return (
    <section aria-busy={loading || undefined} aria-label="推移" className="card space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="card-title">推移</h2>
        <fieldset className="flex flex-wrap gap-1">
          <legend className="sr-only">期間</legend>
          {Object.values(HistoryRange).map((value) => (
            <button
              aria-pressed={value === range}
              className={`button ${value === range ? "button-primary" : ""}`}
              key={value}
              onClick={() => setRange(value)}
              type="button"
            >
              {RANGE_LABELS[value]}
            </button>
          ))}
        </fieldset>
      </div>
      {problem !== null && (
        <div className="text-red-700 dark:text-red-300">
          <ProblemText problem={problem} />
        </div>
      )}
      {history !== null && (
        // 期間を変えて読み直している間は、前の期間のグラフを薄くして残す。
        <div className={`space-y-6 transition-opacity ${stale ? "opacity-60" : ""}`}>
          <Charts history={history} />
        </div>
      )}
    </section>
  );
}
