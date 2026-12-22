import { type DedicatedPage, dedicatedPageFor } from "@/lib/dedicatedPages";
import { isRecord } from "@/lib/record";

const METHODS = ["get", "post"] as const;

// 機能を開いたときに自動で読む操作の名前 (先にあるものを使う) と、その値を書き込む操作の名前。
const READ_NAMES = ["read", "get", "getlist", "list", "load"] as const;
const WRITE_NAME_FOR_READ: Readonly<Record<string, string>> = { read: "write", get: "set" };

// 画面に出す機能の名前は path から /api/ を除いたもの。luci と TMP に同じ名前の form があるので、luci/・app/ は残す。
const API_PATH_PREFIX = /^\/api\//u;

type Schemas = Record<string, unknown>;

/** `$ref` と、省略できる値の `anyOf: [<schema>, null]` をたどった schema を返す関数 */
function schemaResolver(schemas: Schemas): (schema: unknown) => Record<string, unknown> {
  const resolve = (schema: unknown): Record<string, unknown> => {
    if (!isRecord(schema)) {
      return {};
    }
    const { $ref: reference, anyOf, ...rest } = schema;
    if (typeof reference === "string") {
      // description は参照先ではなく、参照した側に書かれる。
      return { ...resolve(schemas[reference.split("/").at(-1) ?? ""]), ...rest };
    }
    if (Array.isArray(anyOf)) {
      const nonNull = anyOf.find(
        (candidate: unknown) => !(isRecord(candidate) && candidate["type"] === "null"),
      );
      return { ...resolve(nonNull), ...rest };
    }
    return schema;
  };
  return resolve;
}

function fieldKind(schema: Record<string, unknown>): FieldKind {
  if (Array.isArray(schema["enum"])) {
    return { type: "enum", options: schema["enum"].map(String) };
  }
  switch (schema["type"]) {
    case "boolean":
    case "integer":
    case "number":
    case "string":
      return { type: schema["type"] };
    case "object": {
      const properties = schema["properties"];
      return { type: "object", knownKeys: isRecord(properties) ? Object.keys(properties) : [] };
    }
    default:
      return { type: "json" };
  }
}

function stringField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value : "";
}

function toField({
  name,
  schema,
  required,
}: {
  name: string;
  schema: Record<string, unknown>;
  required: boolean;
}): InputField {
  return {
    name,
    description: stringField(schema, "description"),
    required,
    defaultValue: schema["default"],
    kind: fieldKind(schema),
  };
}

function queryFields(
  parameters: unknown,
  resolve: (schema: unknown) => Record<string, unknown>,
): InputField[] {
  if (!Array.isArray(parameters)) {
    return [];
  }
  return parameters.flatMap((parameter: unknown) => {
    if (
      !(isRecord(parameter) && parameter["in"] === "query" && typeof parameter["name"] === "string")
    ) {
      return [];
    }
    const schema = resolve(parameter["schema"]);
    const description = stringField(parameter, "description");
    return [
      toField({
        name: parameter["name"],
        schema: description === "" ? schema : { ...schema, description },
        required: parameter["required"] === true,
      }),
    ];
  });
}

/** 要求の本文の入力欄。confirm は確認のダイアログで承認したときに付けるので、入力欄にしない */
function bodyFields(
  requestBody: unknown,
  resolve: (schema: unknown) => Record<string, unknown>,
): { body: ApiOperation["body"]; requiresConfirm: boolean } {
  if (!(isRecord(requestBody) && isRecord(requestBody["content"]))) {
    return { body: null, requiresConfirm: false };
  }
  const json = requestBody["content"]["application/json"];
  const schema = resolve(isRecord(json) ? json["schema"] : undefined);
  const required = Array.isArray(schema["required"]) ? schema["required"] : [];
  // API の本文はどれも pydantic のモデルで、項目を properties に持つ。
  const properties = isRecord(schema["properties"]) ? schema["properties"] : {};
  const fields = Object.entries(properties).flatMap(([name, property]) =>
    name === "confirm"
      ? []
      : [toField({ name, schema: resolve(property), required: required.includes(name) })],
  );
  return {
    body: { required: requestBody["required"] === true, fields },
    requiresConfirm: required.includes("confirm"),
  };
}

function toApiOperation({
  path,
  method,
  operation,
  resolve,
}: {
  path: string;
  method: (typeof METHODS)[number];
  operation: Record<string, unknown>;
  resolve: (schema: unknown) => Record<string, unknown>;
}): ApiOperation {
  const tags = operation["tags"];
  const name = operation["x-deco-operation"];
  const { body, requiresConfirm } = bodyFields(operation["requestBody"], resolve);
  return {
    id: `${method.toUpperCase()} ${path}`,
    method: method === "get" ? "GET" : "POST",
    path,
    tag: Array.isArray(tags) && typeof tags[0] === "string" ? tags[0] : "other",
    summary: stringField(operation, "summary"),
    description: stringField(operation, "description"),
    name: typeof name === "string" ? name : null,
    luciPath: stringField(operation, "x-deco-luci-path"),
    queryFields: queryFields(operation["parameters"], resolve),
    body,
    readOnly: method === "get" || operation["x-deco-read-only"] === true,
    requiresConfirm,
  };
}

/** 入力を何も与えずに呼べる読み取りの操作か (機能を開いたときに自動で呼んでよいか) */
function readableWithoutInput(operation: ApiOperation): boolean {
  return (
    operation.readOnly &&
    operation.queryFields.every((field) => !field.required) &&
    !(operation.body?.required ?? false)
  );
}

