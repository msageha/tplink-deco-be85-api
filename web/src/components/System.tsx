import { useCallback, useState } from "react";

import { api, unwrap } from "@/api/client";
import type { components } from "@/api/schema";
import { type Column, DataList } from "@/components/DataList";
import { LoadView } from "@/components/LoadView";
import { Online } from "@/components/Online";
import { ProblemText } from "@/components/ProblemText";
import { RefreshStatus } from "@/components/RefreshStatus";
import { useConfirmedWrite } from "@/components/useConfirmedWrite";
import { WriteResultMessage } from "@/components/WriteResultMessage";
import { describeProblem, type Problem } from "@/lib/errors";
import { isRecord } from "@/lib/record";
import { AUTO_REFRESH_INTERVAL_MS, useLoad } from "@/lib/useLoad";

type FirmwareStatus = components["schemas"]["FirmwareStatus"];

async function loadDevices(signal: AbortSignal) {
  return unwrap(await api.GET("/api/devices", { signal }));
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
      send: () => api.POST("/api/reboot", { body: { confirm: true, macs } }).then(unwrap),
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

const FIRMWARE_TITLE: Column<FirmwareStatus> = {
  label: "機種",
  render: (node) => node.device_model ?? "-",
};
const FIRMWARE_BADGE: Column<FirmwareStatus> = {
  label: "更新",
  render: (node) => {
    if (node.need_to_upgrade === null || node.need_to_upgrade === undefined) {
      return <span className="badge badge-off">不明</span>;
    }
    return node.need_to_upgrade ? (
      <span className="badge badge-warn">新しい版があります</span>
    ) : (
      <span className="badge badge-ok">最新です</span>
    );
  },
};
const FIRMWARE_COLUMNS: Column<FirmwareStatus>[] = [
  { label: "現在", render: (node) => node.software_ver ?? "-" },
  { label: "新しい版", render: (node) => node.new_version ?? "-" },
  {
    label: "MAC",
    render: (node) => <span className="font-mono text-sm">{node.mac ?? "-"}</span>,
  },
];

type FirmwareCheck =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; problem: Problem }
  | { status: "ok"; data: FirmwareStatus[] };

function Firmware() {
  const [check, setCheck] = useState<FirmwareCheck>({ status: "idle" });

  // TP-Link cloud への問い合わせに数秒かかるので、開いたときには呼ばず、ボタンで確かめる。
  function run() {
    setCheck({ status: "loading" });
    api
      .GET("/api/system/firmware")
      .then(unwrap)
      .then(
        (data) => setCheck({ status: "ok", data }),
        (error: unknown) => setCheck({ status: "error", problem: describeProblem(error) }),
      );
  }

  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="card-title">ソフトウェアの更新 (ファームウェア)</h2>
        <button
          className="button"
          disabled={check.status === "loading"}
          onClick={run}
          type="button"
        >
          {check.status === "loading" ? "確認しています…" : "更新があるか確認する"}
        </button>
      </div>
      {check.status === "idle" ? (
        <p className="muted text-sm">
          「更新があるか確認する」を押すと、各 Deco に新しいソフトウェアがあるかを TP-Link
          のサーバーに問い合わせます (数秒かかります)。
        </p>
      ) : null}
      {check.status === "error" ? (
        <div className="text-red-800 dark:text-red-200" role="alert">
          <ProblemText problem={check.problem} />
        </div>
      ) : null}
      {check.status === "ok" ? (
        <DataList
          badge={FIRMWARE_BADGE}
          columns={FIRMWARE_COLUMNS}
          empty="ルーターが Deco の情報を返しませんでした。"
          getKey={(node) => node.mac ?? node.software_ver ?? ""}
          items={check.data}
          title={FIRMWARE_TITLE}
        />
      ) : null}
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
    async (signal: AbortSignal) =>
      readLogPage(
        await api.GET("/api/system/log", { params: { query: { index } }, signal }).then(unwrap),
      ),
    [index],
  );
  const { state, reload } = useLoad(load);
  // 読み込み中と失敗のときはページ数が分からないので、次のページへ進ませない。
  const pageCount = state.status === "ok" ? state.data.pageCount : null;
  const hasNext = pageCount !== null && index + 1 < pageCount;

  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="card-title">動作の記録 (ログ)</h2>
          <p className="muted text-sm">
            Deco が自動で残した記録です
            (英語)。調子が悪いときに、サポートへの問い合わせなどで役立ちます。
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
      <nav aria-label="ログのページ" className="flex items-center justify-between gap-2">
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
          disabled={!hasNext}
          onClick={() => setIndex(index + 1)}
          type="button"
        >
          次へ →
        </button>
      </nav>
    </section>
  );
}

export function System() {
  return (
    <div className="space-y-4">
      <Reboot />
      <Firmware />
      <SystemLog />
    </div>
  );
}
