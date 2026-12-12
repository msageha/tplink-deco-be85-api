import { useCallback, useState } from "react";

import { LoadView } from "@/components/LoadView";
import { Online } from "@/components/Online";
import { useConfirmedWrite } from "@/components/useConfirmedWrite";
import { WriteResultMessage } from "@/components/WriteResultMessage";
import { api, unwrap } from "@/lib/api";
import { isRecord } from "@/lib/record";
import type { components } from "@/lib/schema";
import { errorMessage, useLoad } from "@/lib/useLoad";

type FirmwareStatus = components["schemas"]["FirmwareStatus"];

async function loadDevices(signal: AbortSignal) {
  return unwrap(await api.GET("/api/devices", { signal }));
}

function Reboot() {
  const { state, reload } = useLoad(loadDevices);
  const { request, result, dialog } = useConfirmedWrite<unknown>();

  function reboot(macs: string[] | null, target: string) {
    request({
      title: `${target}の再起動を要求する`,
      description: `${target}を再起動します。再起動が終わるまで (数分)、Deco につながる端末はインターネットに接続できません。`,
      confirmLabel: "再起動する",
      send: () => api.POST("/api/reboot", { body: { confirm: true, macs } }).then(unwrap),
    });
  }

  return (
    <section className="card space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">再起動</h2>
        <button
          className="button button-danger"
          onClick={() => reboot(null, "すべての Deco ")}
          type="button"
        >
          すべて再起動
        </button>
      </div>
      <WriteResultMessage result={result} />
      <LoadView onRetry={reload} state={state}>
        {(devices) => (
          <ul className="divide-y divide-slate-100">
            {devices.map((device) => {
              const name = device.nickname ?? device.mac ?? "名前の無い Deco";
              const mac = device.mac;
              return (
                <li className="flex items-center gap-3 py-2 text-sm" key={mac ?? name}>
                  <span className="font-medium">{name}</span>
                  <span className="text-slate-500">{device.role ?? ""}</span>
                  <Online online={device.online} />
                  {mac ? (
                    <button
                      className="button ml-auto"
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
      {dialog}
    </section>
  );
}

type FirmwareCheck =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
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
        (error: unknown) => setCheck({ status: "error", message: errorMessage(error) }),
      );
  }

  return (
    <section className="card space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">ファームウェア</h2>
        <button
          className="button"
          disabled={check.status === "loading"}
          onClick={run}
          type="button"
        >
          {check.status === "loading" ? "確認中…" : "更新を確認"}
        </button>
      </div>
      {check.status === "error" && (
        <p className="text-red-700 text-sm" role="alert">
          {check.message}
        </p>
      )}
      {check.status === "ok" && (
        <table className="data-table">
          <thead>
            <tr>
              <th>機種</th>
              <th>MAC</th>
              <th>現在</th>
              <th>最新</th>
              <th>更新</th>
            </tr>
          </thead>
          <tbody>
            {check.data.map((node) => (
              <tr key={node.mac ?? node.software_ver}>
                <td>{node.device_model ?? "-"}</td>
                <td className="font-mono">{node.mac ?? "-"}</td>
                <td>{node.software_ver ?? "-"}</td>
                <td>{node.new_version ?? "-"}</td>
                <td>
                  {node.need_to_upgrade === null || node.need_to_upgrade === undefined
                    ? "不明"
                    : node.need_to_upgrade
                      ? "あり"
                      : "なし"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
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
        <h2 className="font-semibold">システムログ</h2>
        <div className="flex items-center gap-2">
          <span className="text-slate-500 text-sm">
            {pageCount === 0 ? "ログなし" : `${index + 1} / ${pageCount ?? "?"} ページ`}
          </span>
          <button
            className="button"
            disabled={index === 0}
            onClick={() => setIndex(index - 1)}
            type="button"
          >
            前へ
          </button>
          <button
            className="button"
            disabled={!hasNext}
            onClick={() => setIndex(index + 1)}
            type="button"
          >
            次へ
          </button>
          <button className="button" onClick={reload} type="button">
            更新
          </button>
        </div>
      </div>
      <LoadView onRetry={reload} state={state}>
        {({ lines }) =>
          lines.length === 0 ? (
            <p className="text-slate-500 text-sm">このページにログはありません。</p>
          ) : (
            <pre className="max-h-[32rem] overflow-auto rounded bg-slate-900 p-3 text-slate-100 text-xs">
              {lines.join("\n")}
            </pre>
          )
        }
      </LoadView>
    </section>
  );
}

export function System() {
  return (
    <div className="space-y-6">
      <Reboot />
      <Firmware />
      <SystemLog />
    </div>
  );
}
