import { type ReactNode, useState } from "react";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { describeProblem, isOutcomeUnknown, type Problem } from "@/lib/errors";

/** 確かめてから送る書き込み。確認の画面に出す説明と、送る要求の組 */
export interface Write {
  title: string;
  description: ReactNode;
  confirmLabel: string;
  /** 通信を止める・元に戻せない操作か。確定のボタンを警告の色にする */
  destructive: boolean;
  send: () => Promise<unknown>;
}

export type WriteResult =
  | { ok: true; title: string; data: unknown }
  | {
      ok: false;
      title: string;
      problem: Problem;
      /** 応答が届かないなどで、ルーターが変更を反映したかが分からない */
      outcomeUnknown: boolean;
    };

/**
 * 実機の設定を変える要求を、確認のダイアログで確かめてから送る。
 * 送信中は確認もキャンセルも受け付けず、同じ要求を二重に送らない。
 * `onPossibleChange` は、ルーターの状態が変わりえたとき (成功と、結果が分からないとき) に呼ぶ。
 * 現在の値の読み直しに使う。はっきり失敗したときは状態が変わらないので呼ばず、画面の入力を残す。
 */
export function useConfirmedWrite(onPossibleChange?: () => void): {
  request: (write: Write) => void;
  result: WriteResult | null;
  dialog: ReactNode;
} {
  const [pending, setPending] = useState<Write | null>(null);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<WriteResult | null>(null);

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
      const problem = describeProblem(error);
      const outcomeUnknown = isOutcomeUnknown(error);
      setResult({
        ok: false,
        title: pending.title,
        problem: outcomeUnknown
          ? {
              ...problem,
              summary:
                "操作が反映されたか確かめられませんでした。少し待ってから、今の状態を確かめてください。",
            }
          : problem,
        outcomeUnknown,
      });
      if (outcomeUnknown) {
        onPossibleChange?.();
      }
    } finally {
      setSending(false);
      setPending(null);
    }
  }

  const dialog = (
    <ConfirmDialog
      confirmLabel={sending ? "送信中…" : (pending?.confirmLabel ?? "")}
      destructive={pending?.destructive ?? false}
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
