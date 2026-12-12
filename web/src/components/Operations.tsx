import { type SubmitEvent, useEffect, useId, useRef, useState } from "react";

import { JsonView } from "@/components/JsonView";
import { LoadView } from "@/components/LoadView";
import { useConfirmedWrite } from "@/components/useConfirmedWrite";
import { callApi } from "@/lib/api";
import { type ApiOperation, parseOperations } from "@/lib/operations";
import { isRecord } from "@/lib/record";
import { errorMessage, useLoad } from "@/lib/useLoad";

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
  const matched = operations.filter((operation) =>
    [operation.path, operation.summary, operation.tag].some((text) =>
      text.toLowerCase().includes(needle),
    ),
  );
  const tags = [...new Set(matched.map((operation) => operation.tag))];
  const selected = operations.find((operation) => operation.id === selectedId);

  return (
    <div className="grid gap-4 lg:grid-cols-[22rem_1fr]">
      <section aria-label="操作の一覧" className="card space-y-3">
        <label className="flex flex-col gap-1 text-sm">
          絞り込み
          <input
            className="field"
            onChange={(event) => setQuery(event.target.value)}
            placeholder="path・説明・分類"
            type="search"
            value={query}
          />
        </label>
        <p className="text-slate-500 text-xs">
          {matched.length} / {operations.length} 件
        </p>
        <div className="max-h-[70vh] space-y-3 overflow-y-auto">
          {tags.map((tag) => (
            <div key={tag}>
              <h2 className="mb-1 font-semibold text-slate-500 text-xs">{tag}</h2>
              <ul className="space-y-0.5">
                {matched
                  .filter((operation) => operation.tag === tag)
                  .map((operation) => (
                    <li key={operation.id}>
                      <button
                        aria-pressed={operation.id === selectedId}
                        className="w-full rounded px-2 py-1 text-left text-xs hover:bg-slate-100 aria-pressed:bg-sky-100"
                        onClick={() => setSelectedId(operation.id)}
                        title={operation.summary}
                        type="button"
                      >
                        <OperationKind operation={operation} />{" "}
                        <span className="font-mono">{operation.path}</span>
                      </button>
                    </li>
                  ))}
              </ul>
            </div>
          ))}
        </div>
      </section>
      {selected ? (
        // 操作を選び直したら、入力と結果を新しい操作のものに作り直す。
        <OperationForm key={selected.id} operation={selected} />
      ) : (
        <p className="text-slate-500 text-sm">左の一覧から操作を選んでください。</p>
      )}
    </div>
  );
}

function OperationKind({ operation }: { operation: ApiOperation }) {
  if (operation.readOnly) {
    return <span className="text-sky-700">読取</span>;
  }
  return operation.requiresConfirm ? (
    <span className="font-semibold text-red-700">要確認</span>
  ) : (
    <span className="text-amber-700">書込</span>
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
        className="field h-40 w-full font-mono text-xs"
        id={id}
        name="body"
        onChange={(event) => onChange(event.target.value)}
        spellCheck={false}
        value={value}
      />
      {error === null ? null : (
        <p className="text-red-700 text-xs" id={`${id}-error`}>
          {error}
        </p>
      )}
      {requiresConfirm ? (
        <p className="text-slate-500 text-xs">
          confirm: true は、実行の確認で承認したときに付けて送ります。
        </p>
      ) : null}
    </div>
  );
}

function CallResultView({ result }: { result: CallResult }) {
  return result.ok ? (
    <div className="space-y-1">
      <p className="text-slate-500 text-xs">応答</p>
      <JsonView value={result.data} />
    </div>
  ) : (
    <p className="text-red-700 text-sm" role="alert">
      {result.message}
    </p>
  );
}

function OperationForm({ operation }: { operation: ApiOperation }) {
  const [body, setBody] = useState(operation.hasBody ? "{}" : "");
  const [bodyError, setBodyError] = useState<string | null>(null);
  const [readResult, setReadResult] = useState<CallResult | null>(null);
  const [reading, setReading] = useState(false);
  const write = useConfirmedWrite<unknown>();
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
          {operation.summary === "" ? null : <p className="text-slate-600">{operation.summary}</p>}
          {operation.description === "" ? null : (
            <p className="whitespace-pre-wrap text-slate-600">{operation.description}</p>
          )}
          {sentBody === undefined ? null : <JsonView value={sentBody} />}
        </div>
      ),
      confirmLabel: "実行する",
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
  const shownResult: CallResult | null = operation.readOnly ? readResult : write.result;

  return (
    <section className="card space-y-4">
      <div>
        <h2 className="font-mono font-semibold">
          {operation.method} {operation.path}
        </h2>
        <p className="mt-1 text-sm">
          <OperationKind operation={operation} /> {operation.summary}
        </p>
        {operation.description === "" ? null : (
          <p className="mt-2 whitespace-pre-wrap text-slate-600 text-sm">{operation.description}</p>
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
