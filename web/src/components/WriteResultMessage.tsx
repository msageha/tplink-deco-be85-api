import { useEffect, useState } from "react";

import { ProblemText } from "@/components/ProblemText";
import type { WriteResult } from "@/components/useConfirmedWrite";

const SUCCESS_VISIBLE_MS = 4000;

/**
 * 直前に送った書き込みの成否を、画面下部に浮かべて出す (スクロールした位置からでも見えるように)。
 * 成功は数秒で消し (「閉じる」にフォーカスかマウスがある間は消さない)、失敗は閉じるまで残す。
 */
export function WriteResultMessage({ result }: { result: WriteResult<unknown> | null }) {
  const [shown, setShown] = useState<WriteResult<unknown> | null>(result);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    setShown(result);
  }, [result]);

  useEffect(() => {
    if (shown?.ok !== true || paused) {
      return;
    }
    const timer = window.setTimeout(() => setShown(null), SUCCESS_VISIBLE_MS);
    return () => window.clearTimeout(timer);
  }, [shown, paused]);

  return (
    // 外枠は画面の幅いっぱいなので、下の画面の操作を妨げないようクリックを通す。
    // 読み上げに確実に伝わるよう、live region の外枠は常に置いて中身だけを変える。
    <div
      aria-live={shown?.ok === false ? "assertive" : "polite"}
      className="pointer-events-none fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-40 flex justify-center px-4 sm:bottom-6"
    >
      {shown === null ? null : (
        <div
          className={`pointer-events-auto flex max-w-lg items-center gap-3 rounded-xl px-4 py-3 text-sm text-white shadow-lg ${
            shown.ok ? "bg-emerald-700" : "bg-red-700"
          }`}
        >
          <div className="break-words">
            {shown.title}:{" "}
            {shown.ok ? (
              <span className="whitespace-nowrap font-semibold">完了しました</span>
            ) : (
              <ProblemText problem={shown.problem} />
            )}
          </div>
          <button
            aria-label="閉じる"
            className="-my-3 -mr-3 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-white/80 hover:bg-white/10 hover:text-white"
            onBlur={() => setPaused(false)}
            onClick={() => {
              setShown(null);
              setPaused(false);
            }}
            onFocus={() => setPaused(true)}
            onMouseEnter={() => setPaused(true)}
            onMouseLeave={() => setPaused(false)}
            type="button"
          >
            ✕
          </button>
        </div>
      )}
    </div>
  );
}
