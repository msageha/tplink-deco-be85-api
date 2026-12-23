import { useEffect, useState } from "react";

import { ApiError } from "@/api/client";
import { getHistory, type History, type HistoryRange } from "@/api/generated";
import { describeHistoryProblem, type Problem } from "@/lib/errors";
import { AUTO_REFRESH_INTERVAL_MS } from "@/lib/useLoad";

/** API に推移の記録先 (Prometheus) が設定されていないときの応答。 */
const HTTP_NOT_FOUND = 404;

/** answered は、記録先を設定した API が、記録先の失敗を応答したか。 */
type Outcome =
  { history: History } | { unavailable: true } | { problem: Problem; answered: boolean };

async function readHistory(range: HistoryRange, signal: AbortSignal): Promise<Outcome> {
  try {
    return { history: await getHistory({ range }, { signal }) };
  } catch (cause) {
    if (cause instanceof ApiError && cause.status === HTTP_NOT_FOUND) {
      return { unavailable: true };
    }
    return { problem: describeHistoryProblem(cause), answered: cause instanceof ApiError };
  }
}

export interface HistoryState {
  /** 推移。range を変えた直後は、読めるまで前の range の推移を残す。 */
  history: History | null;
  /** history が今の range のものでない (range を変えた後で、まだ読めていない) か。 */
  stale: boolean;
  /** 今の range の直近の読み取りの失敗。成功すると消える。 */
  problem: Problem | null;
  loading: boolean;
  /** API が推移を出せる (記録先が設定されている) か。応答で分かるまでは null。 */
  available: boolean | null;
}

/** range の推移を、開いた時・range を変えた時・一定の間隔・タブが見えるようになった時に読み直す。タブが隠れている間は読まない。 */
export function useHistory(range: HistoryRange): HistoryState {
  const [loaded, setLoaded] = useState<{ range: HistoryRange; history: History } | null>(null);
  const [failed, setFailed] = useState<{ range: HistoryRange; problem: Problem } | null>(null);
  const [loading, setLoading] = useState(false);
  const [available, setAvailable] = useState<boolean | null>(null);

  useEffect(() => {
    // range を変えた後や画面を閉じた後に、前の読み取りの結果で表示を上書きしない。
    let current: AbortController | null = null;
    const load = async () => {
      const controller = new AbortController();
      current = controller;
      setLoading(true);
      const outcome = await readHistory(range, controller.signal);
      // 打ち切った読み取りの後は、次の range の読み取りが loading と表示を持つ。
      if (controller.signal.aborted) {
        return;
      }
      current = null;
      setLoading(false);
      if ("history" in outcome) {
        setAvailable(true);
        setLoaded({ range, history: outcome.history });
        setFailed(null);
      } else if ("unavailable" in outcome) {
        setAvailable(false);
      } else {
        // サーバーと通信できなかった失敗では、記録先が設定されているか分からないので、前の判断を保つ。
        if (outcome.answered) {
          setAvailable(true);
        }
        setFailed({ range, problem: outcome.problem });
      }
    };
    const poll = () => {
      if (!document.hidden && current === null) {
        load();
      }
    };
    load();
    const timer = window.setInterval(poll, AUTO_REFRESH_INTERVAL_MS);
    document.addEventListener("visibilitychange", poll);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
      current?.abort();
    };
  }, [range]);

  return {
    history: loaded?.history ?? null,
    stale: loaded !== null && loaded.range !== range,
    problem: failed?.range === range ? failed.problem : null,
    loading,
    available,
  };
}
