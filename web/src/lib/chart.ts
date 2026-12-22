/** 推移のグラフの座標・目盛り・線の計算と、時刻の表示。 */

const HOUR_MS = 3_600_000;
const HOURS_PER_DAY = 24;
const DAY_MS = HOURS_PER_DAY * HOUR_MS;
const DAYS_PER_WEEK = 7;
/** x 軸の目盛りの間隔の候補 (1 日を割り切る時間と、1・2・7 日)。幅に収まる最小のものを使う。 */
const TIME_TICK_INTERVALS_MS = [
  ...Array.from({ length: HOURS_PER_DAY }, (_, index) => index + 1)
    .filter((hours) => HOURS_PER_DAY % hours === 0)
    .map((hours) => hours * HOUR_MS),
  2 * DAY_MS,
  DAYS_PER_WEEK * DAY_MS,
];
const DECADE = 10;
/** y 軸の目盛りの間隔は、この数 × 10 の累乗から選ぶ。 */
const NICE_MULTIPLES = [1, 2, DECADE / 2, DECADE];
/**
 * 値から決める y 軸の幅の下限。描く値 (台数は 1 台、速さは Mbps の単位) の分解能より細かい幅にすると、
 * 平均のわずかな揺れが大きな変化に見え、目盛りも丸めで重なる。
 */
const MIN_VALUE_SPAN = 2;
/** 目盛りの値を、浮動小数点の誤差を消すためにこの桁 (1/1000) で丸める。 */
const TICK_PRECISION = 1000;
/** 隣り合う点が点の間隔のこの倍より離れていれば、その間は値が無いので線をつながない。 */
const GAP_FACTOR = 1.5;

/** 点の間隔 (stepMs) より大きく離れた点の間は値が無いので、そこで切った点の並び。 */
function segmentsOf(points: readonly TimedValue[], stepMs: number): TimedValue[][] {
  const segments: TimedValue[][] = [];
  let previous: number | null = null;
  for (const point of points) {
    if (previous === null || point.time - previous > stepMs * GAP_FACTOR) {
      segments.push([]);
    }
    segments.at(-1)?.push(point);
    previous = point.time;
  }
  return segments;
}

/** domain の値を range の座標に移す。 */
export interface Scale {
  domain: readonly [number, number];
  range: readonly [number, number];
}

export interface TimedValue {
  /** UNIX 時刻 (ミリ秒)。 */
  time: number;
  value: number;
}

export function project({ domain: [d0, d1], range: [r0, r1] }: Scale, value: number): number {
  return d0 === d1 ? r0 : r0 + ((value - d0) / (d1 - d0)) * (r1 - r0);
}

/** lo から hi まで step ごとの目盛り。 */
export function ticksOf([lo, hi]: readonly [number, number], step: number): number[] {
  const count = Math.round((hi - lo) / step);
  return Array.from(
    { length: count + 1 },
    (_, index) => Math.round((lo + index * step) * TICK_PRECISION) / TICK_PRECISION,
  );
}

/**
 * 値の最小から最大までを、count 前後のきりのよい目盛りで挟んだ範囲と目盛り。値が無ければ null。
 * 目盛りの間隔は minStep (台数なら 1) より細かくしない。
 */
export function valueAxisOf(
  values: readonly number[],
  { count, minStep = 0 }: { count: number; minStep?: number },
): { domain: [number, number]; ticks: number[] } | null {
  if (values.length === 0) {
    return null;
  }
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (max - min < MIN_VALUE_SPAN) {
    const middle = (min + max) / 2;
    min = middle - MIN_VALUE_SPAN / 2;
    max = middle + MIN_VALUE_SPAN / 2;
  }
  const raw = (max - min) / count;
  const magnitude = DECADE ** Math.floor(Math.log10(raw));
  const step = Math.max(
    (NICE_MULTIPLES.find((multiple) => multiple * magnitude >= raw) ?? DECADE) * magnitude,
    minStep,
  );
  const domain: [number, number] = [Math.floor(min / step) * step, Math.ceil(max / step) * step];
  return { domain, ticks: ticksOf(domain, step) };
}

/** start から end までに、maxTicks 個以内の間隔で、端末のタイムゾーンのきりのよい時刻 (0 時・正時) に置いた目盛り。 */
export function timeTicksOf(
  start: Date,
  end: Date,
  maxTicks: number,
): { ticks: Date[]; daily: boolean } {
  const span = end.getTime() - start.getTime();
  const interval =
    TIME_TICK_INTERVALS_MS.find((ms) => span / ms <= maxTicks) ??
    TIME_TICK_INTERVALS_MS.at(-1) ??
    DAY_MS;
  const daily = interval >= DAY_MS;
  const cursor = new Date(start);
  cursor.setHours(0, 0, 0, 0);
  const ticks: Date[] = [];
  while (cursor <= end) {
    if (cursor >= start) {
      ticks.push(new Date(cursor));
    }
    // 日・時の単位で進め、夏時間の切り替えがあっても目盛りを 0 時・正時に保つ。
    if (daily) {
      cursor.setDate(cursor.getDate() + interval / DAY_MS);
    } else {
      cursor.setHours(cursor.getHours() + interval / HOUR_MS);
    }
  }
  return { ticks, daily };
}

/** x 軸の目盛りの文字。日ごとの目盛りと、日の変わり目 (0 時) は日付にする。 */
export function formatTick(time: Date, daily: boolean): string {
  if (daily || time.getHours() === 0) {
    return time.toLocaleDateString([], { month: "numeric", day: "numeric" });
  }
  return time.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function formatTime(time: Date): string {
  return time.toLocaleString([], {
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * 折れ線の SVG の path と、前後に値が無いので線にならない点。
 * 値の無い間はつながず、線にならない点は呼び出し側が点で描く。
 */
export function lineOf(
  points: readonly TimedValue[],
  { x, y, stepMs }: { x: Scale; y: Scale; stepMs: number },
): { path: string; isolated: TimedValue[] } {
  let path = "";
  const isolated: TimedValue[] = [];
  for (const segment of segmentsOf(points, stepMs)) {
    const [only] = segment;
    if (segment.length === 1 && only !== undefined) {
      isolated.push(only);
    } else {
      path += segment
        .map(
          ({ time, value }, index) =>
            `${index === 0 ? "M" : "L"}${project(x, time).toFixed(1)},${project(y, value).toFixed(1)}`,
        )
        .join("");
    }
  }
  return { path, isolated };
}

/** pointer (x 座標) に最も近い時刻の、times の中の位置。times が空なら null。 */
export function nearestIndex(times: readonly number[], x: Scale, pointer: number): number | null {
  let nearest: number | null = null;
  let distance = Number.POSITIVE_INFINITY;
  for (const [index, time] of times.entries()) {
    const current = Math.abs(project(x, time) - pointer);
    if (current < distance) {
      nearest = index;
      distance = current;
    }
  }
  return nearest;
}
