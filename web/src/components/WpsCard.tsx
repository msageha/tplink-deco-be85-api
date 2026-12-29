import { useEffect, useRef, useState } from "react";

import { postAppWpsStateSet, postAppWpsStatusGet } from "@/api/generated";
import { ProblemText } from "@/components/ProblemText";
import { useConfirmedWrite } from "@/components/useConfirmedWrite";
import { WriteResultMessage } from "@/components/WriteResultMessage";
import { describeProblem, isOutcomeUnknown, type Problem, readBeforeWrite } from "@/lib/errors";
import { pollTask } from "@/lib/pollTask";
import { isRecord } from "@/lib/record";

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
  const nodes = await readBeforeWrite(() => readWps(signal));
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
  for await (const current of pollTask(() => readWps(signal), {
    intervalMs: POLL_INTERVAL_MS,
    signal,
  })) {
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

/** 受付が終わるまで見守る。読めなくなったら、その失敗を onChange に渡す (ページを離れて中断したときは渡さない) */
function follow(onChange: (session: Session) => void, signal: AbortSignal) {
  watchWps(onChange, signal).catch((error: unknown) => {
    if (!signal.aborted) {
      onChange({ status: "failed", problem: describeProblem(error) });
    }
  });
}

/** 受付が始まっていれば、残りの時間を出して見守る */
async function followIfScanning(onChange: (session: Session) => void, signal: AbortSignal) {
  try {
    const scanning = (await readWps(signal)).filter((node) => node.state === "scanning");
    if (scanning.length > 0) {
      onChange({
        status: "scanning",
        remaining: Math.max(...scanning.map((node) => node.remaining)),
      });
      follow(onChange, signal);
    }
  } catch (error) {
    if (!signal.aborted) {
      onChange({ status: "failed", problem: describeProblem(error) });
    }
  }
}

/**
 * 受付を始めて見守る。始められたかは呼び出し元 (確認のダイアログ) に返し、始まった後の状態は onChange に渡す。
 * 結果が分からない失敗 (応答が届かないなど) では始まったかもしれないので、送り直さずに状態を読み、受付中なら見守る。
 * その読み取りを終えてから失敗を返すので、確認のダイアログが閉じた後に、この読み取りが次の受付の表示を書き換えない。
 */
async function beginWps(onChange: (session: Session) => void, signal: AbortSignal) {
  let started: unknown;
  try {
    started = await startWps(signal);
  } catch (error) {
    if (isOutcomeUnknown(error) && !signal.aborted) {
      await followIfScanning(onChange, signal);
    }
    throw error;
  }
  onChange({ status: "scanning", remaining: SCANNING_SECONDS });
  follow(onChange, signal);
  return started;
}

/** WPS のボタンで機器をつなぐ (プリンターなど、パスワードを入れにくい機器向け) */
export function WpsCard() {
  const [session, setSession] = useState<Session>({ status: "idle" });
  const { request, result, dialog } = useConfirmedWrite();
  const controller = useRef<AbortController | null>(null);
  // 受付は画面を閉じても続き、Deco アプリからも始められるので、開いたときに受付中なら見守る。
  // ページを離れたら、受付の状態の読み取りをやめる (ルーター側の受付は時間で終わる)。
  useEffect(() => {
    controller.current = new AbortController();
    followIfScanning(setSession, controller.current.signal);
    return () => controller.current?.abort();
  }, []);

  function start() {
    request({
      title: "WPS で機器をつなぐ",
      description:
        "2 分の間、Deco が WPS の接続を受け付けます。その間に、つなぎたい機器の WPS ボタンを押してください。この間は、近くにある機器なら WPS でつなげるようになります。",
      confirmLabel: "受付を始める",
      destructive: false,
      send: () => {
        controller.current?.abort();
        const current = new AbortController();
        controller.current = current;
        return beginWps(setSession, current.signal);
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
          <p>受付中です。つなぎたい機器の WPS ボタンを押してください。</p>
        ) : null}
        {session.status === "done" ? (
          <p>
            {session.accessed
              ? "機器がつながりました。"
              : "受付が終わりました。つながらなかったときは、もう一度受付を始めてください。"}
          </p>
        ) : null}
      </div>
      {/* 残りの秒数は数秒ごとに変わるので、読み上げが続かないよう live region の外に出す */}
      {session.status === "scanning" ? (
        <p className="muted text-sm tabular-nums">あと {session.remaining} 秒</p>
      ) : null}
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
