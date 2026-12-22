import { type SubmitEvent, useId, useState } from "react";

import { postAppSmartNetworkAppQosGet, postAppSmartNetworkAppQosSet } from "@/api/generated";
import { EnableSwitch } from "@/components/EnableSwitch";
import { LoadView } from "@/components/LoadView";
import { RefreshStatus } from "@/components/RefreshStatus";
import { useConfirmedWrite } from "@/components/useConfirmedWrite";
import { WriteResultMessage } from "@/components/WriteResultMessage";
import { readBeforeWrite } from "@/lib/errors";
import { isRecord } from "@/lib/record";
import { useLoad } from "@/lib/useLoad";

// ルーターのモードの名前を、画面の表記にする。ほかの値はそのまま出す。
const MODE_LABELS: Record<string, string> = {
  game: "ゲーム",
  streaming_media: "動画",
  social: "SNS",
  file_transfer: "ファイルの転送",
  online_conference: "ビデオ会議",
};
const NO_MODE = "";

interface QosMode {
  id: string;
  mode: string;
  selected: boolean;
}

interface QosSetting {
  enabled: boolean;
  modes: QosMode[];
  /** ルーターが返したモードの一覧。書き込みは、これの selected と priority だけを変えて送る */
  rawModes: Record<string, unknown>[];
}

async function readQos(signal?: AbortSignal): Promise<QosSetting> {
  const result = await postAppSmartNetworkAppQosGet({}, signal === undefined ? {} : { signal });
  const list = isRecord(result) ? result["dpi_qos_mode_info"] : undefined;
  if (!(isRecord(result) && typeof result["enable"] === "boolean" && Array.isArray(list))) {
    throw new Error("QoS setting has no enable or dpi_qos_mode_info");
  }
  const rawModes = list.filter(isRecord);
  return {
    enabled: result["enable"],
    rawModes,
    modes: rawModes.flatMap((entry) =>
      typeof entry["id"] === "string" && typeof entry["mode"] === "string"
        ? [{ id: entry["id"], mode: entry["mode"], selected: entry["selected"] === true }]
        : [],
    ),
  };
}

function modeLabel(mode: string): string {
  return MODE_LABELS[mode] ?? mode;
}

/**
 * 優先するモードを 1 つに決める (NO_MODE なら優先しない)。Deco アプリと同じく、読んだ一覧のそれぞれの
 * selected を変え、選んだモードの priority を 1 にして、一覧の全体を送る。送る直前に読み直し、
 * 読んだ後に Deco アプリで変わったモードの設定を巻き戻さない。
 */
async function selectMode(id: string): Promise<unknown> {
  const { rawModes } = await readBeforeWrite(() => readQos());
  return postAppSmartNetworkAppQosSet({
    params: {
      dpi_qos_mode_info: rawModes.map((entry) =>
        entry["id"] === id
          ? { ...entry, selected: true, priority: "1" }
          : { ...entry, selected: false },
      ),
    },
  });
}

function ModeForm({ setting, onSave }: { setting: QosSetting; onSave: (id: string) => void }) {
  const id = useId();
  const current = setting.modes.find((mode) => mode.selected)?.id ?? NO_MODE;
  const [chosen, setChosen] = useState(current);

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (chosen !== current) {
      onSave(chosen);
    }
  }

  return (
    <form className="space-y-3" onSubmit={submit}>
      <fieldset className="space-y-1" disabled={!setting.enabled}>
        <legend className="mb-1 font-semibold text-sm">優先する通信</legend>
        {[{ id: NO_MODE, mode: "" }, ...setting.modes].map((mode) => (
          <label
            className="flex min-h-11 items-center gap-2 text-sm pointer-fine:min-h-8"
            key={mode.id}
          >
            <input
              checked={chosen === mode.id}
              className="h-5 w-5 accent-sky-600"
              name={`${id}-mode`}
              onChange={() => setChosen(mode.id)}
              type="radio"
            />
            {mode.id === NO_MODE ? "優先しない (すべての通信を同じに扱う)" : modeLabel(mode.mode)}
          </label>
        ))}
      </fieldset>
      <button
        className="button button-primary"
        disabled={!setting.enabled || chosen === current}
        type="submit"
      >
        保存
      </button>
    </form>
  );
}

/** 混み合ったときに優先する通信 (QoS)。Deco アプリの「QoS」と同じ設定 */
export function QosCard() {
  const { state, reload } = useLoad(readQos);
  const { request, result, dialog } = useConfirmedWrite(reload);

  function toggle(enabled: boolean) {
    request({
      title: enabled ? "QoS を止める" : "QoS を使う",
      description: enabled
        ? "回線が混み合っても、通信の種類によって優先しなくなります。"
        : "回線が混み合ったときに、選んだ種類の通信を優先します。",
      confirmLabel: enabled ? "止める" : "使う",
      destructive: false,
      send: () => postAppSmartNetworkAppQosSet({ params: { enable: !enabled } }),
    });
  }

  function save(modes: QosMode[], id: string) {
    const mode = modes.find((item) => item.id === id);
    request({
      title: "優先する通信を変える",
      description:
        mode === undefined
          ? "通信の種類によって優先しなくなります。"
          : `回線が混み合ったときに、${modeLabel(mode.mode)}の通信を優先します。`,
      confirmLabel: "変える",
      destructive: false,
      send: () => selectMode(id),
    });
  }

  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="card-title">通信の優先 (QoS)</h2>
          <p className="muted text-sm">
            回線が混み合ったときに、ゲームやビデオ会議などの通信を優先して、途切れにくくします。
          </p>
        </div>
        <RefreshStatus autoRefresh={false} onRefresh={reload} states={[state]} />
      </div>
      <LoadView onRetry={reload} state={state}>
        {(setting) => (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-sm">QoS</span>
              <EnableSwitch
                enabled={setting.enabled}
                label="QoS"
                onToggle={() => toggle(setting.enabled)}
              />
            </div>
            <ModeForm
              // 読み直したら、選択を読み直した値から作り直す (保存の後は、ルーターが受け付けた値を出す)。
              key={state.status === "ok" ? state.updatedAt.getTime() : 0}
              onSave={(id) => save(setting.modes, id)}
              setting={setting}
            />
          </div>
        )}
      </LoadView>
      <WriteResultMessage result={result} successMessage="設定しました" />
      {dialog}
    </section>
  );
}
