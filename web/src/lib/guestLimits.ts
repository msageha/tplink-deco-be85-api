import { postAppWirelessWlanRead, type WifiBand, type WirelessSettings } from "@/api/generated";
import { isRecord } from "@/lib/record";

const SECONDS_PER_MINUTE = 60;
// 帯域の上限の単位。Deco アプリは 1 Mbps を 1024 として kbps で持つ。
const KBPS_PER_MBPS = 1024;
const BANDS: WifiBand[] = ["band2_4", "band5_1", "band6"];

function numberValue(value: unknown): number | null {
  const parsed = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : null;
}

function toLimits(guest: Record<string, unknown>): GuestLimitSetting {
  const limit = isRecord(guest["bandwidth_limit"]) ? guest["bandwidth_limit"] : {};
  const remaining = numberValue(guest["remain_time"]);
  return {
    duration: numberValue(guest["access_duration"]) ?? UNLIMITED,
    remaining: remaining !== null && remaining >= 0 ? remaining : null,
    isolation: guest["host_isolation"] === true,
    limitEnabled: limit["enable"] === true,
    downstream: numberValue(limit["downstream_bandwidth"]) ?? 0,
    upstream: numberValue(limit["upstream_bandwidth"]) ?? 0,
  };
}

export const UNLIMITED = -1;
// Deco アプリが選ばせる期間 (秒)。
export const DURATIONS: { seconds: number; label: string }[] = [
  { seconds: 3600, label: "1 時間" },
  { seconds: 14_400, label: "4 時間" },
  { seconds: 86_400, label: "1 日" },
  { seconds: UNLIMITED, label: "ずっと" },
];

/** 1 つの帯域のゲスト Wi-Fi の使わせ方 */
export interface GuestLimitSetting {
  /** 有効にしておく期間 (秒)。-1 は無期限 */
  duration: number;
  /** 期間の残り (秒)。無期限か、ルーターが返さなければ null */
  remaining: number | null;
  isolation: boolean;
  limitEnabled: boolean;
  /** 帯域の上限 (kbps) */
  downstream: number;
  upstream: number;
}

/** 画面で選んだ値。上限は入力し直したときだけ値を持つ (入力し直していない上限は、帯域ごとの今の値のまま) */
export interface GuestLimitTarget {
  duration: number;
  isolation: boolean;
  limitEnabled: boolean;
  downstream: number | null;
  upstream: number | null;
}

export interface BandLimits {
  band: WifiBand;
  limits: GuestLimitSetting;
}

/** ゲストを別扱いしない (ほかの帯域とまとめて切り替える) 帯域ごとの、ゲストの使わせ方 */
export async function loadGuestLimits(signal?: AbortSignal): Promise<BandLimits[]> {
  const wlan = await postAppWirelessWlanRead({}, signal === undefined ? {} : { signal });
  if (!isRecord(wlan)) {
    throw new Error("Wi-Fi setting is not an object");
  }
  return BANDS.flatMap((band) => {
    const config = wlan[band];
    const guest = isRecord(config) ? config["guest"] : undefined;
    return isRecord(guest) && guest["is_separate"] !== true
      ? [{ band, limits: toLimits(guest) }]
      : [];
  });
}

export function durationLabel(seconds: number): string {
  if (seconds === UNLIMITED) {
    return "ずっと";
  }
  const preset = DURATIONS.find((option) => option.seconds === seconds);
  return preset?.label ?? `${Math.round(seconds / SECONDS_PER_MINUTE)} 分`;
}

export function mbps(kbps: number): number {
  return Number((kbps / KBPS_PER_MBPS).toFixed(1));
}

/** 1 つの帯域に送る設定。その帯域の今の値と違う項目だけを入れる */
export function bandSettings(
  current: GuestLimitSetting,
  target: GuestLimitTarget,
): WirelessSettings {
  const settings: WirelessSettings = {};
  if (target.duration !== current.duration) {
    settings.access_duration = target.duration;
  }
  if (target.isolation !== current.isolation) {
    settings.host_isolation = target.isolation;
  }
  // ルーターは上限の 3 つ (有効か・下り・上り) のどれかが欠けた書き込みを拒むので、上限を変えるときは 3 つをそろえて送る。
  // 入力し直していない上限は、この帯域の今の値にする。
  const limit = {
    enable: target.limitEnabled,
    downstream_bandwidth: target.limitEnabled
      ? (target.downstream ?? current.downstream)
      : current.downstream,
    upstream_bandwidth: target.limitEnabled
      ? (target.upstream ?? current.upstream)
      : current.upstream,
  };
  const limitChanged =
    limit.enable !== current.limitEnabled ||
    limit.downstream_bandwidth !== current.downstream ||
    limit.upstream_bandwidth !== current.upstream;
  if (limitChanged) {
    settings.bandwidth_limit = limit;
  }
  return settings;
}

/** 確認の画面に出す、選んだ値の説明 */
export function describeTarget(target: GuestLimitTarget): string {
  const parts = [
    `有効にしておく期間は「${durationLabel(target.duration)}」`,
    target.isolation ? "家の機器との通信は遮断" : "家の機器との通信は許可",
  ];
  if (target.limitEnabled) {
    const down = target.downstream === null ? "今のまま" : `${mbps(target.downstream)} Mbps`;
    const up = target.upstream === null ? "今のまま" : `${mbps(target.upstream)} Mbps`;
    parts.push(`速さの上限は下り ${down}・上り ${up}`);
  } else {
    parts.push("速さの上限なし");
  }
  return parts.join("、");
}

/** 入力し直した上限 (Mbps の文字列) を kbps にする。入力し直していなければ null (今のまま) */
export function parseLimit(text: string | null): { ok: boolean; kbps: number | null } {
  if (text === null) {
    return { ok: true, kbps: null };
  }
  const value = Number(text);
  return text.trim() !== "" && Number.isInteger(value) && value >= 1
    ? { ok: true, kbps: value * KBPS_PER_MBPS }
    : { ok: false, kbps: null };
}

/** 帯域ごとの値がそろっていないか (期間・遮断・上限のどれか) */
export function differs(bands: BandLimits[], first: GuestLimitSetting): boolean {
  return bands.some(
    ({ limits }) =>
      limits.duration !== first.duration ||
      limits.isolation !== first.isolation ||
      limits.limitEnabled !== first.limitEnabled ||
      limits.downstream !== first.downstream ||
      limits.upstream !== first.upstream,
  );
}

/** 2 回読んだ帯域ごとの設定が同じか。期間の残りは時間で減るので比べない */
export function sameLimits(left: BandLimits[], right: BandLimits[]): boolean {
  return (
    left.length === right.length &&
    left.every((item, index) => {
      const other = right[index];
      return other !== undefined && other.band === item.band && !differs([other], item.limits);
    })
  );
}
