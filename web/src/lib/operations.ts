import { isRecord } from "@/lib/record";

const METHODS = ["get", "post"] as const;

function toApiOperation({
  path,
  method,
  operation,
  schemas,
}: {
  path: string;
  method: (typeof METHODS)[number];
  operation: Record<string, unknown>;
  schemas: unknown;
}): ApiOperation {
  const bodySchema = requestBodySchema(operation["requestBody"], schemas);
  const required =
    isRecord(bodySchema) && Array.isArray(bodySchema["required"]) ? bodySchema["required"] : [];
  const tags = operation["tags"];
  return {
    id: `${method.toUpperCase()} ${path}`,
    method: method === "get" ? "GET" : "POST",
    path,
    tag: Array.isArray(tags) && typeof tags[0] === "string" ? tags[0] : "other",
    summary: stringField(operation, "summary"),
    description: stringField(operation, "description"),
    queryParameters: Array.isArray(operation["parameters"])
      ? operation["parameters"].flatMap((parameter: unknown) =>
          isRecord(parameter) &&
          parameter["in"] === "query" &&
          typeof parameter["name"] === "string"
            ? [parameter["name"]]
            : [],
        )
      : [],
    hasBody: bodySchema !== undefined,
    readOnly: method === "get" || operation["x-deco-read-only"] === true,
    requiresConfirm: required.includes("confirm"),
  };
}

function stringField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value : "";
}

/** 要求の本文の JSON schema。`$ref` は components/schemas から引く。本文を取らない操作は undefined */
function requestBodySchema(requestBody: unknown, schemas: unknown): unknown {
  if (!(isRecord(requestBody) && isRecord(requestBody["content"]))) {
    return undefined;
  }
  const json = requestBody["content"]["application/json"];
  const schema = isRecord(json) ? json["schema"] : undefined;
  // 本文を省略できる操作の schema は anyOf: [<ref>, null] になる。
  const candidates =
    isRecord(schema) && Array.isArray(schema["anyOf"]) ? schema["anyOf"] : [schema];
  const reference = candidates.find(
    (candidate: unknown) => isRecord(candidate) && typeof candidate["$ref"] === "string",
  );
  const name = isRecord(reference) ? String(reference["$ref"]).split("/").at(-1) : undefined;
  return name !== undefined && isRecord(schemas) ? (schemas[name] ?? {}) : (schema ?? {});
}

/** API の OpenAPI に載った 1 つの操作 (path と method の組) */
export interface ApiOperation {
  id: string;
  method: "GET" | "POST";
  path: string;
  tag: string;
  summary: string;
  description: string;
  queryParameters: string[];
  hasBody: boolean;
  /** ルーターの状態を変えない操作か (GET と、catalog が読み取りとした操作) */
  readOnly: boolean;
  /** 本文の `confirm: true` で実行を確かめる操作か (再起動・初期化など) */
  requiresConfirm: boolean;
}

/** OpenAPI の文書から、画面から呼べる操作の一覧を作る。API の外 (`/api/` で始まらない path) は除く */
export function parseOperations(document: unknown): ApiOperation[] {
  if (!(isRecord(document) && isRecord(document["paths"]))) {
    throw new Error("OpenAPI document has no paths");
  }
  const schemas = isRecord(document["components"]) ? document["components"]["schemas"] : undefined;
  return Object.entries(document["paths"]).flatMap(([path, item]) => {
    if (!(path.startsWith("/api/") && isRecord(item))) {
      return [];
    }
    return METHODS.flatMap((method) => {
      const operation = item[method];
      return isRecord(operation) ? [toApiOperation({ path, method, operation, schemas })] : [];
    });
  });
}
