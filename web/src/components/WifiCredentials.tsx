import { useEffect, useId, useRef, useState } from "react";
import { encode } from "uqr";

import { Modal } from "@/components/Modal";

const COPIED_MESSAGE_MS = 2000;

/** QR コードのモジュールを SVG の矩形で描く (生成した SVG の文字列を HTML として埋め込まないため) */
function QrCode({ text }: { text: string }) {
  // 周りの余白は、QR コードの規格が求める 4 モジュール。
  const { data, size } = encode(text, { ecc: "M", border: 4 });
  const path = data
    .flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : [])))
    .join("");
  return (
    <svg
      aria-label="Wi-Fi に接続する QR コード"
      className="mx-auto aspect-square w-full max-w-64 rounded-lg bg-white"
      role="img"
      shapeRendering="crispEdges"
      viewBox={`0 0 ${size} ${size}`}
    >
      <path d={path} fill="black" />
    </svg>
  );
}

/** パスワードの表示・コピーと、接続用の QR コード */
export function WifiCredentials({
  label,
  ssid,
  password,
  open,
  qrText,
}: {
  label: string;
  ssid: string;
  password: string;
  /** パスワードで守らないネットワーク (オープン・OWE) か。password が空のときの表示を分ける */
  open: boolean;
  /** 接続用の QR コードの文字列。接続に要る情報がそろわないときは null で、QR コードを出さない */
  qrText: string | null;
}) {
  const [revealed, setRevealed] = useState(false);
  // コピーの結果。「コピーしました」だけは数秒で消し、手でコピーする案内は操作し終えるまで残す。
  const [message, setMessage] = useState<{ text: string; transient: boolean } | null>(null);
  const [qrOpen, setQrOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const manualPassword = password === "" ? "なし" : password;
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
    // 閉じている <dialog> も兄弟の余白の計算に入るので、Modal は余白を付けるまとまりの外に置く。
    <>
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
        {qrText === null ? null : (
          <button className="button w-full sm:w-auto" onClick={() => setQrOpen(true)} type="button">
            QR コードで共有 (スマホのカメラで接続)
          </button>
        )}
        {/* 読み上げに確実に伝わるよう、live region は最初から置いて中身だけを変える */}
        <p className="text-sm empty:hidden" role="status">
          {message?.text}
        </p>
      </div>
      <Modal
        closable={true}
        onClose={() => setQrOpen(false)}
        open={qrOpen}
        title={`${label} の QR コード`}
      >
        {qrOpen && qrText !== null ? <QrCode text={qrText} /> : null}
        <ol className="mt-4 list-decimal space-y-1 pl-6">
          <li>スマートフォンのカメラを起動します。</li>
          <li>この QR コードにカメラを向けます。</li>
          <li>画面に出た通知を押すと、Wi-Fi につながります。</li>
        </ol>
        {/* QR コードを読めない機器では、手で入力してもらう */}
        <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-lg bg-slate-50 p-3 dark:bg-slate-950">
          <dt className="muted">Wi-Fi の名前</dt>
          <dd className="break-all font-semibold">{ssid}</dd>
          <dt className="muted">パスワード</dt>
          <dd className="break-all font-mono font-semibold">{manualPassword}</dd>
        </dl>
        <div className="mt-4 flex justify-end">
          <button
            className="button w-full sm:w-auto"
            onClick={() => setQrOpen(false)}
            type="button"
          >
            閉じる
          </button>
        </div>
      </Modal>
    </>
  );
}
