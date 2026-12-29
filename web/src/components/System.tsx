import { useCallback, useState } from "react";

import { getDevices, postReboot, postSystemLog } from "@/api/generated";
import { AutoUpdateCard } from "@/components/AutoUpdateCard";
import { FirmwareCard } from "@/components/FirmwareCard";
import { LedCard } from "@/components/LedCard";
import { LoadView } from "@/components/LoadView";
import { Online } from "@/components/Online";
import { RefreshStatus } from "@/components/RefreshStatus";
import { useConfirmedWrite } from "@/components/useConfirmedWrite";
import { WriteResultMessage } from "@/components/WriteResultMessage";
import { isRecord } from "@/lib/record";
import { AUTO_REFRESH_INTERVAL_MS, useLoad } from "@/lib/useLoad";

function loadDevices(signal: AbortSignal) {
  return getDevices({ signal });
}

function Reboot() {
  const { state, reload } = useLoad(loadDevices, { refreshIntervalMs: AUTO_REFRESH_INTERVAL_MS });
  const { request, result, dialog } = useConfirmedWrite();

  function reboot(macs: string[] | null, target: string) {
    request({
      title: `${target}を再起動する`,
      description: `${target}を再起動します。再起動が終わるまで (数分)、Deco につながる機器はインターネットにつながりません。`,
      confirmLabel: "再起動する",
      destructive: true,
      send: () => postReboot({ confirm: true, macs }),
    });
  }

  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="card-title">Deco の再起動</h2>
        <RefreshStatus autoRefresh={true} onRefresh={reload} states={[state]} />
      </div>
      <p className="muted text-sm">
        つながりにくいなど調子が悪いときに試してください。再起動が終わるまで (数分)、その Deco
        につながる機器はインターネットにつながりません。
      </p>
      <WriteResultMessage
        result={result}
        successMessage="再起動を始めました。終わるまで数分かかります"
      />
      <LoadView onRetry={reload} state={state}>
        {(devices) => (
          <ul className="space-y-2">
            {devices.map((device) => {
              const name = device.nickname ?? device.mac ?? "名前の無い Deco";
              const { mac } = device;
              return (
                <li
                  className="flex items-center gap-3 rounded-xl border border-slate-200 p-3 dark:border-slate-800"
                  key={mac ?? name}
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{name}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <Online online={device.online} />
                      <span className="muted text-sm">{device.device_model ?? ""}</span>
                    </div>
                  </div>
                  {mac ? (
                    <button
                      aria-label={`「${name}」を再起動`}
                      className="button"
                      onClick={() => reboot([mac], `「${name}」`)}
                      type="button"
                    >
                      再起動
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </LoadView>
      <button
        className="button button-danger w-full sm:w-auto"
        onClick={() => reboot(null, "すべての Deco ")}
        type="button"
      >
        すべての Deco を再起動
      </button>
      {dialog}
    </section>
  );
}

/** ログの 1 ページ。ルーターが返す logList の行の本文と、その limit での総ページ数 (totalNum) を読む */
function readLogPage(page: Record<string, unknown>): { lines: string[]; pageCount: number | null } {
  const list = page["logList"];
  const lines = Array.isArray(list)
    ? list.map((entry: unknown) =>
        isRecord(entry) && typeof entry["content"] === "string"
          ? entry["content"]
          : JSON.stringify(entry),
      )
    : [];
  const total = page["totalNum"];
  return { lines, pageCount: typeof total === "number" ? total : null };
}

function SystemLog() {
  const [index, setIndex] = useState(0);
  const load = useCallback(
    async (signal: AbortSignal) => readLogPage(await postSystemLog({ index }, { signal })),
    [index],
  );
  const { state, reload } = useLoad(load);
  const pageCount = state.status === "ok" ? state.data.pageCount : null;
  // 最も新しい記録のページ。読み込み中と失敗のときはページ数が分からないので、今のページとみなして進ませない。
  const lastIndex = pageCount === null ? index : Math.max(0, pageCount - 1);

  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="card-title">動作の記録 (ログ)</h2>
          <p className="muted text-sm">
            Deco が自動で残した記録です
            (英語)。調子が悪いときに、サポートへの問い合わせなどで役立ちます。古い順に並び、最後のページが最も新しい記録です。
          </p>
        </div>
        <RefreshStatus autoRefresh={false} onRefresh={reload} states={[state]} />
      </div>
      <LoadView onRetry={reload} state={state}>
        {({ lines }) =>
          lines.length === 0 ? (
            <p className="muted text-sm">このページにログはありません。</p>
          ) : (
            <pre className="max-h-[60dvh] overflow-auto whitespace-pre-wrap break-all rounded-lg bg-slate-950 p-3 text-slate-100 text-sm leading-relaxed">
              {lines.join("\n")}
            </pre>
          )
        }
      </LoadView>
      <nav aria-label="ログのページ" className="flex flex-wrap items-center justify-between gap-2">
        <button
          className="button"
          disabled={index === 0}
          onClick={() => setIndex(index - 1)}
          type="button"
        >
          ← 前へ
        </button>
        <span className="muted text-sm tabular-nums">
          {pageCount === 0 ? "ログなし" : `${index + 1} / ${pageCount ?? "?"} ページ`}
        </span>
        <button
          className="button"
          disabled={index >= lastIndex}
          onClick={() => setIndex(index + 1)}
          type="button"
        >
          次へ →
        </button>
        <button
          className="button max-sm:ml-auto"
          disabled={index === lastIndex}
          onClick={() => setIndex(lastIndex)}
          type="button"
        >
          最新へ
        </button>
      </nav>
    </section>
  );
}

export function System() {
  return (
    <div className="space-y-4">
      <Reboot />
      <FirmwareCard />
      <AutoUpdateCard />
      <LedCard />
      <SystemLog />
    </div>
  );
}
