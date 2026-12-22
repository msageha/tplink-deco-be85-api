import { type SubmitEvent, useId, useState } from "react";

import { postWirelessConfig, type WifiBand } from "@/api/generated";
import { LoadView } from "@/components/LoadView";
import { RefreshStatus } from "@/components/RefreshStatus";
import { useConfirmedWrite } from "@/components/useConfirmedWrite";
import { WriteResultMessage } from "@/components/WriteResultMessage";
import { isOutcomeUnknown, readBeforeWrite, settingChangedError } from "@/lib/errors";
import {
  type BandLimits,
  bandSettings,
  DURATIONS,
  describeTarget,
  differs,
  durationLabel,
  type GuestLimitSetting,
  type GuestLimitTarget,
  loadGuestLimits,
  mbps,
  parseLimit,
  sameLimits,
  UNLIMITED,
} from "@/lib/guestLimits";
import { useLoad } from "@/lib/useLoad";
import { BAND_LABELS } from "@/lib/wifi";

const MS_PER_SECOND = 1000;

function GuestLimitsForm({
  bands,
  initial,
  onSave,
}: {
  bands: BandLimits[];
  /** フォームの初期値 (最初の帯域の値)。保存すると、ほかの帯域もこの値にそろう */
  initial: GuestLimitSetting;
  onSave: (target: GuestLimitTarget) => void;
}) {
  const id = useId();
  const [duration, setDuration] = useState(initial.duration);
  const [isolation, setIsolation] = useState(initial.isolation);
  const [limitEnabled, setLimitEnabled] = useState(initial.limitEnabled);
  // 上限は、入力し直したときだけ送る (null は今のまま)。今の値は 1024 で割り切れないことがあるので、入力欄の初期値にとどめる。
  const [downstream, setDownstream] = useState<string | null>(null);
  const [upstream, setUpstream] = useState<string | null>(null);
  const down = parseLimit(downstream);
  const up = parseLimit(upstream);
  // 入力し直していない上限は帯域ごとの今の値を送るので、上限を付けていなかった帯域の 0 もここで止める。
  const downValid = down.ok && bands.every(({ limits }) => (down.kbps ?? limits.downstream) > 0);
  const upValid = up.ok && bands.every(({ limits }) => (up.kbps ?? limits.upstream) > 0);
  const limitValid = !limitEnabled || (downValid && upValid);
  const target: GuestLimitTarget = {
    duration,
    isolation,
    limitEnabled,
    downstream: down.kbps,
    upstream: up.kbps,
  };
  const changed = bands.some(({ limits }) => Object.keys(bandSettings(limits, target)).length > 0);
  const durations = DURATIONS.some((option) => option.seconds === initial.duration)
    ? DURATIONS
    : [{ seconds: initial.duration, label: durationLabel(initial.duration) }, ...DURATIONS];

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (changed && limitValid) {
      onSave(target);
    }
  }

  return (
    <form className="space-y-3 text-sm" onSubmit={submit}>
      <label className="flex flex-wrap items-center gap-2">
        有効にしておく期間
        <select
          className="field"
          onChange={(event) => setDuration(Number(event.target.value))}
          value={duration}
        >
          {durations.map((option) => (
            <option key={option.seconds} value={option.seconds}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex min-h-11 items-center gap-2 pointer-fine:min-h-9">
        <input
          checked={isolation}
          className="h-5 w-5 accent-sky-600"
          onChange={(event) => setIsolation(event.target.checked)}
          type="checkbox"
        />
        家の機器 (パソコン・プリンターなど) との通信を遮断する
      </label>
      <fieldset className="space-y-2">
        <legend className="sr-only">速さの上限</legend>
        <label className="flex min-h-11 items-center gap-2 pointer-fine:min-h-9">
          <input
            checked={limitEnabled}
            className="h-5 w-5 accent-sky-600"
            onChange={(event) => setLimitEnabled(event.target.checked)}
            type="checkbox"
          />
          速さに上限を付ける
        </label>
        {limitEnabled ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pl-7">
            {/* 狭い画面で折り返しても、ラベル・入力欄・単位が離れないよう、まとめて並べる */}
            <span className="flex items-center gap-1">
              <label htmlFor={`${id}-down`}>下り</label>
              <input
                aria-describedby={limitValid ? undefined : `${id}-error`}
                aria-invalid={!downValid}
                className="field w-24 tabular-nums"
                id={`${id}-down`}
                inputMode="numeric"
                onChange={(event) => setDownstream(event.target.value)}
                value={downstream ?? String(mbps(initial.downstream))}
              />
              Mbps
            </span>
            <span className="flex items-center gap-1">
              <label htmlFor={`${id}-up`}>上り</label>
              <input
                aria-describedby={limitValid ? undefined : `${id}-error`}
                aria-invalid={!upValid}
                className="field w-24 tabular-nums"
                id={`${id}-up`}
                inputMode="numeric"
                onChange={(event) => setUpstream(event.target.value)}
                value={upstream ?? String(mbps(initial.upstream))}
              />
              Mbps
            </span>
            {limitValid ? null : (
              <p className="basis-full text-red-700 dark:text-red-300" id={`${id}-error`}>
                上限は 1 以上の整数 (Mbps) で入れてください
              </p>
            )}
          </div>
        ) : null}
      </fieldset>
      <button className="button button-primary" disabled={!(changed && limitValid)} type="submit">
        保存
      </button>
    </form>
  );
}

/** ゲスト Wi-Fi を使わせる期間・家の機器との遮断・速さの上限 */
export function GuestLimits() {
  const { state, reload } = useLoad(loadGuestLimits);
  const { request, result, dialog } = useConfirmedWrite(reload);
  // 帯域ごとに送る途中で失敗したときの、反映した帯域と失敗した帯域。
  // unknown は、失敗した帯域に反映されたかが分からない (応答が届かなかったなど) か。
  const [partial, setPartial] = useState<{
    applied: WifiBand[];
    failed: WifiBand;
    unknown: boolean;
  } | null>(null);

  function save(bands: BandLimits[], target: GuestLimitTarget) {
    const bandNames = bands.map(({ band }) => BAND_LABELS[band]).join("・");
    setPartial(null);
    request({
      title: "ゲスト Wi-Fi の使わせ方を変える",
      description: `ゲスト Wi-Fi (${bandNames}) を、${describeTarget(target)}にします。ゲスト Wi-Fi につないでいる機器は一度切れます。`,
      confirmLabel: "変える",
      destructive: false,
      // 入力し直していない上限は画面に出していた値で送るので、送る直前に読み直し、ほかで変わっていたら送らずに読み直させる。
      // 帯域ごとに順に送る。途中で失敗したら、反映した帯域を知らせて読み直す (失敗は、確認のダイアログの結果でも知らせる)。
      send: async () => {
        if (!sameLimits(await readBeforeWrite(() => loadGuestLimits()), bands)) {
          reload();
          throw settingChangedError("guest Wi-Fi limits");
        }
        const writes = bands.flatMap(({ band, limits }) => {
          const settings = bandSettings(limits, target);
          return Object.keys(settings).length > 0 ? [{ band, settings }] : [];
        });
        const applied: WifiBand[] = [];
        for (const { band, settings } of writes) {
          try {
            // biome-ignore lint/performance/noAwaitInLoops: ルーターは書き込みを 1 つずつ処理するので、並べて送らない
            await postWirelessConfig({ band, network: "guest", settings });
          } catch (error) {
            if (applied.length > 0) {
              setPartial({ applied, failed: band, unknown: isOutcomeUnknown(error) });
              reload();
            }
            throw error;
          }
          applied.push(band);
        }
        return applied;
      },
    });
  }

  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="card-title">ゲスト Wi-Fi の使わせ方</h2>
          <p className="muted text-sm">
            来客に使わせる期間と、家の機器との遮断、速さの上限を決めます。6 GHz のゲスト Wi-Fi
            は対象外です。
          </p>
        </div>
        <RefreshStatus autoRefresh={false} onRefresh={reload} states={[state]} />
      </div>
      {partial === null ? null : (
        <p className="text-amber-900 text-sm dark:text-amber-200" role="alert">
          {partial.applied.map((band) => BAND_LABELS[band]).join("・")} には反映しましたが、
          {BAND_LABELS[partial.failed]}{" "}
          {partial.unknown ? "は反映されたか分かりません" : "では反映できませんでした"}
          。下の今の値を確かめて、必要なら保存し直してください。
        </p>
      )}
      <LoadView onRetry={reload} state={state}>
        {(bands) => {
          const [first] = bands;
          if (first === undefined) {
            return <p className="muted text-sm">ゲスト Wi-Fi の設定がありません。</p>;
          }
          const { limits } = first;
          // 残りの時間ではなく止まる時刻で出す (読み取った時点の残りの時間は、画面を開いている間に古くなるため)。
          const stopsAt =
            limits.remaining === null || limits.duration === UNLIMITED || state.status !== "ok"
              ? null
              : new Date(state.updatedAt.getTime() + limits.remaining * MS_PER_SECOND);
          return (
            <div className="space-y-3">
              {stopsAt === null ? null : (
                <p className="text-sm">
                  {stopsAt.toLocaleString("ja-JP", { dateStyle: "short", timeStyle: "short" })}{" "}
                  ごろに、ゲスト Wi-Fi が止まります。
                </p>
              )}
              {differs(bands, limits) ? (
                <p className="text-amber-900 text-sm dark:text-amber-200">
                  帯域によって設定が違います。下は {BAND_LABELS[first.band]}{" "}
                  の値です。保存すると、期間・遮断・上限を付けるかは、すべての帯域でこの値にそろえます。上限の値は、入力し直したときだけ、すべての帯域をその値にします。
                </p>
              ) : null}
              <GuestLimitsForm
                bands={bands}
                initial={limits}
                // 読み直したら、入力を読み直した値から作り直す (保存の後は、ルーターが受け付けた値を出す)。
                key={state.status === "ok" ? state.updatedAt.getTime() : 0}
                onSave={(target) => save(bands, target)}
              />
            </div>
          );
        }}
      </LoadView>
      <WriteResultMessage result={result} successMessage="設定しました" />
      {dialog}
    </section>
  );
}
