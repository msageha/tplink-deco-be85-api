const PERCENT = 100;

/** ルーターの使用率 (0〜1 の比率) を百分率で表す */
export function formatUsage(ratio: number | null | undefined): string {
  return ratio === null || ratio === undefined ? "-" : `${Math.round(ratio * PERCENT)}%`;
}
