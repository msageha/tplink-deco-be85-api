import { useCallback, useRef, useState } from "react";

import { callApi } from "@/api/client";
import { CurrentValues } from "@/components/CurrentValues";
import { LoadView } from "@/components/LoadView";
import { OperationForm, OperationKind } from "@/components/OperationForm";
import { type OperationGroup, operationLabel, parseOperationGroups } from "@/lib/operations";
import { useLoad } from "@/lib/useLoad";

async function loadGroups(signal: AbortSignal) {
  const response = await fetch("/openapi.json", { signal });
  if (!response.ok) {
    throw new Error(`${response.status}: failed to load /openapi.json`);
  }
  return parseOperationGroups(await response.json());
}

function matches(group: OperationGroup, needle: string): boolean {
  return [
    group.title,
    group.tag,
    group.luciPath,
    ...group.operations.flatMap((operation) => [
      operation.path,
      operation.summary,
      operation.description,
    ]),
  ].some((text) => text.toLowerCase().includes(needle));
}

function GroupBrowser({ groups }: { groups: OperationGroup[] }) {
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const needle = query.trim().toLowerCase();
  const searching = needle !== "";
  const matched = groups.filter((group) => matches(group, needle));
  const tags = [...new Set(matched.map((group) => group.tag))];
  const selected = groups.find((group) => group.id === selectedId);

  const listRef = useRef<HTMLElement>(null);
  const detailRef = useRef<HTMLDivElement>(null);

  function select(id: string | null) {
    const previous = selectedId;
    setSelectedId(id);
    // 狭い画面 (lg 未満) では一覧と詳細を切り替えて出す。切り替えた画面を先頭から見せ、フォーカスも移す
    // (隠した側のボタンにフォーカスが残ると、キーボードや読み上げで操作の行き先が分からなくなる)。
    if (!window.matchMedia("(width < 64rem)").matches) {
      return;
    }
    window.scrollTo({ top: 0 });
    requestAnimationFrame(() => {
      const target =
        id === null
          ? listRef.current?.querySelector<HTMLElement>(
              `[data-group-id="${CSS.escape(previous ?? "")}"]`,
            )
          : detailRef.current?.querySelector<HTMLElement>("h2");
      target?.focus();
    });
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[22rem_1fr] lg:items-start">
      <section
        aria-label="機能の一覧"
        ref={listRef}
        className={`card space-y-3 lg:sticky lg:top-20 ${selected ? "hidden lg:block" : ""}`}
      >
        {/* 一覧は長いので、スクロールしても絞り込みの欄を上部に残す */}
        <div className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-10 -mx-4 -mt-4 space-y-1 rounded-t-2xl bg-white px-4 pt-4 pb-2 lg:static lg:m-0 lg:p-0 dark:bg-slate-900">
          <input
            aria-label="機能の名前・path・説明で絞り込み"
            className="field w-full"
            onChange={(event) => setQuery(event.target.value)}
            placeholder="機能の名前・path・説明で絞り込み"
            type="search"
            value={query}
          />
          <p className="muted text-sm">
            {matched.length} / {groups.length} 件{searching ? "" : "・分類を押すと開きます"}
          </p>
        </div>
        <div className="space-y-1 lg:max-h-[calc(100dvh-14rem)] lg:overflow-y-auto">
          {matched.length === 0 ? (
            <p className="muted px-2 py-3 text-sm">
              条件に合う機能はありません。絞り込みの言葉を見直してください。
            </p>
          ) : null}
          {tags.map((tag) => {
            const inTag = matched.filter((group) => group.tag === tag);
            return (
              // 絞り込み中はすべて開く。key に絞り込み中かを入れ、切り替わったら開閉を作り直す。
              <details key={`${tag}:${searching}`} open={searching}>
                {/* summary を flex にすると開閉の印 (▶) が消えるので、通常の表示のままにする */}
                <summary className="min-h-11 cursor-pointer rounded-lg px-2 py-3 font-semibold text-sm hover:bg-slate-100 pointer-fine:min-h-0 pointer-fine:py-1.5 dark:hover:bg-slate-800">
                  {tag} <span className="muted font-normal text-sm">({inTag.length})</span>
                </summary>
                <ul className="space-y-0.5 pb-2">
                  {inTag.map((group) => (
                    <li key={group.id}>
                      <button
                        aria-pressed={group.id === selectedId}
                        data-group-id={group.id}
                        className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-left text-sm hover:bg-slate-100 aria-pressed:bg-sky-100 pointer-fine:min-h-9 dark:aria-pressed:bg-sky-950 dark:hover:bg-slate-800"
                        onClick={() => select(group.id)}
                        type="button"
                      >
                        <GroupKind group={group} />
                        <span className="break-all font-mono">{group.title}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            );
          })}
        </div>
      </section>
      {selected ? (
        // min-w-0: grid の列は既定で中身の最小幅より縮まないので、長い行の応答がページ全体を横に広げないようにする。
        <div className="min-w-0 space-y-3" ref={detailRef}>
          <button className="button lg:hidden" onClick={() => select(null)} type="button">
            ← 機能の一覧へ
          </button>
          {/* 機能を選び直したら、読み込みと入力を新しい機能のものに作り直す。 */}
          <GroupDetail group={selected} key={selected.id} />
        </div>
      ) : (
        <p className="muted hidden text-sm lg:block">左の一覧から機能を選んでください。</p>
      )}
    </div>
  );
}

/** 一覧での機能の印。今の値を編集できるか、見るだけか、操作を呼ぶだけか */
function GroupKind({ group }: { group: OperationGroup }) {
  if (group.write !== null) {
    return <span className="badge badge-ok shrink-0">編集</span>;
  }
  if (group.read !== null) {
    return (
      <span className="badge shrink-0 bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300">
        表示
      </span>
    );
  }
  return <span className="badge badge-off shrink-0">操作</span>;
}

/**
 * 1 つの機能。入力の要らない読み取りの操作 (read) は開いたときに呼んで今の値を出し、
 * その値を書き込む操作 (write) は今の値の編集から使わせる。ほかの操作は個別の入力欄で呼ばせる。
 */
function GroupDetail({ group }: { group: OperationGroup }) {
  const { read, write } = group;
  const load = useCallback(
    (signal: AbortSignal) =>
      read === null
        ? Promise.resolve(null)
        : callApi({
            method: read.method,
            path: read.path,
            query: new URLSearchParams(),
            body: undefined,
            signal,
          }),
    [read],
  );
  const { state, reload } = useLoad(load);
  // 開いたときに呼ぶ read も、入力欄 (params など) があれば、値を指定して呼べるよう個別にも出す。write も、今の値の
  // 編集では送れない項目 (読み取りの結果に無い項目) を送れるよう個別に出す。
  const others = group.operations.filter(
    (operation) =>
      !(
        operation === read &&
        operation.queryFields.length === 0 &&
        (operation.body?.fields.length ?? 0) === 0
      ),
  );

  return (
    <>
      <section className="card space-y-1">
        <h2 className="break-all font-mono font-semibold text-lg" tabIndex={-1}>
          {group.title}
        </h2>
        <p className="muted break-all text-sm">
          {group.tag}
          {group.luciPath === "" ? null : <span className="font-mono"> ・ {group.luciPath}</span>}
        </p>
      </section>
      {read === null ? null : (
        <CurrentValues
          dedicatedPage={group.dedicatedPage}
          read={read}
          reload={reload}
          state={state}
          title={group.title}
          write={write}
        />
      )}
      {others.length === 0 ? null : (
        <section className="card space-y-3">
          <h3 className="card-title">{read === null ? "操作" : "ほかの操作"}</h3>
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            {others.map((operation) => (
              <li className="py-1" key={operation.id}>
                {/* 操作が 1 つだけの機能は、開く手間を省いて最初から入力欄を出す */}
                <details className="group" open={others.length === 1 && read === null}>
                  <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg px-1 hover:bg-slate-100 [&::-webkit-details-marker]:hidden dark:hover:bg-slate-800">
                    <span
                      aria-hidden="true"
                      className="muted transition-transform group-open:rotate-90"
                    >
                      ▶
                    </span>
                    <OperationKind operation={operation} />
                    {/* catalog の操作の名前 (read など) は 1 語なので折らず、長い path だけを途中で折る */}
                    <span
                      className={`font-mono font-semibold text-sm ${operation.name === null ? "break-all" : "shrink-0 whitespace-nowrap"}`}
                    >
                      {operationLabel(operation)}
                    </span>
                    {operation.name === null ? null : (
                      <span className="muted min-w-0 truncate text-sm">{operation.summary}</span>
                    )}
                  </summary>
                  <div className="px-1 pt-2 pb-3">
                    <OperationForm
                      onPossibleChange={read === null ? undefined : reload}
                      operation={operation}
                    />
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

export function Operations() {
  const { state, reload } = useLoad(loadGroups);
  return (
    <LoadView onRetry={reload} state={state}>
      {(groups) => <GroupBrowser groups={groups} />}
    </LoadView>
  );
}
