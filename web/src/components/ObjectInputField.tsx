import { useId, useState } from "react";

import {
  newRow,
  type ObjectInput,
  objectToRows,
  type ParamRow,
  type ParamType,
  parseObjectInput,
  rowsToObject,
} from "@/lib/fields";
import { isRecord } from "@/lib/record";

const TYPE_LABELS: Record<ParamType, string> = {
  string: "文字列",
  number: "数値",
  boolean: "真偽",
  json: "JSON",
};
const PARAM_TYPES: ParamType[] = ["string", "number", "boolean", "json"];

/** object の入力欄の 1 行。項目名・値の型・値と、行を消すボタン */
function ParamRowInput({
  row,
  index,
  label,
  keysListId,
  onChange,
  onRemove,
}: {
  row: ParamRow;
  /** 0 始まりの行の位置。項目名の無い行を読み上げで区別する */
  index: number;
  label: string;
  /** 項目名の候補の datalist の id */
  keysListId: string | undefined;
  onChange: (patch: Partial<ParamRow>) => void;
  onRemove: () => void;
}) {
  const name = row.key || `${index + 1} 行目`;
  return (
    <li className="flex flex-wrap items-start gap-2">
      <input
        aria-label={`${label} の ${index + 1} 行目の項目名`}
        className="field w-40 font-mono"
        list={keysListId}
        onChange={(event) => onChange({ key: event.target.value })}
        placeholder="項目名"
        spellCheck={false}
        value={row.key}
      />
      <select
        aria-label={`${name} の型`}
        className="field"
        onChange={(event) =>
          onChange({
            type: PARAM_TYPES.find((type) => type === event.target.value) ?? "string",
            value: event.target.value === "boolean" ? "true" : row.value,
          })
        }
        value={row.type}
      >
        {PARAM_TYPES.map((type) => (
          <option key={type} value={type}>
            {TYPE_LABELS[type]}
          </option>
        ))}
      </select>
      {row.type === "boolean" ? (
        <select
          aria-label={`${name} の値`}
          className="field min-w-40 flex-1 font-mono"
          onChange={(event) => onChange({ value: event.target.value })}
          value={row.value}
        >
          <option value="true">true</option>
          <option value="false">false</option>
        </select>
      ) : (
        <input
          aria-label={`${name} の値`}
          className="field min-w-40 flex-1 font-mono"
          inputMode={row.type === "number" ? "decimal" : undefined}
          onChange={(event) => onChange({ value: event.target.value })}
          placeholder="値"
          spellCheck={false}
          value={row.value}
        />
      )}
      <button aria-label={`${name} を消す`} className="button" onClick={onRemove} type="button">
        ✕
      </button>
    </li>
  );
}

/**
 * 項目名を自由に決められる object の入力欄。1 行に項目名・型・値を書く形と、JSON を直接書く形を切り替えられる。
 * knownKeys は、項目名の入力欄に候補として出す。
 */
export function ObjectInputField({
  label,
  value,
  knownKeys,
  describedBy,
  onChange,
}: {
  label: string;
  /** 欄の説明と入力の誤りの要素の id (空白区切り)。行の入力欄をまとめた group に結び付ける */
  describedBy: string | undefined;
  value: ObjectInput;
  knownKeys: string[];
  onChange: (value: ObjectInput) => void;
}) {
  const id = useId();
  // 形を切り替えられなかった理由 (書きかけの内容を読めないなど)。内容を変えたら消す。
  const [switchError, setSwitchError] = useState<string | null>(null);

  function change(next: ObjectInput) {
    setSwitchError(null);
    onChange(next);
  }

  function switchMode() {
    if (value.mode === "rows") {
      const parsed = rowsToObject(value.rows);
      if (!parsed.ok) {
        setSwitchError(parsed.message);
        return;
      }
      const empty = isRecord(parsed.value) && Object.keys(parsed.value).length === 0;
      change({ mode: "json", text: empty ? "" : JSON.stringify(parsed.value, null, 2) });
      return;
    }
    const parsed = parseObjectInput(value, label);
    if (!parsed.ok) {
      setSwitchError(parsed.message);
      return;
    }
    change({ mode: "rows", rows: isRecord(parsed.value) ? objectToRows(parsed.value) : [] });
  }

  function updateRow(rowId: number, patch: Partial<ParamRow>) {
    if (value.mode !== "rows") {
      return;
    }
    change({
      mode: "rows",
      rows: value.rows.map((row) => (row.id === rowId ? { ...row, ...patch } : row)),
    });
  }

  return (
    <fieldset aria-describedby={describedBy} className="space-y-2">
      {/* 見出しは欄の label が見せているので、読み上げ用にだけ置く */}
      <legend className="sr-only">{label}</legend>
      {value.mode === "rows" ? (
        <>
          {value.rows.length === 0 ? (
            <p className="muted text-sm">
              項目はありません。「項目を追加」で、送る項目を足します。
            </p>
          ) : (
            <ul className="space-y-2">
              {value.rows.map((row, index) => (
                <ParamRowInput
                  index={index}
                  key={row.id}
                  keysListId={knownKeys.length > 0 ? `${id}-keys` : undefined}
                  label={label}
                  onChange={(patch) => updateRow(row.id, patch)}
                  onRemove={() =>
                    change({
                      mode: "rows",
                      rows: value.rows.filter(({ id: rowId }) => rowId !== row.id),
                    })
                  }
                  row={row}
                />
              ))}
            </ul>
          )}
          {knownKeys.length > 0 ? (
            <datalist id={`${id}-keys`}>
              {knownKeys.map((key) => (
                <option key={key} value={key} />
              ))}
            </datalist>
          ) : null}
        </>
      ) : (
        <textarea
          aria-label={`${label} (JSON)`}
          className="field h-40 w-full font-mono text-sm"
          onChange={(event) => change({ mode: "json", text: event.target.value })}
          placeholder="{ }"
          spellCheck={false}
          value={value.text}
        />
      )}
      <div className="flex flex-wrap gap-2">
        {value.mode === "rows" ? (
          <button
            className="button"
            onClick={() => change({ mode: "rows", rows: [...value.rows, newRow()] })}
            type="button"
          >
            ＋ 項目を追加
          </button>
        ) : null}
        <button className="button" onClick={switchMode} type="button">
          {value.mode === "rows" ? "JSON で書く" : "1 項目ずつ書く"}
        </button>
      </div>
      {switchError === null ? null : (
        <p className="text-red-700 text-sm dark:text-red-300" role="alert">
          {switchError}
        </p>
      )}
    </fieldset>
  );
}