function catalogGroup(id: string, operations: ApiOperation[]): OperationGroup {
  const byName = new Map(operations.map((operation) => [operation.name, operation]));
  const read =
    READ_NAMES.map((name) => byName.get(name)).find(
      (operation) => operation !== undefined && readableWithoutInput(operation),
    ) ?? null;
  const writeName =
    read === null || read.name === null ? undefined : WRITE_NAME_FOR_READ[read.name];
  const write = writeName === undefined ? undefined : byName.get(writeName);
  const dedicatedPage = dedicatedPageFor(id);
  return {
    id,
    tag: operations[0]?.tag ?? "other",
    title: id.replace(API_PATH_PREFIX, ""),
    luciPath: operations[0]?.luciPath ?? "",
    operations,
    read,
    write: write === undefined || write.readOnly || dedicatedPage !== null ? null : write,
    dedicatedPage,
  };
}

function pathGroup(path: string, operations: ApiOperation[]): OperationGroup {
  const get = operations.find((operation) => operation.method === "GET");
  return {
    id: path,
    tag: operations[0]?.tag ?? "other",
    title: path.replace(API_PATH_PREFIX, ""),
    luciPath: "",
    operations,
    read: get !== undefined && readableWithoutInput(get) ? get : null,
    write: null,
    dedicatedPage: null,
  };
}

/** 機能のまとまりの id。catalog の path は /api/<luci|app>/<module か controller>/<form>/<operation> */
function groupId(operation: ApiOperation): string {
  return operation.name === null
    ? operation.path
    : operation.path.slice(0, operation.path.lastIndexOf("/"));
}

/** 入力欄の種類。OpenAPI の schema の型から決める */
export type FieldKind =
  | { type: "boolean" }
  | { type: "integer" }
  | { type: "number" }
  | { type: "string" }
  | { type: "enum"; options: string[] }
  /** 項目名と値を並べて書く object (ルーターへそのまま渡す params など)。knownKeys は schema が定める項目名 */
  | { type: "object"; knownKeys: string[] }
  /** 配列など、JSON で書く値 */
  | { type: "json" };

/** query parameter か、要求の本文の項目 1 つ分の入力欄 */
export interface InputField {
  name: string;
  description: string;
  required: boolean;
  /** API の既定値。無ければ undefined */
  defaultValue: unknown;
  kind: FieldKind;
}

/** API の OpenAPI に載った 1 つの操作 (path と method の組) */
export interface ApiOperation {
  id: string;
  method: "GET" | "POST";
  path: string;
  tag: string;
  summary: string;
  description: string;
  /** catalog の操作 (`/api/luci/...`・`/api/app/...`) の operation の名前 (read・write など)。ほかの操作は null */
  name: string | null;
  /** luci の form のパス (例: admin/network?form=wan)。luci の操作でなければ空 */
  luciPath: string;
  queryFields: InputField[];
  /** 要求の本文。本文を取らない操作は null */
  body: { required: boolean; fields: InputField[] } | null;
  /** ルーターの状態を変えない操作か (GET と、catalog が読み取りとした操作) */
  readOnly: boolean;
  /** 本文の `confirm: true` で実行を確かめる操作か (再起動・初期化など) */
  requiresConfirm: boolean;
}

/**
 * 画面で 1 つの機能として扱う操作のまとまり。catalog の操作は luci の form・TMP の controller と form の組、
 * ほかは path ごとにまとめる。
 */
export interface OperationGroup {
  id: string;
  tag: string;
  title: string;
  /** luci の form のパス。TMP とほかの操作は空 */
  luciPath: string;
  operations: ApiOperation[];
  /** 機能を開いたときに呼んで今の値を出す操作。入力が要らない読み取りの操作に限る */
  read: ApiOperation | null;
  /** read の値を編集して書き込む操作 (read に対する write、get に対する set)。専用の画面がある機能では null */
  write: ApiOperation | null;
  /** この機能を変える専用の画面。無ければ null */
  dedicatedPage: DedicatedPage | null;
}

/** 画面に出す操作の名前。catalog の操作は operation の名前、ほかは method と path */
export function operationLabel(operation: ApiOperation): string {
  return operation.name ?? `${operation.method} ${operation.path}`;
}

/**
 * OpenAPI の文書から、画面から呼べる操作を機能ごとにまとめた一覧を作る。
 * API の外 (`/api/` で始まらない path) は除く。
 */
export function parseOperationGroups(document: unknown): OperationGroup[] {
  if (!(isRecord(document) && isRecord(document["paths"]))) {
    throw new Error("OpenAPI document has no paths");
  }
  const components = document["components"];
  const resolve = schemaResolver(
    isRecord(components) && isRecord(components["schemas"]) ? components["schemas"] : {},
  );
  const operations = Object.entries(document["paths"]).flatMap(([path, item]) =>
    path.startsWith("/api/") && isRecord(item)
      ? METHODS.flatMap((method) => {
          const operation = item[method];
          return isRecord(operation) ? [toApiOperation({ path, method, operation, resolve })] : [];
        })
      : [],
  );
  return [...Map.groupBy(operations, groupId)].map(([id, members]) =>
    members[0]?.name === null ? pathGroup(id, members) : catalogGroup(id, members),
  );
}
