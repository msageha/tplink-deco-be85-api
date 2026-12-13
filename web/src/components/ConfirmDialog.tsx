import type { ReactNode } from "react";

import { Modal } from "@/components/Modal";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  confirmLabel: string;
  /** 通信を止める・元に戻せない操作なら true で、確定のボタンを警告の色にする */
  destructive: boolean;
  /** 送信中など、確認もキャンセルも受け付けない間は true にする */
  disabled: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children: ReactNode;
}

/** 実機の設定を変える操作の前に、何が変わるかを示して確かめる */
export function ConfirmDialog({
  open,
  title,
  confirmLabel,
  destructive,
  disabled,
  onConfirm,
  onCancel,
  children,
}: ConfirmDialogProps) {
  return (
    <Modal closable={!disabled} onClose={onCancel} open={open} title={title}>
      <div className="mb-6 text-sm">{children}</div>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button className="button" disabled={disabled} onClick={onCancel} type="button">
          キャンセル
        </button>
        <button
          className={destructive ? "button button-danger" : "button button-primary"}
          disabled={disabled}
          onClick={onConfirm}
          type="button"
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
