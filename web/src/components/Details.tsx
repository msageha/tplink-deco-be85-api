import type { ReactNode } from "react";

/** 技術的な詳細など、普段は見なくてよい情報を折りたたむ (ブラウザ標準の details / summary) */
export function Details({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <details className="group rounded-lg">
      {/* 印は自前の ▶ で出すので、ブラウザ標準の印 (Safari の -webkit-details-marker を含む) は消す */}
      <summary className="inline-flex min-h-11 list-none [&::-webkit-details-marker]:hidden cursor-pointer select-none items-center gap-1 font-semibold text-sky-800 text-sm hover:underline pointer-fine:min-h-8 dark:text-sky-300">
        <span aria-hidden="true" className="transition-transform group-open:rotate-90">
          ▶
        </span>
        {summary}
      </summary>
      <div className="mt-2 text-sm">{children}</div>
    </details>
  );
}
