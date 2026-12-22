const PERCENT = 100;
const KBPS_PER_MBPS = 1000;

/** ルーターの使用率 (0〜1 の比率) を百分率で表す */
export function formatUsage(ratio: number | null | undefined): string {
  return ratio === null || ratio === undefined ? "-" : `${Math.round(ratio * PERCENT)}%`;
}

/** ルーターが報告する速さ (kbps) を、読みやすい単位で表す */
export function formatRate(kbps: number | null | undefined): string {
  if (kbps === null || kbps === undefined || kbps < 0) {
    return "-";
  }
  return kbps >= KBPS_PER_MBPS ? `${(kbps / KBPS_PER_MBPS).toFixed(1)} Mbps` : `${kbps} kbps`;
}
