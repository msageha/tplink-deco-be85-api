import { errorMessage } from "@/lib/errors";
import { isRecord } from "@/lib/record";

// パスワード・鍵らしい項目の名前。画面では値を伏せ、押したときだけ見せる (画面を人に見せているときに出さないため)。
const SECRET_NAME = /password|passwd|pwd|psk|secret|token|(?:private|preshared)_?key/iu;

function hasNonFiniteNumber(value: unknown): boolean {
  if (typeof value === "number") {
    return !Number.isFinite(value);
  }
  if (Array.isArray(value)) {
    return value.some(hasNonFiniteNumber);
  }
  return isRecord(value) && Object.values(value).some(hasNonFiniteNumber);
}

/**
 * path の位置に、画面が入力欄として出す値 (入れ子にしない値) があるか。読み直しで項目が消えたり、
 * 空の object が入れ子になったりした位置の入力は、画面に出ていないので送らない。
 */
function isEditableLeaf(value: unknown, path: ValuePath): boolean {
  let current = value;
  for (const key of path) {
    if (!(isRecord(current) && Object.hasOwn(current, key))) {
      return false;
    }
    current = current[key];
  }
  return path.length > 0 && !isNested(current);
}

/**
 * ルーターが返した値の中の位置。object の key を外側から並べる。配列の中は 1 つの値として扱い、位置を分けない
 * (配列の一部だけを送ると、ルーターは残りの要素を消しうるため)。
 */
export type ValuePath = readonly string[];

/** 編集の入力欄の種類。ルーターが返した値の型で決め、送るときも同じ型に戻す */
export type LeafKind = "boolean" | "onOff" | "number" | "text" | "json";

/** 入力欄の今の内容。スイッチは boolean、ほかは入力された文字列 */
export type RawInput = string | boolean;

export type ParsedInput = { ok: true; value: unknown } | { ok: false; message: string };

export interface ValueChange {
  path: ValuePath;
  before: unknown;
  after: unknown;
}

export function pathKey(path: ValuePath): string {
  return JSON.stringify(path);
}

/** 入れ子にして見せる object か (空の object は値として 1 行で見せる) */
export function isNested(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && Object.keys(value).length > 0;
}

export function leafKind(value: unknown): LeafKind {
  if (typeof value === "boolean") {
    return "boolean";
  }
  // luci の設定は、有効・無効を "on" / "off" の文字列で持つ。
  if (value === "on" || value === "off") {
    return "onOff";
  }
  if (typeof value === "number") {
    return "number";
  }
  return typeof value === "string" ? "text" : "json";
}

export function initialInput(value: unknown): RawInput {
  const kind = leafKind(value);
  switch (kind) {
    case "boolean":
      return value === true;
    case "onOff":
      return value === "on";
    case "number":
    case "text":
      return String(value);
    case "json":
      return JSON.stringify(value, null, 2);
    default:
      // 種類の追加で case が漏れたら、型検査で失敗させる。
      return kind satisfies never;
  }
}

/** 入力欄の内容を、元の値と同じ型の値に戻す */
export function parseInput(original: unknown, input: RawInput): ParsedInput {
  if (typeof input === "boolean") {
    const onOff = input ? "on" : "off";
    return { ok: true, value: leafKind(original) === "onOff" ? onOff : input };
  }
  switch (leafKind(original)) {
    case "number": {
      const value = Number(input);
      return input.trim() === "" || !Number.isFinite(value)
        ? { ok: false, message: "数値を入れてください" }
        : { ok: true, value };
    }
    case "json":
      return parseJsonText(input);
    default:
      return { ok: true, value: input };
  }
}

/**
 * 入力された JSON を読む。JSON.parse は 1e309 のような桁あふれを Infinity にし、送るときの JSON.stringify は
 * それを null にするので、入力と違う値を送らないよう有限でない数は誤りにする。
 */
export function parseJsonText(text: string): ParsedInput {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { ok: false, message: `JSON として読めません: ${errorMessage(error)}` };
  }
  return hasNonFiniteNumber(value)
    ? { ok: false, message: "JSON の数値が大きすぎます" }
    : { ok: true, value };
}

/** object に key の値を自分の項目として置く。`__proto__` のような key でも prototype を変えない */
export function setOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/** path の位置の値。無ければ undefined。継承した項目 (`__proto__` など) はたどらない */
export function valueAt(value: unknown, path: ValuePath): unknown {
  return path.reduce<unknown>(
    (current, key) => (isRecord(current) && Object.hasOwn(current, key) ? current[key] : undefined),
    value,
  );
}

/** JSON の値として等しいか。object の項目の順は問わず、配列の要素の順は問う */
export function sameValue(left: unknown, right: unknown): boolean {
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((item, index) => sameValue(item, right[index]))
    );
  }
  if (isRecord(left) && isRecord(right)) {
    const keys = Object.keys(left);
    return (
      keys.length === Object.keys(right).length &&
      keys.every((key) => Object.hasOwn(right, key) && sameValue(left[key], right[key]))
    );
  }
  return left === right;
}

/**
 * 編集した入力欄から、元の値と変わった項目を集める。読めない入力は errors に入れる。
 * inputs の key は pathKey の値。読み直した値で入力欄として出なくなった位置の入力は無視する。
 */
export function collectChanges(
  original: unknown,
  inputs: ReadonlyMap<string, { path: ValuePath; input: RawInput }>,
): { changes: ValueChange[]; errors: Map<string, string> } {
  const changes: ValueChange[] = [];
  const errors = new Map<string, string>();
  const present = [...inputs].filter(([, { path }]) => isEditableLeaf(original, path));
  for (const [key, { path, input }] of present) {
    const before = valueAt(original, path);
    const parsed = parseInput(before, input);
    if (!parsed.ok) {
      errors.set(key, parsed.message);
    } else if (!sameValue(parsed.value, before)) {
      changes.push({ path, before, after: parsed.value });
    }
  }
  return { changes, errors };
}

/** 変わった項目だけを、元の値の入れ子の形のまま並べた params */
export function changedParams(changes: readonly ValueChange[]): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  for (const { path, after } of changes) {
    let target = params;
    for (const key of path.slice(0, -1)) {
      const existing = Object.hasOwn(target, key) ? target[key] : undefined;
      const next: Record<string, unknown> = isRecord(existing) ? existing : {};
      setOwn(target, key, next);
      target = next;
    }
    const last = path.at(-1);
    if (last !== undefined) {
      setOwn(target, last, after);
    }
  }
  return params;
}

/** 書き込んだ後に読み直した値で、送った値と違う項目 */
export function unappliedChanges(changes: readonly ValueChange[], reread: unknown): ValueChange[] {
  return changes.filter(({ path, after }) => !sameValue(valueAt(reread, path), after));
}

/** 伏せた値の表示 */
export const MASK = "••••••••";

/** 表の 1 セルや 1 行に収まる短い表記。object と配列は JSON にし、中のパスワード・鍵らしい項目は伏せる */
export function formatValue(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  return value === undefined
    ? "(なし)"
    : JSON.stringify(value, (key, item: unknown) => (isSecretName(key) ? MASK : item));
}

/** パスワード・鍵らしい項目の名前か */
export function isSecretName(name: string | undefined): boolean {
  return name !== undefined && SECRET_NAME.test(name);
}

/** 表や確認の画面に出す、path の位置の値。パスワード・鍵らしい項目は伏せる */
export function shownValue(path: ValuePath, value: unknown): string {
  return isSecretName(path.at(-1)) ? MASK : formatValue(value);
}
