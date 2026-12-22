import { type SubmitEvent, useId, useState } from "react";

import { postAppDeviceLedRead, postAppDeviceLedWrite } from "@/api/generated";
import { LoadView } from "@/components/LoadView";
import { RefreshStatus } from "@/components/RefreshStatus";
import { useConfirmedWrite } from "@/components/useConfirmedWrite";
import { WriteResultMessage } from "@/components/WriteResultMessage";
import { isRecord } from "@/lib/record";
import { minutesToTime, routerMinutes, timeToMinutes } from "@/lib/time";
import { useLoad } from "@/lib/useLoad";

type LedMode = "on" | "night" | "off";

interface LedSetting {
  mode: LedMode;
  /** 夜間に消す時間帯 (0 時からの分)。night でなくても、前に設定した値を出す */
  nightBegin: number;
  nightEnd: number;
  /** Deco ごとに LED を設定しているか。この画面ではまとめての設定だけを扱う */
  individual: boolean;
}

const MODE_LABELS: Record<LedMode, string> = {
  on: "いつも点ける",
  night: "夜の間だけ消す",
  off: "いつも消す",
};
const MODES: LedMode[] = ["on", "night", "off"];
// 夜間の時間帯をまだ設定していないときの初期値 (22:00〜7:00)。
const DEFAULT_NIGHT = { begin: 1320, end: 420 };

async function loadLed(signal: AbortSignal): Promise<LedSetting> {
  const result = await postAppDeviceLedRead({}, { signal });
  if (!(isRecord(result) && typeof result["enable"] === "boolean")) {
    throw new Error("LED setting has no enable");
  }
  let mode: LedMode = "off";
  if (result["enable"]) {
    mode = result["enable_night_mode"] === true ? "night" : "on";
  }
  return {
    mode,
    nightBegin: routerMinutes(result["time_begin"]) ?? DEFAULT_NIGHT.begin,
    nightEnd: routerMinutes(result["time_end"]) ?? DEFAULT_NIGHT.end,
    individual: result["led_individual_control"] === true,
  };
}

/**
 * LED の書き込みの params。Deco アプリと同じく、点ける・消すと夜間の設定を 1 回で送り、Deco ごとの設定は使わない
 * (led_individual_control: false)。
 */
function ledParams(setting: LedSetting): Record<string, unknown> {
  switch (setting.mode) {
    case "off":
      // 消すだけ (enable: false) では夜間の設定が残るので、夜間の設定も一緒に外す。
      return { led_individual_control: false, enable: false, enable_night_mode: false };
    case "on":
      return { led_individual_control: false, enable: true, enable_night_mode: false };
    case "night":
      return {
        led_individual_control: false,
        enable: true,
        enable_night_mode: true,
        time_begin: setting.nightBegin,
        time_end: setting.nightEnd,
      };
    default:
      return setting.mode satisfies never;
  }
}

function describe(setting: LedSetting): string {
  return setting.mode === "night"
    ? `${minutesToTime(setting.nightBegin)}〜${minutesToTime(setting.nightEnd)} の間は LED を消します。`
    : `LED を${MODE_LABELS[setting.mode]}ようにします。`;
}

function LedForm({ current, onSave }: { current: LedSetting; onSave: (next: LedSetting) => void }) {
  const id = useId();
  const [mode, setMode] = useState(current.mode);
  const [begin, setBegin] = useState(minutesToTime(current.nightBegin));
  const [end, setEnd] = useState(minutesToTime(current.nightEnd));
  const nightBegin = timeToMinutes(begin);
  const nightEnd = timeToMinutes(end);
  const timesValid =
    mode !== "night" || (nightBegin !== null && nightEnd !== null && nightBegin !== nightEnd);
  const changed =
    mode !== current.mode ||
    (mode === "night" && (nightBegin !== current.nightBegin || nightEnd !== current.nightEnd));

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!(changed && timesValid)) {
      return;
    }
    // 夜間の時間帯は、夜間だけ消すときにしか送らない。ほかのときは前に設定した時間帯を持ち越す。
    onSave({
      ...current,
      mode,
      nightBegin: mode === "night" && nightBegin !== null ? nightBegin : current.nightBegin,
      nightEnd: mode === "night" && nightEnd !== null ? nightEnd : current.nightEnd,
    });
  }

  return (
    <form className="space-y-3" onSubmit={submit}>
      <fieldset className="space-y-1">
        <legend className="sr-only">LED の点け方</legend>
        {MODES.map((option) => (
          <label className="flex min-h-11 items-center gap-2 pointer-fine:min-h-8" key={option}>
            <input
              checked={mode === option}
              className="h-5 w-5 accent-sky-600"
              name={`${id}-mode`}
              onChange={() => setMode(option)}
              type="radio"
            />
            {MODE_LABELS[option]}
          </label>
        ))}
      </fieldset>
      {mode === "night" ? (
        <div className="flex flex-wrap items-center gap-2 pl-7 text-sm">
          <input
            aria-label="消し始める時刻"
            className="field"
            onChange={(event) => setBegin(event.target.value)}
            type="time"
            value={begin}
          />
          から
          <input
            aria-label="点け直す時刻"
            className="field"
            onChange={(event) => setEnd(event.target.value)}
            type="time"
            value={end}
          />
          まで消す
          {timesValid ? null : (
            <p className="basis-full text-red-700 dark:text-red-300">
              消し始める時刻と点け直す時刻を、違う時刻で入れてください
            </p>
          )}
        </div>
      ) : null}
      <button className="button button-primary" disabled={!(changed && timesValid)} type="submit">
        保存
      </button>
    </form>
  );
}

/** Deco 本体の LED (ランプ) の点け方。寝室などで光が気になるときに消す */
export function LedCard() {
  const { state, reload } = useLoad(loadLed);
  const { request, result, dialog } = useConfirmedWrite(reload);

  function save(next: LedSetting) {
    request({
      title: "LED の点け方を変える",
      description: `すべての Deco で、${describe(next)}`,
      confirmLabel: "変える",
      destructive: false,
      send: () => postAppDeviceLedWrite({ params: ledParams(next) }),
    });
  }

  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="card-title">Deco の LED (ランプ)</h2>
          <p className="muted text-sm">
            寝室などで光が気になるときは、消すか、夜の間だけ消せます。
          </p>
        </div>
        <RefreshStatus autoRefresh={false} onRefresh={reload} states={[state]} />
      </div>
      <LoadView onRetry={reload} state={state}>
        {(setting) =>
          setting.individual ? (
            <p className="text-sm">
              Deco ごとに LED を設定しています。変えるときは Deco アプリで行ってください。
            </p>
          ) : (
            // 読み直したら、入力を読み直した値から作り直す (保存の後は、ルーターが受け付けた値を出す)。
            <LedForm
              current={setting}
              key={state.status === "ok" ? state.updatedAt.getTime() : 0}
              onSave={save}
            />
          )
        }
      </LoadView>
      <WriteResultMessage result={result} successMessage="設定しました" />
      {dialog}
    </section>
  );
}
