import { useId, useState } from "react";

import { Details } from "@/components/Details";
import { JsonView } from "@/components/JsonView";
import { isRecord } from "@/lib/record";
import {
  formatValue,
  initialInput,
  isNested,
  isSecretName,
  type LeafKind,
  leafKind,
  MASK,
  parseInput,
  pathKey,
  type RawInput,
  sameValue,
  shownValue,
  type ValuePath,
} from "@/lib/values";

function Node({
  value,
  path,
  edit,
}: {
  value: unknown;
  path: ValuePath;
  edit: ValueEdit | undefined;
}) {
  if (!isNested(value)) {
    return <Leaf edit={edit} path={path} value={value} />;
  }
  return (
    <dl className="divide-y divide-slate-100 dark:divide-slate-800">
      {Object.entries(value).map(([key, child]) =>
        isNested(child) ? (
          <div className="py-2" key={key}>
            <dt className="break-all font-mono font-semibold text-sm">{key}</dt>
            <dd className="mt-1 border-slate-200 border-l-2 pl-3 dark:border-slate-700">
              <Node edit={edit} path={[...path, key]} value={child} />
            </dd>
          </div>
        ) : (
          <div
            className="grid gap-x-4 gap-y-1 py-2 sm:grid-cols-[minmax(8rem,14rem)_1fr] sm:items-start"
            key={key}
          >
            <dt className="break-all pt-0.5 font-mono text-sm">{key}</dt>
            <dd className="min-w-0">
              <Leaf edit={edit} path={[...path, key]} value={child} />
            </dd>
          </div>
        ),
      )}
    </dl>
  );
}

/** 伏せた値と、見せる・隠すのボタン */
function SecretText({ value }: { value: string }) {
  const [shown, setShown] = useState(false);
  const text = shown ? value : MASK;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className="break-all font-mono text-sm">{text}</span>
      <button className="button" onClick={() => setShown(!shown)} type="button">
        {shown ? "隠す" : "表示"}
      </button>
    </span>
  );
}

function Leaf({
  value,
  path,
  edit,
}: {
  value: unknown;
  path: ValuePath;
  edit: ValueEdit | undefined;
}) {
  // 入れ子の外側 (path が空) は、値の全体を置き換えることになるので編集させない。
  if (edit === undefined || path.length === 0) {
    return <LeafView secret={isSecretName(path.at(-1))} value={value} />;
  }
  return <LeafInput edit={edit} path={path} value={value} />;
}

function LeafView({ value, secret = false }: { value: unknown; secret?: boolean }) {
  if (secret && typeof value === "string" && value !== "") {
    return <SecretText value={value} />;
  }
  if (typeof value === "boolean" || value === "on" || value === "off") {
    const enabled = value === true || value === "on";
    return (
      <span className={`badge ${enabled ? "badge-ok" : "badge-off"} font-mono`}>
        {String(value)}
      </span>
    );
  }
  if (Array.isArray(value)) {
    return <ArrayView items={value} />;
  }
  if (value === "" || value === null || isRecord(value)) {
    return (
      <span className="muted font-mono text-sm">
        {value === "" ? '"" (空)' : formatValue(value)}
      </span>
    );
  }
  // 複数行の文字列 (/api/metrics の text format など) は、改行を保って出す。
  return (
    <span className="whitespace-pre-wrap break-all font-mono text-sm">{formatValue(value)}</span>
  );
}

function cellText(item: Record<string, unknown>, column: string): string {
  if (!Object.hasOwn(item, column)) {
    return "";
  }
  return isSecretName(column) ? MASK : formatValue(item[column]);
}

