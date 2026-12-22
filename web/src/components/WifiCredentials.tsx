import { useEffect, useId, useRef, useState } from "react";

const COPIED_MESSAGE_MS = 2000;

/** パスワードの表示・コピー */
export function WifiCredentials({
  label,
  password,
  open,
}: {
  label: string;
  password: string;
  /** パスワードで守らないネットワーク (オープン・OWE) か。password が空のときの表示を分ける */
  open: boolean;
}) {
  const [revealed, setRevealed] = useState(false);
  // コピーの結果。「コピーしました」だけは数秒で消し、手でコピーする案内は操作し終えるまで残す。
  const [message, setMessage] = useState<{ text: string; transient: boolean } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();

  useEffect(() => {
    if (message === null || !message.transient) {
      return;
    }
    const timer = window.setTimeout(() => setMessage(null), COPIED_MESSAGE_MS);
    return () => window.clearTimeout(timer);
  }, [message]);

  function selectForManualCopy(reason: string) {
    setRevealed(true);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.select();
    });
    setMessage({
      text: `${reason}パスワードを選択しました。長押しのメニューの「コピー」か、⌘C / Ctrl+C でコピーしてください`,
      transient: false,
    });
  }

  async function copy() {
    // Clipboard API は HTTPS か localhost のページでしか使えない。LAN の IP に http でつないだページと、
    // ブラウザが書き込みを拒んだときは、パスワードを表示して選択し、利用者のキー操作でコピーしてもらう。
    if (!window.isSecureContext) {
      selectForManualCopy("");
      return;
    }
    try {
      await navigator.clipboard.writeText(password);
      setMessage({ text: "コピーしました", transient: true });
    } catch {
      // ブラウザがクリップボードへの書き込みを拒んだ。理由 (英語の文言) は利用者の次の操作に要らないので出さず、
      // 手でコピーする方法に切り替える。
      selectForManualCopy("自動ではコピーできませんでした。");
    }
  }

  return (
    <div className="space-y-2 text-sm">
      {password === "" ? (
        <p className="muted">
          {open ? "パスワードなしで接続できます" : "パスワードを Deco から読み取れませんでした"}
        </p>
      ) : (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <label className="muted shrink-0" htmlFor={id}>
            パスワード
          </label>
          <input
            autoComplete="off"
            className="field min-w-0 flex-1 font-mono"
            id={id}
            readOnly={true}
            ref={input}
            type={revealed ? "text" : "password"}
            value={password}
          />
          <div className="grid grid-cols-2 gap-2 sm:flex">
            <button
              aria-label={`${label} のパスワードを${revealed ? "隠す" : "表示"}`}
              className="button"
              onClick={() => setRevealed(!revealed)}
              type="button"
            >
              {revealed ? "隠す" : "表示"}
            </button>
            <button
              aria-label={`${label} のパスワードをコピー`}
              className="button"
              onClick={copy}
              type="button"
            >
              コピー
            </button>
          </div>
        </div>
      )}
      {/* 読み上げに確実に伝わるよう、live region は最初から置いて中身だけを変える */}
      <p className="text-sm empty:hidden" role="status">
        {message?.text}
      </p>
    </div>
  );
}
