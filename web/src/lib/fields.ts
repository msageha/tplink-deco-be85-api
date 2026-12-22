import type { ApiOperation, InputField } from "@/lib/operations";
import { isRecord } from "@/lib/record";
import { parseJsonText, setOwn } from "@/lib/values";

type Parsed = { ok: true; value: unknown } | { ok: false; message: string };

let nextRowId = 0;

function parseJson(text: string, label: string): Parsed {
  const parsed = parseJsonText(text);
  return parsed.ok ? parsed : { ok: false, message: `${label}: ${parsed.message}` };
}

function parseNumber(
  text: string,
  { label, integer }: { label: string; integer: boolean },
): Parsed {
  const value = Number(text);
  const valid = text.trim() !== "" && (integer ? Number.isInteger(value) : Number.isFinite(value));
  return valid
    ? { ok: true, value }
    : { ok: false, message: `${label}: ${integer ? "整数" : "数値"}を入れてください` };
}

function parseRowValue(row: ParamRow): Parsed {
  switch (row.type) {
    case "string":
      return { ok: true, value: row.value };
    case "number":
      return parseNumber(row.value, { label: row.key, integer: false });
    case "boolean":
      return { ok: true, value: row.value === "true" };
    case "json":
      return parseJson(row.value, row.key);
    default:
      return row.type satisfies never;
  }
}

/** 入力欄の値。空の欄は undefined を返し、送らない (API の既定値を使う) */
function parseField(field: InputField, input: FieldInput): Parsed {
  if (typeof input !== "string") {
    const parsed = parseObjectInput(input, field.name);
    return parsed.ok && parsed.value === undefined && field.required
      ? { ok: false, message: `${field.name}: 項目を 1 つ以上入れてください` }
      : parsed;
  }
  if (input.trim() === "") {
    return field.required
      ? { ok: false, message: `${field.name}: 入力してください` }
      : { ok: true, value: undefined };
  }
  switch (field.kind.type) {
    case "boolean":
      return { ok: true, value: input === "true" };
    case "integer":
    case "number":
      return parseNumber(input, { label: field.name, integer: field.kind.type === "integer" });
    case "json":
      return parseJson(input, field.name);
    default:
      return { ok: true, value: input };
  }
}

/** 欄ごとの値。送らない欄 (空の欄) は含めず、読めない欄は errors に入れる */
function parseFields(
  fields: readonly InputField[],
  inputs: Readonly<Record<string, FieldInput>>,
  errors: Map<string, string>,
): Map<string, unknown> {
  const values = new Map<string, unknown>();
  for (const field of fields) {
    const parsed = parseField(field, inputs[field.name] ?? emptyInput(field));
    if (!parsed.ok) {
      errors.set(field.name, parsed.message);
    } else if (parsed.value !== undefined) {
      values.set(field.name, parsed.value);
    }
  }
  return values;
}

/** object の入力欄の 1 行の値の型 */
export type ParamType = "string" | "number" | "boolean" | "json";

export interface ParamRow {
  /** React の key。行の追加・削除で入力欄を取り違えないための番号 */
  id: number;
  key: string;
  type: ParamType;
  value: string;
}

/** object の入力欄。1 行に項目名と値を書く形と、JSON をそのまま書く形を切り替えられる */
export type ObjectInput = { mode: "rows"; rows: ParamRow[] } | { mode: "json"; text: string };

/** 入力欄の内容。object の欄は ObjectInput、ほかは入力された文字列 (真偽と選択肢も文字列で持つ) */
export type FieldInput = string | ObjectInput;

export function newRow(row: Partial<Omit<ParamRow, "id">> = {}): ParamRow {
  nextRowId += 1;
  return { id: nextRowId, key: "", type: "string", value: "", ...row };
}

export function emptyInput(field: InputField): FieldInput {
  return field.kind.type === "object" ? { mode: "rows", rows: [] } : "";
}

/** 行の並びを object にする。項目名も値も空の行は無視する */
export function rowsToObject(rows: readonly ParamRow[]): Parsed {
  const result: Record<string, unknown> = {};
  for (const row of rows.filter(({ key, value }) => key !== "" || value !== "")) {
    if (row.key === "") {
      return { ok: false, message: "項目名が空の行があります" };
    }
    if (Object.hasOwn(result, row.key)) {
      return { ok: false, message: `${row.key}: 同じ項目名が 2 回あります` };
    }
    const parsed = parseRowValue(row);
    if (!parsed.ok) {
      return parsed;
    }
    setOwn(result, row.key, parsed.value);
  }
  return { ok: true, value: result };
}

/** JSON の object を行の並びにする。値の型は JSON の型から決め、入れ子の値と null は JSON の行にする */
export function objectToRows(value: Record<string, unknown>): ParamRow[] {
  return Object.entries(value).map(([key, item]) => {
    switch (typeof item) {
      case "string":
        return newRow({ key, type: "string", value: item });
      case "number":
        return newRow({ key, type: "number", value: String(item) });
      case "boolean":
        return newRow({ key, type: "boolean", value: String(item) });
      default:
        return newRow({ key, type: "json", value: JSON.stringify(item) });
    }
  });
}

/** object の入力欄の値。何も書かれていなければ undefined (項目を送らない) */
export function parseObjectInput(input: ObjectInput, label: string): Parsed {
  if (input.mode === "rows") {
    const parsed = rowsToObject(input.rows);
    return parsed.ok && isRecord(parsed.value) && Object.keys(parsed.value).length === 0
      ? { ok: true, value: undefined }
      : parsed;
  }
  if (input.text.trim() === "") {
    return { ok: true, value: undefined };
  }
  const parsed = parseJson(input.text, label);
  return parsed.ok && !isRecord(parsed.value)
    ? { ok: false, message: `${label}: { } で囲んだ object を書いてください` }
    : parsed;
}

/** 入力欄の内容から、操作に送る query と本文を組み立てる。読めない欄があれば、欄ごとの理由を返す */
export function buildRequest(
  operation: ApiOperation,
  inputs: Readonly<Record<string, FieldInput>>,
):
  | { ok: true; query: URLSearchParams; body: unknown }
  | { ok: false; errors: Map<string, string> } {
  const errors = new Map<string, string>();
  const query = new URLSearchParams();
  for (const [name, value] of parseFields(operation.queryFields, inputs, errors)) {
    query.set(name, String(value));
  }
  let body: unknown;
  if (operation.body !== null) {
    const values = parseFields(operation.body.fields, inputs, errors);
    // confirm は、確認のダイアログで承認してから送るときにだけ付ける (ここでは本文に入れない)。
    const omit = values.size === 0 && !operation.body.required && !operation.requiresConfirm;
    body = omit ? undefined : Object.fromEntries(values);
  }
  return errors.size > 0 ? { ok: false, errors } : { ok: true, query, body };
}

/** confirm を求める操作は、確認のダイアログで承認したときだけ confirm: true を付けて送る */
export function withConfirm(operation: ApiOperation, body: unknown): unknown {
  return operation.requiresConfirm && (body === undefined || isRecord(body))
    ? { ...body, confirm: true }
    : body;
}