function ArrayView({ items }: { items: unknown[] }) {
  if (items.length === 0) {
    return <span className="muted text-sm">[] (空の一覧)</span>;
  }
  if (!items.every(isRecord)) {
    return <span className="break-all font-mono text-sm">{items.map(formatValue).join(", ")}</span>;
  }
  // 要素ごとに項目が違うことがあるので、どれかの要素にある項目をすべて列にする。
  const columns = [...new Set(items.flatMap((item) => Object.keys(item)))];
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
      <table className="data-table text-sm">
        <thead>
          <tr>
            <th scope="col">#</th>
            {columns.map((column) => (
              <th className="font-mono" key={column} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((item, index) => (
            // 要素を一意に表す項目はルーターの一覧ごとに違うので、並びの位置を key にする (表示し直すだけで並べ替えない)。
            // biome-ignore lint/suspicious/noArrayIndexKey: 上のとおり
            <tr key={index}>
              <td className="muted">{index + 1}</td>
              {columns.map((column) => (
                <td
                  className="max-w-xs truncate font-mono"
                  key={column}
                  title={isSecretName(column) ? undefined : formatValue(item[column])}
                >
                  {cellText(item, column)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** 文字列・数値・null を書く 1 行の入力欄。パスワード・鍵らしい項目は伏せ字にし、押したときだけ見せる */
function TextLeafField({
  input,
  kind,
  label,
  secret,
  describedBy,
  onChange,
}: {
  input: string;
  kind: LeafKind;
  label: string;
  secret: boolean;
  describedBy: string | undefined;
  onChange: (input: string) => void;
}) {
  const [shown, setShown] = useState(false);
  const field = (
    <input
      aria-describedby={describedBy}
      aria-invalid={describedBy !== undefined}
      aria-label={kind === "json" ? `${label} (JSON)` : label}
      autoComplete={secret ? "off" : undefined}
      className="field w-full scroll-mb-40 font-mono sm:scroll-mb-20"
      inputMode={kind === "number" ? "decimal" : undefined}
      onChange={(event) => onChange(event.target.value)}
      spellCheck={false}
      type={secret && !shown ? "password" : "text"}
      value={input}
    />
  );
  if (!secret) {
    return field;
  }
  return (
    <div className="flex gap-2">
      {field}
      <button className="button" onClick={() => setShown(!shown)} type="button">
        {shown ? "隠す" : "表示"}
      </button>
    </div>
  );
}

function LeafControl({
  value,
  input,
  label,
  secret,
  describedBy,
  onChange,
}: {
  value: unknown;
  input: RawInput;
  label: string;
  /** パスワード・鍵らしい項目か。入力欄を伏せ字にする */
  secret: boolean;
  describedBy: string | undefined;
  onChange: (input: RawInput) => void;
}) {
  const kind = leafKind(value);
  if (typeof input === "boolean") {
    const onOff = input ? "on" : "off";
    // 見た目と操作は Wi-Fi のページのスイッチ (EnableSwitch) にそろえる。こちらは押した時点では送らず、保存で送る。
    return (
      <button
        aria-checked={input}
        aria-label={label}
        className="flex min-h-11 scroll-mb-40 items-center gap-2 pointer-fine:min-h-8 sm:scroll-mb-20"
        onClick={() => onChange(!input)}
        role="switch"
        type="button"
      >
        <span
          aria-hidden="true"
          className={`relative h-7 w-12 rounded-full transition-colors ${
            input ? "bg-emerald-500" : "bg-slate-300 dark:bg-slate-700"
          }`}
        >
          <span
            className={`absolute top-0.5 left-0 h-6 w-6 rounded-full bg-white shadow transition-transform ${
              input ? "translate-x-5.5" : "translate-x-0.5"
            }`}
          />
        </span>
        <span className="font-mono text-sm">{kind === "onOff" ? onOff : String(input)}</span>
      </button>
    );
  }
  const common = {
    "aria-describedby": describedBy,
    "aria-invalid": describedBy !== undefined,
    spellCheck: false,
    value: input,
  };
  if (Array.isArray(value)) {
    // 配列は、要素の一部だけを送るとルーターが残りを消しうるので、全体を JSON で書き換えさせる。
    const textarea = (
      <textarea
        {...common}
        aria-label={`${label} (JSON)`}
        className="field h-28 w-full scroll-mb-40 font-mono text-sm sm:scroll-mb-20"
        onChange={(event) => onChange(event.target.value)}
      />
    );
    // object の配列は表で見せ、表で伏せたパスワード・鍵も書く JSON は、開いたときだけ出す。
    return value.length > 0 && value.every(isRecord) ? (
      <div className="space-y-2">
        <ArrayView items={value} />
        <Details summary="JSON で書き換える">{textarea}</Details>
      </div>
    ) : (
      textarea
    );
  }
  return (
    <TextLeafField
      describedBy={describedBy}
      input={input}
      kind={kind}
      label={label}
      onChange={onChange}
      secret={secret}
    />
  );
}

function LeafInput({ value, path, edit }: { value: unknown; path: ValuePath; edit: ValueEdit }) {
  const errorId = useId();
  const key = pathKey(path);
  const input = edit.inputs.get(key)?.input ?? initialInput(value);
  const parsed = parseInput(value, input);
  const changed = parsed.ok && !sameValue(parsed.value, value);
  const error = edit.errors.get(key);
  return (
    <div
      className={
        changed ? "-m-1 rounded-lg bg-amber-50 p-1 ring-2 ring-amber-400 dark:bg-amber-950/40" : ""
      }
    >
      <LeafControl
        describedBy={error === undefined ? undefined : errorId}
        input={input}
        label={path.join(" / ")}
        onChange={(next) => edit.onChange(path, next)}
        secret={isSecretName(path.at(-1))}
        value={value}
      />
      {changed ? (
        <p className="muted mt-1 break-all text-sm">
          変更前: <span className="font-mono">{shownValue(path, value)}</span>
        </p>
      ) : null}
      {error === undefined ? null : (
        <p className="mt-1 text-red-700 text-sm dark:text-red-300" id={errorId}>
          {error}
        </p>
      )}
    </div>
  );
}

/** 編集できる表示に渡す、入力欄の今の内容と変更の受け口 */
export interface ValueEdit {
  inputs: ReadonlyMap<string, { path: ValuePath; input: RawInput }>;
  errors: ReadonlyMap<string, string>;
  onChange: (path: ValuePath, input: RawInput) => void;
}

/**
 * ルーターが返した値を、項目名と値の一覧で出す。object は入れ子の一覧に、object の配列は表にする。
 * edit を渡すと、値を入力欄にして編集させる (配列は JSON で書かせる)。
 */
export function ValueTree({ value, edit }: { value: unknown; edit?: ValueEdit | undefined }) {
  return <Node edit={edit} path={[]} value={value} />;
}

/** 読み取った値。項目の一覧で出し、元の JSON も見られるようにする */
export function ValueResult({ value }: { value: unknown }) {
  return (
    <div className="space-y-2">
      <ValueTree value={value} />
      <Details summary="JSON で見る">
        <JsonView value={value} />
      </Details>
    </div>
  );
}
