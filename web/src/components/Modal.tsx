import { type ReactNode, useEffect, useId, useRef } from "react";

interface ModalProps {
  open: boolean;
  title: string;
  /** Esc キーで閉じさせない間 (送信中など) は false にする */
  closable: boolean;
  onClose: () => void;
  children: ReactNode;
}

/** 画面の操作を止めて内容を示すダイアログ (`<dialog>` の showModal) */
export function Modal({ open, title, closable, onClose, children }: ModalProps) {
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
      className="m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-2xl bg-white p-5 text-slate-900 shadow-xl backdrop:bg-black/50 sm:p-6 dark:bg-slate-900 dark:text-slate-100"
      // Esc キーで閉じる操作。開閉は open で決めるので、ブラウザには閉じさせない。
      onCancel={(event) => {
        event.preventDefault();
        if (closable) {
          onClose();
        }
      }}
      ref={dialog}
    >
      <h2 className="mb-3 font-semibold text-lg" id={titleId}>
        {title}
      </h2>
      {children}
    </dialog>
  );
}
