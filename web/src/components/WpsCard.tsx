import { useEffect, useRef, useState } from "react";

import { postAppWpsStateSet, postAppWpsStatusGet } from "@/api/generated";
import { ProblemText } from "@/components/ProblemText";
import { useConfirmedWrite } from "@/components/useConfirmedWrite";
import { WriteResultMessage } from "@/components/WriteResultMessage";
import { describeProblem, type Problem } from "@/lib/errors";
import { isRecord } from "@/lib/record";
import { wait } from "@/lib/wait";

const POLL_INTERVAL_MS = 3000;
// ルーターが WPS の接続を受け付ける時間 (wps/status/get の scanning_time)。
const SCANNING_SECONDS = 120;

interface WpsNode {
  deviceId: string;
  /** idle (受付していない)・scanning (受付中) など */
  state: string;
  /** 受付の残り (秒) */
  remaining: number;
  /** 受付中に機器がつながったか */
  accessed: boolean;
}

/** WPS の受付の状態。受付を始める前と、受付が終わった後の結果 */
type Session =
  | { status: "idle" }
  | { status: "scanning"; remaining: number }
  | { status: "done"; accessed: boolean }
  | { status: "failed"; problem: Problem };

async function readWps(signal: AbortSignal): Promise<WpsNode[]> {
  const result = await postAppWpsStatusGet({}, { signal });
  const list = isRecord(result) ? result["wps_list"] : undefined;
  if (!Array.isArray(list)) {
    throw new Error("WPS status has no wps_list");
  }
  return list.flatMap((entry: unknown) => {
    if (!(isRecord(entry) && typeof entry["device_id"] === "string")) {
      return [];
    }
    // ルーターの項目名は remaing_time (綴りはルーターのまま)。
    const remaining = entry["remaing_time"];
    return [
      {
        deviceId: entry["device_id"],
        state: typeof entry["wps_state"] === "string" ? entry["wps_state"] : "",
        remaining: typeof remaining === "number" ? remaining : 0,
        accessed: entry["client_accessed"] === true,
      },
    ];
  });
}

/** すべての Deco で WPS の受付を始める */
async function startWps(signal: AbortSignal): Promise<unknown> {
  const nodes = await readWps(signal);
  return postAppWpsStateSet(
    {
      params: {
        wps_list: nodes.map((node) => ({ device_id: node.deviceId, wps_state: "scanning" })),
      },
    },
    { signal },
  );
}

/** 受付が終わるまで残りの時間を onChange に渡し、終わったら機器がつながったかを渡す */
async function watchWps(onChange: (session: Session) => void, signal: AbortSignal) {
  while (true) {
    // biome-ignore lint/performance/noAwaitInLoops: 受付が終わるまで、間を空けて順に読み直す
    await wait(POLL_INTERVAL_MS, signal);
    const current = await readWps(signal);
    const scanning = current.filter((node) => node.state === "scanning");
    if (scanning.length === 0) {
      onChange({ status: "done", accessed: current.some((node) => node.accessed) });
      return;
    }
    onChange({
      status: "scanning",
      remaining: Math.max(...scanning.map((node) => node.remaining)),
    });
  }
}

/** WPS のボタンで機器をつなぐ (プリンターなど、パスワードを入れにくい機器向け) */
export function WpsCard() {
  const [session, setSession] = useState<Session>({ status: "idle" });
  const { request, result, dialog } = useConfirmedWrite();
  // ページを離れたら、受付の状態の読み取りをやめる (ルーター側の受付は時間で終わる)。
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  function start() {
    request({
      title: "WPS で機器をつなぐ",
      description:
        "2 分の間、Deco が WPS の接続を受け付けます。その間に、つなぎたい機器の WPS ボタンを押してください。この間は、近くにある機器なら WPS でつなげるようになります。",
      confirmLabel: "受付を始める",
      destructive: false,
      // 受付を始められたかは確認のダイアログの結果で知らせ、始まった後の残り時間はこのカードで知らせる。
      send: async () => {
        const current = new AbortController();
        controller.current = current;
        const started = await startWps(current.signal);
        setSession({ status: "scanning", remaining: SCANNING_SECONDS });
        watchWps(setSession, current.signal).catch((error: unknown) => {
          if (!current.signal.aborted) {
            setSession({ status: "failed", problem: describeProblem(error) });
          }
        });
        return started;
      },
    });
  }

  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="card-title">WPS で機器をつなぐ</h2>
          <p className="muted text-sm">
            プリンターなど、パスワードを入れにくい機器を、機器の WPS ボタンでつなぎます。
          </p>
        </div>
        <button
          className="button"
          disabled={session.status === "scanning"}
          onClick={start}
          type="button"
        >
          {session.status === "scanning" ? "受付中…" : "受付を始める"}
        </button>
      </div>
      <div aria-live="polite" className="text-sm">
        {session.status === "scanning" ? (
          <p>
            受付中です (あと {session.remaining} 秒)。つなぎたい機器の WPS ボタンを押してください。
          </p>
        ) : null}
        {session.status === "done" ? (
          <p>
            {session.accessed
              ? "機器がつながりました。"
              : "受付が終わりました。つながらなかったときは、もう一度受付を始めてください。"}
          </p>
        ) : null}
      </div>
      <WriteResultMessage result={result} successMessage="受付を始めました" />
      {session.status === "failed" ? (
        <div className="text-red-800 text-sm dark:text-red-200" role="alert">
          <p className="font-semibold">受付の状態を読めませんでした。</p>
          <ProblemText problem={session.problem} />
        </div>
      ) : null}
      {dialog}
    </section>
  );
}
