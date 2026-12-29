import { useEffect, useRef, useState } from "react";

import { getDeviceSpeedtest, postDeviceSpeedtest, type SpeedTest } from "@/api/generated";
import { LoadView } from "@/components/LoadView";
import { ProblemText } from "@/components/ProblemText";
import { RefreshStatus } from "@/components/RefreshStatus";
import { describeProblem, isOutcomeUnknown, type Problem } from "@/lib/errors";
import { readDuringTask } from "@/lib/readDuringTask";
import { useLoad } from "@/lib/useLoad";
import { wait } from "@/lib/wait";

const KBPS_PER_MBPS = 1000;
const MS_PER_SECOND = 1000;
// 測定は 1 分ほどかかる。結果を読み直す間隔と、測定が終わらないとみなすまでの時間。
const POLL_INTERVAL_MS = 5000;
const GIVE_UP_MS = 300_000;

type Run = { status: "idle" } | { status: "running" } | { status: "failed"; problem: Problem };

function loadSpeedTest(signal: AbortSignal) {
  return getDeviceSpeedtest({ signal });
}

function mbps(kbps: number | null | undefined): string {
  return kbps === null || kbps === undefined || kbps < 0 ? "-" : (kbps / KBPS_PER_MBPS).toFixed(1);
}

/** 前の結果より新しい測定が終わったか。ルーターは測定中も前の結果を返す */
function finishedAfter(result: SpeedTest, before: number | null | undefined): boolean {
  return (
    result.status === "idle" &&
    result.ever_tested === true &&
    typeof result.last_speed_test_time === "number" &&
    result.last_speed_test_time !== before &&
    typeof result.down_speed === "number" &&
    typeof result.up_speed === "number"
  );
}

/**
 * 測定を始めて、新しい結果が出るまで待つ。明示的に拒まれた失敗 (4xx・ルーターの error_code) は、測定が始まらなかったことを表す。
 * 結果が分からない失敗 (応答が届かない・中継の失敗など) では始まったかもしれないので、結果を読みに行く。
 */
async function runSpeedTest(signal: AbortSignal) {
  // 画面に出している結果は、定期の測定などの後では古く、比べると始まっていない測定を終わったと取り違える。
  const { last_speed_test_time: before } = await getDeviceSpeedtest({ signal });
  try {
    await postDeviceSpeedtest({ signal });
  } catch (error) {
    if (!isOutcomeUnknown(error) || signal.aborted) {
      throw error;
    }
  }
  const deadline = Date.now() + GIVE_UP_MS;
  while (Date.now() < deadline) {
    // 前の結果を見て次に読むかを決めるので、順に待って読む。
    // biome-ignore lint/performance/noAwaitInLoops: 上のとおり、読み直しを並べて送らない
    await wait(POLL_INTERVAL_MS, signal);
    const result = await readDuringTask(() => getDeviceSpeedtest({ signal }), {
      intervalMs: POLL_INTERVAL_MS,
      signal,
    });
    if (result.status === "fail") {
      throw new Error("the router reported the speed test as failed");
    }
    if (finishedAfter(result, before)) {
      return;
    }
  }
  throw new Error("no new speed test result within 5 minutes");
}

function SpeedTestResult({ result }: { result: SpeedTest }) {
  if (result.ever_tested !== true || typeof result.last_speed_test_time !== "number") {
    return <p className="muted text-sm">まだ測定していません。</p>;
  }
  const measuredAt = new Date(result.last_speed_test_time * MS_PER_SECOND);
  return (
    <div className="space-y-2">
      <dl className="grid grid-cols-2 gap-3">
        <div>
          <dt className="muted text-sm">下り (ダウンロード)</dt>
          <dd className="font-bold text-3xl tabular-nums">
            {mbps(result.down_speed)}
            <span className="muted font-normal text-base"> Mbps</span>
          </dd>
        </div>
        <div>
          <dt className="muted text-sm">上り (アップロード)</dt>
          <dd className="font-bold text-3xl tabular-nums">
            {mbps(result.up_speed)}
            <span className="muted font-normal text-base"> Mbps</span>
          </dd>
        </div>
      </dl>
      <p className="muted text-sm">
        {measuredAt.toLocaleString("ja-JP", { dateStyle: "medium", timeStyle: "short" })} に測定
      </p>
    </div>
  );
}

/** インターネットの速度。前回の結果を出し、ボタンで測り直す (Deco が回線の速さを測る) */
export function SpeedTestCard() {
  const { state, reload } = useLoad(loadSpeedTest);
  const [run, setRun] = useState<Run>({ status: "idle" });
  // ページを離れたら、結果の待ち合わせをやめる (ルーター側の測定は止めない)。
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  function start() {
    if (run.status === "running") {
      return;
    }
    const current = new AbortController();
    controller.current = current;
    setRun({ status: "running" });
    runSpeedTest(current.signal).then(
      () => {
        setRun({ status: "idle" });
        reload();
      },
      (error: unknown) => {
        if (!current.signal.aborted) {
          setRun({ status: "failed", problem: describeProblem(error) });
          reload();
        }
      },
    );
  }

  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="card-title">インターネットの速度</h2>
          <p className="muted text-sm">Deco からインターネットまでの回線の速さです。</p>
        </div>
        <button
          className="button"
          disabled={run.status === "running" || state.status !== "ok"}
          onClick={start}
          type="button"
        >
          {run.status === "running" ? "測定しています… (1 分ほど)" : "速度を測る"}
        </button>
      </div>
      {run.status === "failed" ? (
        <div className="text-red-800 text-sm dark:text-red-200" role="alert">
          <p className="font-semibold">測定できませんでした。</p>
          <ProblemText problem={run.problem} />
        </div>
      ) : null}
      <LoadView onRetry={reload} state={state}>
        {(result) => <SpeedTestResult result={result} />}
      </LoadView>
      <RefreshStatus autoRefresh={false} onRefresh={reload} states={[state]} />
    </section>
  );
}
