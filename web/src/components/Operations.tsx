import { type SubmitEvent, useEffect, useId, useRef, useState } from "react";

import { callApi } from "@/api/client";
import { JsonView } from "@/components/JsonView";
import { LoadView } from "@/components/LoadView";
import { useConfirmedWrite } from "@/components/useConfirmedWrite";
import { errorMessage } from "@/lib/errors";
import { type ApiOperation, parseOperations } from "@/lib/operations";
import { isRecord } from "@/lib/record";
import { useLoad } from "@/lib/useLoad";

async function loadOperations(signal: AbortSignal) {
  const response = await fetch("/openapi.json", { signal });
  if (!response.ok) {
    throw new Error(`${response.status}: failed to load /openapi.json`);
  }
  return parseOperations(await response.json());
}

function OperationBrowser({ operations }: { operations: ApiOperation[] }) {
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const needle = query.trim().toLowerCase();
  const searching = needle !== "";
  const matched = operations.filter((operation) =>
    [operation.path, operation.summary, operation.description, operation.tag].some((text) =>
      text.toLowerCase().includes(needle),
    ),
  );
  const tags = [...new Set(matched.map((operation) => operation.tag))];
  const selected = operations.find((operation) => operation.id === selectedId);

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
              `[data-operation-id="${CSS.escape(previous ?? "")}"]`,
            )
          : detailRef.current?.querySelector<HTMLElement>("h2");
      target?.focus();
    });
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[22rem_1fr] lg:items-start">
      <section
        aria-label="操作の一覧"
        ref={listRef}
        className={`card space-y-3 lg:sticky lg:top-20 ${selected ? "hidden lg:block" : ""}`}
      >
        {/* 一覧は長いので、スクロールしても絞り込みの欄を上部に残す */}
        <div className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-10 -mx-4 -mt-4 space-y-1 rounded-t-2xl bg-white px-4 pt-4 pb-2 lg:static lg:m-0 lg:p-0 dark:bg-slate-900">
          <input
            aria-label="path・説明・分類で絞り込み"
            className="field w-full"
            onChange={(event) => setQuery(event.target.value)}
            placeholder="path・説明・分類で絞り込み"
            type="search"
            value={query}
          />
          <p className="muted text-sm">
            {matched.length} / {operations.length} 件{searching ? "" : "・分類を押すと開きます"}
          </p>
        </div>
        <div className="space-y-1 lg:max-h-[calc(100dvh-14rem)] lg:overflow-y-auto">
          {tags.map((tag) => {
            const inTag = matched.filter((operation) => operation.tag === tag);
            return (
              // 絞り込み中はすべて開く。key に絞り込み中かを入れ、切り替わったら開閉を作り直す。
              <details key={`${tag}:${searching}`} open={searching}>
                {/* summary を flex にすると開閉の印 (▶) が消えるので、通常の表示のままにする */}
                <summary className="min-h-11 cursor-pointer rounded-lg px-2 py-3 font-semibold text-sm hover:bg-slate-100 pointer-fine:min-h-0 pointer-fine:py-1.5 dark:hover:bg-slate-800">
                  {tag} <span className="muted font-normal text-sm">({inTag.length})</span>
                </summary>
                <ul className="space-y-0.5 pb-2">
                  {inTag.map((operation) => (
                    <li key={operation.id}>
                      <button
                        aria-pressed={operation.id === selectedId}
                        data-operation-id={operation.id}
                        className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-left text-sm hover:bg-slate-100 aria-pressed:bg-sky-100 pointer-fine:min-h-9 dark:aria-pressed:bg-sky-950 dark:hover:bg-slate-800"
                        onClick={() => select(operation.id)}
                        title={operation.summary}
                        type="button"
                      >
                        <OperationKind operation={operation} />
                        <span className="break-all font-mono">{operation.path}</span>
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
            ← 操作の一覧へ
          </button>
          {/* 操作を選び直したら、入力と結果を新しい操作のものに作り直す。 */}
          <OperationForm key={selected.id} operation={selected} />
        </div>
      ) : (
        <p className="muted hidden text-sm lg:block">左の一覧から操作を選んでください。</p>
      )}
    </div>
  );
}

function OperationKind({ operation }: { operation: ApiOperation }) {
  if (operation.readOnly) {
    return (
      <span className="badge shrink-0 bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300">
        読取
      </span>
    );
  }
  return operation.requiresConfirm ? (
    <span className="badge shrink-0 bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300">
      要確認
    </span>
  ) : (
    <span className="badge badge-warn shrink-0">書込</span>
  );
}

type CallResult = { ok: true; data: unknown } | { ok: false; message: string };

/** 入力された query parameter。空の欄は送らない (API の既定値を使う) */
function queryParameters(form: FormData): URLSearchParams {
  const query = new URLSearchParams();
  for (const [name, value] of form) {
    if (name !== "body" && typeof value === "string" && value !== "") {
      query.set(name, value);
    }
  }
  return query;
}

function parseJsonBody(
  text: string,
): { ok: true; value: unknown } | { ok: false; message: string } {
  if (text.trim() === "") {
    return { ok: true, value: undefined };
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    return { ok: false, message: `JSON として読めません: ${errorMessage(error)}` };
  }
}

/** confirm を求める操作は、確認のダイアログで承認したときだけ confirm: true を付けて送る */
function withConfirm(operation: ApiOperation, body: unknown): unknown {
  return operation.requiresConfirm && (body === undefined || isRecord(body))
    ? { ...body, confirm: true }
    : body;
}

function BodyField({
  id,
  value,
  error,
  requiresConfirm,
  onChange,
}: {
  id: string;
  value: string;
  error: string | null;
  requiresConfirm: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-1">
      <label className="block font-mono text-sm" htmlFor={id}>
        body (JSON)
      </label>
      <textarea
        aria-describedby={error === null ? undefined : `${id}-error`}
        aria-invalid={error !== null}
        className="field h-40 w-full font-mono text-sm"
        id={id}
        name="body"
        onChange={(event) => onChange(event.target.value)}
        spellCheck={false}
        value={value}
      />
      {error === null ? null : (
        <p className="text-red-700 text-sm dark:text-red-300" id={`${id}-error`}>
          {error}
        </p>
      )}
      {requiresConfirm ? (
        <p className="muted text-sm">
          confirm: true は、実行の確認で承認したときに付けて送ります。
        </p>
      ) : null}
    </div>
  );
}

function CallResultView({ result }: { result: CallResult }) {
  return result.ok ? (
    <div className="space-y-1">
      <p className="muted text-sm">応答</p>
      <JsonView value={result.data} />
    </div>
  ) : (
    <p className="text-red-700 text-sm dark:text-red-300" role="alert">
      {result.message}
    </p>
  );
}

function OperationForm({ operation }: { operation: ApiOperation }) {
  const [body, setBody] = useState(operation.hasBody ? "{}" : "");
  const [bodyError, setBodyError] = useState<string | null>(null);
  const [readResult, setReadResult] = useState<CallResult | null>(null);
  const [reading, setReading] = useState(false);
  const write = useConfirmedWrite();
  const id = useId();
  // 別の操作を選ぶとこのフォームは作り直されるので、読み取りの要求はフォームの寿命に合わせて中断する。
  const readController = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    readController.current = controller;
    return () => controller.abort();
  }, []);

  function read(query: URLSearchParams, sentBody: unknown) {
    const signal = readController.current?.signal;
    setReadResult(null);
    setReading(true);
    callApi({ method: operation.method, path: operation.path, query, body: sentBody, signal })
      .then(
        (data) => setReadResult({ ok: true, data }),
        (error: unknown) => {
          if (!signal?.aborted) {
            setReadResult({ ok: false, message: errorMessage(error) });
          }
        },
      )
      .finally(() => setReading(false));
  }

  function requestWrite(query: URLSearchParams, sentBody: unknown) {
    write.request({
      title: `${operation.method} ${operation.path}`,
      description: (
        <div className="space-y-2">
          <p>
            {operation.requiresConfirm
              ? "ネットワークを止めるか、元に戻せない操作です。実行しますか？"
              : "ルーターの設定を変更します。実行しますか？"}
          </p>
          {operation.summary === "" ? null : <p className="muted">{operation.summary}</p>}
          {operation.description === "" ? null : (
            <p className="muted whitespace-pre-wrap">{operation.description}</p>
          )}
          {sentBody === undefined ? null : <JsonView value={sentBody} />}
        </div>
      ),
      confirmLabel: "実行する",
      // 汎用の画面では操作の影響を判断できないので、書き込みはどれも警告の色で確かめる。
      destructive: true,
      send: () =>
        callApi({ method: operation.method, path: operation.path, query, body: sentBody }),
    });
  }

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (reading) {
      return;
    }
    const parsed = operation.hasBody
      ? parseJsonBody(body)
      : { ok: true as const, value: undefined };
    if (!parsed.ok) {
      setBodyError(parsed.message);
      return;
    }
    setBodyError(null);
    const query = queryParameters(new FormData(event.currentTarget));
    if (operation.readOnly) {
      read(query, parsed.value);
    } else {
      requestWrite(query, withConfirm(operation, parsed.value));
    }
  }

  // HTTP の成否だけを出し、成否の定型文は出さない。/api/raw などはルーターが拒否した応答も 200 の本文で返すので、
  // 「完了しました」と出すと拒否を成功に見せてしまう。
  // 上級者向けの画面なので、失敗は技術的な内容 (API の detail) をそのまま出す。結果が分からないときだけ、そう添える。
  let writeResult: CallResult | null = null;
  if (write.result?.ok === true) {
    writeResult = { ok: true, data: write.result.data };
  } else if (write.result?.ok === false) {
    writeResult = {
      ok: false,
      message: write.result.outcomeUnknown
        ? `反映されたか分かりません: ${write.result.problem.detail}`
        : write.result.problem.detail,
    };
  }
  const shownResult = operation.readOnly ? readResult : writeResult;

  return (
    <section className="card space-y-4">
      <div>
        <h2 className="break-all font-mono font-semibold" tabIndex={-1}>
          {operation.method} {operation.path}
        </h2>
        <p className="mt-1 text-sm">
          <OperationKind operation={operation} /> {operation.summary}
        </p>
        {operation.description === "" ? null : (
          <p className="muted mt-2 whitespace-pre-wrap text-sm">{operation.description}</p>
        )}
      </div>
      <form onSubmit={submit}>
        {/* 実行中は入力を固定し、表示する応答と入力を対応させる */}
        <fieldset className="space-y-3" disabled={reading}>
          {operation.queryParameters.map((name) => (
            <label className="flex items-center gap-2 text-sm" key={name}>
              <span className="w-28 font-mono">{name}</span>
              <input className="field" name={name} placeholder="省略可" />
            </label>
          ))}
          {operation.hasBody ? (
            <BodyField
              error={bodyError}
              id={`${id}-body`}
              onChange={(value) => {
                setBody(value);
                setBodyError(null);
              }}
              requiresConfirm={operation.requiresConfirm}
              value={body}
            />
          ) : null}
          <button
            className={operation.readOnly ? "button button-primary" : "button button-danger"}
            type="submit"
          >
            {reading ? "実行中…" : "実行"}
          </button>
        </fieldset>
      </form>
      {shownResult === null ? null : <CallResultView result={shownResult} />}
      {write.dialog}
    </section>
  );
}

export function Operations() {
  const { state, reload } = useLoad(loadOperations);
  return (
    <LoadView onRetry={reload} state={state}>
      {(operations) => <OperationBrowser operations={operations} />}
    </LoadView>
  );
}
