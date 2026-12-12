import type { ReactNode } from "react";

import type { LoadState } from "@/lib/useLoad";

interface LoadViewProps<T> {
  state: LoadState<T>;
  onRetry: () => void;
  children: (data: T) => ReactNode;
}

/** 読み込み中・失敗 (再試行のボタン付き)・成功の表示を切り替える */
export function LoadView<T>({ state, onRetry, children }: LoadViewProps<T>) {
  switch (state.status) {
    case "loading":
      return (
        <p aria-live="polite" className="text-slate-500 text-sm">
          読み込み中…
        </p>
      );
    case "error":
      return (
        <div className="flex items-center gap-3" role="alert">
          <p className="text-red-700 text-sm">{state.message}</p>
          <button className="button" onClick={onRetry} type="button">
            再試行
          </button>
        </div>
      );
    case "ok":
      return children(state.data);
  }
}
