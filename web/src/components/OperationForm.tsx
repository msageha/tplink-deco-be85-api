import { type SubmitEvent, useEffect, useId, useRef, useState } from "react";

import { callApi } from "@/api/client";
import { JsonView } from "@/components/JsonView";
import { ObjectInputField } from "@/components/ObjectInputField";
import { useConfirmedWrite } from "@/components/useConfirmedWrite";
import { ValueResult } from "@/components/ValueTree";
import { describeProblem, type Problem } from "@/lib/errors";
import { buildRequest, emptyInput, type FieldInput, withConfirm } from "@/lib/fields";
import { type ApiOperation, type InputField, operationLabel } from "@/lib/operations";
import { formatValue } from "@/lib/values";

type CallResult =
  { ok: true; data: unknown } | { ok: false; problem: Problem; outcomeUnknown: boolean };

/** 空の欄で使われる値の説明。API の既定値があればそれを示す */
function emptyHint(field: InputField): string {
  if (field.defaultValue !== undefined) {
    return `既定: ${formatValue(field.defaultValue)}`;
  }
  return field.required ? "" : "省略可";
}

function FieldInputControl({
  field,
  value,
  id,
  describedBy,
  invalid,
  onChange,
}: {
  field: InputField;
  value: FieldInput;
  id: string;
  describedBy: string | undefined;
  invalid: boolean;
  onChange: (value: FieldInput) => void;
}) {
  if (typeof value !== "string") {
    return (
      <ObjectInputField
        describedBy={describedBy}
        knownKeys={field.kind.type === "object" ? field.kind.knownKeys : []}
        label={field.name}
        onChange={onChange}
        value={value}
      />
    );
  }
  const common = { "aria-describedby": describedBy, "aria-invalid": invalid, id, value };
  if (field.kind.type === "boolean" || field.kind.type === "enum") {
    const options = field.kind.type === "boolean" ? ["true", "false"] : field.kind.options;
    const hint = emptyHint(field);
    return (
      <select
        {...common}
        className="field font-mono"
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">
          {field.required ? "選んでください" : `指定しない${hint === "" ? "" : ` (${hint})`}`}
        </option>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  }
  if (field.kind.type === "json") {
    return (
      <textarea
        {...common}
        className="field h-24 w-full font-mono text-sm"
        onChange={(event) => onChange(event.target.value)}
        placeholder={`${emptyHint(field)} (JSON)`.trim()}
        spellCheck={false}
      />
    );
  }
  return (
    <input
      {...common}
      className="field w-full font-mono"
      inputMode={field.kind.type === "string" ? undefined : "decimal"}
      onChange={(event) => onChange(event.target.value)}
      placeholder={emptyHint(field)}
      spellCheck={false}
    />
  );
}

/** 入力欄 1 つ分。項目名・API の説明・入力欄・入力の誤りを並べる */
function FieldControl({
  field,
  value,
  error,
  onChange,
}: {
  field: InputField;
  value: FieldInput;
  error: string | undefined;
  onChange: (value: FieldInput) => void;
}) {
  const id = useId();
  const describedBy = [
    field.description === "" ? null : `${id}-description`,
    error === undefined ? null : `${id}-error`,
  ]
    .filter((part) => part !== null)
    .join(" ");
  return (
    <div className="space-y-1">
      {/* object の欄は項目ごとの入力欄に名前を付けるので、label を 1 つの入力欄に結び付けない */}
      <label
        className="block font-mono font-semibold text-sm"
        htmlFor={typeof value === "string" ? id : undefined}
      >
        {field.name}
        {field.required ? <span className="text-red-700 dark:text-red-300"> (必須)</span> : null}
      </label>
      {field.description === "" ? null : (
        <p className="muted whitespace-pre-wrap text-sm" id={`${id}-description`}>
          {field.description}
        </p>
      )}
      <FieldInputControl
        describedBy={describedBy === "" ? undefined : describedBy}
        field={field}
        id={id}
        invalid={error !== undefined}
        onChange={onChange}
        value={value}
      />
      {error === undefined ? null : (
        <p className="text-red-700 text-sm dark:text-red-300" id={`${id}-error`}>
          {error}
        </p>
      )}
    </div>
  );
}

function CallResultView({ result }: { result: CallResult }) {
  if (result.ok) {
    return (
      <div className="space-y-1">
        <p className="muted text-sm">応答</p>
        <ValueResult value={result.data} />
      </div>
    );
  }
  return (
    <div className="text-red-700 text-sm dark:text-red-300" role="alert">
      {result.outcomeUnknown ? <p>反映されたか分かりません。</p> : null}
      {/* 上級者向けの画面なので、失敗は技術的な内容 (API の detail) をそのまま出す */}
      <p className="break-all font-mono">{result.problem.detail}</p>
    </div>
  );
}

/** 操作の一覧での操作の印。読み取り・書き込み・確認の要る書き込み */
export function OperationKind({ operation }: { operation: ApiOperation }) {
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

/** 1 つの操作を、OpenAPI の schema から作った入力欄で呼ぶ。読み取りはそのまま、書き込みは確かめてから送る */
export function OperationForm({
  operation,
  onPossibleChange,
}: {
  operation: ApiOperation;
  /** 書き込みでルーターの状態が変わりえたときに呼ぶ (機能の今の値を読み直す) */
  onPossibleChange: (() => void) | undefined;
}) {
  const fields = [...operation.queryFields, ...(operation.body?.fields ?? [])];
  const [inputs, setInputs] = useState<Record<string, FieldInput>>(() =>
    Object.fromEntries(fields.map((field) => [field.name, emptyInput(field)])),
  );
  const [errors, setErrors] = useState(new Map<string, string>());
  const [readResult, setReadResult] = useState<CallResult | null>(null);
  const [reading, setReading] = useState(false);
  const write = useConfirmedWrite(onPossibleChange);
  // 別の機能を選ぶとこのフォームは作り直されるので、読み取りの要求はフォームの寿命に合わせて中断する。
  const readController = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    readController.current = controller;
    return () => controller.abort();
  }, []);

  function read(query: URLSearchParams, body: unknown) {
    const signal = readController.current?.signal;
    setReadResult(null);
    setReading(true);
    callApi({ method: operation.method, path: operation.path, query, body, signal })
      .then(
        (data) => setReadResult({ ok: true, data }),
        (error: unknown) => {
          if (!signal?.aborted) {
            setReadResult({ ok: false, problem: describeProblem(error), outcomeUnknown: false });
          }
        },
      )
      .finally(() => setReading(false));
  }

  function requestWrite(query: URLSearchParams, body: unknown) {
    write.request({
      title: operationLabel(operation),
      description: (
        <div className="space-y-2">
          <p>
            {operation.requiresConfirm
              ? "ネットワークを止めるか、元に戻せない操作です。実行しますか？"
              : "ルーターの設定を変更します。実行しますか？"}
          </p>
          {operation.summary === "" ? null : <p className="muted">{operation.summary}</p>}
          <p className="muted break-all font-mono">
            {operation.method} {operation.path}
            {query.size > 0 ? `?${query}` : ""}
          </p>
          {body === undefined ? null : <JsonView value={body} />}
        </div>
      ),
      confirmLabel: "実行する",
      // 汎用の画面では操作の影響を判断できないので、書き込みはどれも警告の色で確かめる。
      destructive: true,
      send: () => callApi({ method: operation.method, path: operation.path, query, body }),
    });
  }

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (reading) {
      return;
    }
    const built = buildRequest(operation, inputs);
    if (!built.ok) {
      setErrors(built.errors);
      return;
    }
    setErrors(new Map());
    if (operation.readOnly) {
      read(built.query, built.body);
    } else {
      requestWrite(built.query, withConfirm(operation, built.body));
    }
  }

  // 成功は応答をそのまま見せ、成否の定型文は出さない。/api/raw などはルーターが拒否した応答も 200 の本文で返すので、
  // 「完了しました」と出すと拒否を成功に見せてしまう。
  let writeResult: CallResult | null = null;
  if (write.result?.ok === true) {
    writeResult = { ok: true, data: write.result.data };
  } else if (write.result?.ok === false) {
    writeResult = {
      ok: false,
      problem: write.result.problem,
      outcomeUnknown: write.result.outcomeUnknown,
    };
  }
  const shownResult = operation.readOnly ? readResult : writeResult;

  return (
    <div className="space-y-4">
      {operation.description === "" ? null : (
        <p className="muted whitespace-pre-wrap text-sm">{operation.description}</p>
      )}
      <form onSubmit={submit}>
        {/* 実行中は入力を固定し、表示する応答と入力を対応させる */}
        <fieldset className="space-y-4" disabled={reading}>
          {fields.map((field) => (
            <FieldControl
              error={errors.get(field.name)}
              field={field}
              key={field.name}
              onChange={(value) => setInputs((previous) => ({ ...previous, [field.name]: value }))}
              value={inputs[field.name] ?? emptyInput(field)}
            />
          ))}
          {operation.requiresConfirm ? (
            <p className="muted text-sm">
              confirm: true は、実行の確認で承認したときに付けて送ります。
            </p>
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
    </div>
  );
}
