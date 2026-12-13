import type { ReactNode } from "react";

import { ProblemText } from "@/components/ProblemText";
import type { LoadState } from "@/lib/useLoad";

interface LoadViewProps<T> {
  state: LoadState<T>;
  onRetry: () => void;
  children: (data: T) => ReactNode;
}

/** 読み込み中 (表示の場所を取っておくスケルトン)・失敗 (再試行のボタン付き)・成功の表示を切り替える */
export function LoadView<T>({ state, onRetry, children }: LoadViewProps<T>) {
  switch (state.status) {
    case "loading":
      return (
        <div aria-busy="true" aria-live="polite" className="space-y-3">
          <span className="sr-only">読み込み中</span>
          <div className="skeleton h-24" />
          <div className="skeleton h-40" />
        </div>
      );
    case "error":
      return (
        <div
          className="flex flex-wrap items-center gap-3 rounded-xl border border-red-200 bg-red-50 p-4 dark:border-red-900 dark:bg-red-950"
          role="alert"
        >
          <div className="text-red-900 dark:text-red-100">
            <p className="font-semibold">読み込めませんでした</p>
            <ProblemText problem={state.problem} />
          </div>
          <button className="button" onClick={onRetry} type="button">
            もう一度読み込む
          </button>
        </div>
      );
    case "ok":
      return children(state.data);
    default:
      // status の追加で case が漏れたら、型検査で失敗させる。
      return state satisfies never;
  }
}
