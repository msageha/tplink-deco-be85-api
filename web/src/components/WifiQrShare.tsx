import { useState } from "react";
import { encode } from "uqr";

import { Modal } from "@/components/Modal";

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

/**
 * 接続用の QR コードを開くボタンと、QR コードのダイアログ。
 * ボタンと <dialog> を兄弟として返す。閉じている <dialog> も `space-y-*` の余白の計算に入るので、呼び出し元は
 * `space-y-*` のまとまりに直接置かない (flex の gap は閉じた <dialog> を数えない)。
 */
export function WifiQrShare({ label, qrText }: { label: string; qrText: string }) {
  const [qrOpen, setQrOpen] = useState(false);

  return (
    <>
      <button
        aria-label={`${label} の QR コードを表示`}
        className="button w-full sm:w-auto"
        onClick={() => setQrOpen(true)}
        type="button"
      >
        QR コードを表示
      </button>
      <Modal
        closable={true}
        onClose={() => setQrOpen(false)}
        open={qrOpen}
        title={`${label} の QR コード`}
      >
        {qrOpen ? <QrCode text={qrText} /> : null}
        <ol className="mt-4 list-decimal space-y-1 pl-6">
          <li>スマートフォンのカメラを起動します。</li>
          <li>この QR コードにカメラを向けます。</li>
          <li>画面に出た通知を押すと、Wi-Fi につながります。</li>
        </ol>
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
