import { type ReactNode, useEffect, useId, useRef } from "react";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  confirmLabel: string;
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
  disabled,
  onConfirm,
  onCancel,
  children,
}: ConfirmDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (open) {
      dialog.current?.showModal();
    } else {
      dialog.current?.close();
    }
  }, [open]);

  return (
    <dialog
      aria-labelledby={titleId}
      className="m-auto max-w-lg rounded-lg p-6 shadow-xl backdrop:bg-black/40"
      // Esc キーで閉じる操作。送信中は閉じさせない。
      onCancel={(event) => {
        event.preventDefault();
        if (!disabled) {
          onCancel();
        }
      }}
      ref={dialog}
    >
      <h2 className="mb-3 font-semibold text-lg" id={titleId}>
        {title}
      </h2>
      <div className="mb-6 text-sm">{children}</div>
      <div className="flex justify-end gap-2">
        <button className="button" disabled={disabled} onClick={onCancel} type="button">
          キャンセル
        </button>
        <button
          className="button button-danger"
          disabled={disabled}
          onClick={onConfirm}
          type="button"
        >
          {confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
