import { useCallback, useEffect, useRef, useState } from "react";

import { describeProblem, type Problem } from "@/lib/errors";

// 自動更新の時期が来たかを確かめる間隔。自動更新の時刻は、この間隔の分だけ遅れうる。
const DUE_CHECK_MS = 5000;

/** 画面を開いている間に、状態を自動で読み直す間隔 */
export const AUTO_REFRESH_INTERVAL_MS = 60_000;

export type LoadState<T> =
  | { status: "loading" }
  | { status: "error"; problem: Problem }
  | {
      status: "ok";
      data: T;
      updatedAt: Date;
      /** 読み直しの最中か。読み直しの間も前の data を表示し続ける */
      refreshing: boolean;
      /** 直前の読み直しの失敗。表示している data はその前に読めたもの */
      refreshError: Problem | null;
    };

/**
 * `load` の結果を状態として持つ。`load` が変わると読み込みからやり直し、`reload` と自動更新は前の結果を
 * 表示したまま読み直す (編集中のフォームなど、画面の状態を作り直さないため)。
 * `refreshIntervalMs` を渡すと、タブが表示されていて読み取りの最中でないとき、前回の読み込みが終わってから
 * その間隔が経っていれば読み直す (隠れている間に経ったら、表示されたときに読み直す)。自動更新は進行中の読み取りを
 * 待ち、`reload` は進行中の読み取りを中断してやり直す。中断した要求の結果で表示を上書きしない。
 */
export function useLoad<T>(
  load: (signal: AbortSignal) => Promise<T>,
  { refreshIntervalMs }: { refreshIntervalMs?: number } = {},
): { state: LoadState<T>; reload: () => void } {
  const [state, setState] = useState<LoadState<T>>({ status: "loading" });
  const current = useRef<AbortController | null>(null);
  const inFlight = useRef(false);
  // 前回の読み込みが終わった時刻 (成功・失敗とも)。定期の自動更新は、失敗の後も次まで間隔を空ける。
  const settledAt = useRef(0);
  // 表示している値を読めた時刻。タブに戻ったときは、表示している値の古さで読み直すかを決める。
  const loadedAt = useRef(0);

  const run = useCallback(
    (keepData: boolean) => {
      current.current?.abort();
      const controller = new AbortController();
      current.current = controller;
      inFlight.current = true;
      setState((previous) =>
        keepData && previous.status === "ok"
          ? { ...previous, refreshing: true }
          : { status: "loading" },
      );
      load(controller.signal).then(
        (data) => {
          if (!controller.signal.aborted) {
            inFlight.current = false;
            settledAt.current = Date.now();
            loadedAt.current = settledAt.current;
            setState({
              status: "ok",
              data,
              updatedAt: new Date(),
              refreshing: false,
              refreshError: null,
            });
          }
        },
        (error: unknown) => {
          if (!controller.signal.aborted) {
            inFlight.current = false;
            settledAt.current = Date.now();
            const problem = describeProblem(error);
            setState((previous) =>
              keepData && previous.status === "ok"
                ? { ...previous, refreshing: false, refreshError: problem }
                : { status: "error", problem },
            );
          }
        },
      );
    },
    [load],
  );

  useEffect(() => {
    run(false);
    return () => current.current?.abort();
  }, [run]);

  const reload = useCallback(() => run(true), [run]);

  useEffect(() => {
    if (refreshIntervalMs === undefined) {
      return;
    }
    const refreshIfOlderThanInterval = (since: { current: number }) => {
      if (
        document.visibilityState === "visible" &&
        !inFlight.current &&
        Date.now() - since.current >= refreshIntervalMs
      ) {
        reload();
      }
    };
    const onTick = () => refreshIfOlderThanInterval(settledAt);
    const onVisibilityChange = () => refreshIfOlderThanInterval(loadedAt);
    const timer = window.setInterval(onTick, Math.min(refreshIntervalMs, DUE_CHECK_MS));
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [reload, refreshIntervalMs]);

  return { state, reload };
}
