import { type ReactNode, useState } from "react";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { isOutcomeUnknown } from "@/lib/api";
import { errorMessage } from "@/lib/useLoad";

/** 確かめてから送る書き込み。確認の画面に出す説明と、送る要求の組 */
export interface Write<T> {
  title: string;
  description: ReactNode;
  confirmLabel: string;
  send: () => Promise<T>;
}

export type WriteResult<T> =
  | { ok: true; title: string; data: T }
  | { ok: false; title: string; message: string };

/**
 * 実機の設定を変える要求を、確認のダイアログで確かめてから送る。
 * 送信中は確認もキャンセルも受け付けず、同じ要求を二重に送らない。
 * `onPossibleChange` は、ルーターの状態が変わりえたとき (成功と、応答が届かず結果が分からないとき) に呼ぶ。
 * 現在の値の読み直しに使う。はっきり失敗したときは状態が変わらないので呼ばず、画面の入力を残す。
 */
export function useConfirmedWrite<T>(onPossibleChange?: () => void): {
  request: (write: Write<T>) => void;
  result: WriteResult<T> | null;
  dialog: ReactNode;
} {
  const [pending, setPending] = useState<Write<T> | null>(null);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<WriteResult<T> | null>(null);

  async function confirm() {
    if (pending === null || sending) {
      return;
    }
    setSending(true);
    try {
      const data = await pending.send();
      setResult({ ok: true, title: pending.title, data });
      onPossibleChange?.();
    } catch (error) {
      if (isOutcomeUnknown(error)) {
        setResult({
          ok: false,
          title: pending.title,
          message: `応答を受け取れず、反映されたかは分かりません。現在の値を確かめてください (${errorMessage(error)})`,
        });
        onPossibleChange?.();
      } else {
        setResult({ ok: false, title: pending.title, message: errorMessage(error) });
      }
    } finally {
      setSending(false);
      setPending(null);
    }
  }

  const dialog = (
    <ConfirmDialog
      confirmLabel={sending ? "送信中…" : (pending?.confirmLabel ?? "")}
      disabled={sending}
      onCancel={() => setPending(null)}
      onConfirm={confirm}
      open={pending !== null}
      title={pending?.title ?? ""}
    >
      {pending?.description}
    </ConfirmDialog>
  );
  return { request: setPending, result, dialog };
}
