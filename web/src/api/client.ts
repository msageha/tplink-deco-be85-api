import { isRecord } from "@/lib/record";

function describeError(error: unknown, response: Response): string {
  const detail =
    typeof error === "object" && error !== null && "detail" in error ? error.detail : undefined;
  if (typeof detail === "string") {
    return `${response.status}: ${detail}`;
  }
  // 422 は、検証に失敗した項目ごとの { loc, msg } の配列を返す。
  if (Array.isArray(detail)) {
    const messages = detail.map((item: unknown) =>
      typeof item === "object" && item !== null && "msg" in item
        ? describeValidationError(item)
        : String(item),
    );
    return `${response.status}: ${messages.join(" / ")}`;
  }
  return `${response.status}: ${response.statusText || "request failed"}`;
}

function describeValidationError(item: { msg: unknown; loc?: unknown }): string {
  const loc = Array.isArray(item.loc) ? item.loc.filter((part) => part !== "body").join(".") : "";
  return loc ? `${loc}: ${String(item.msg)}` : String(item.msg);
}

/** API が失敗を返した応答。message は API の detail を読める形にしたもの */
export class ApiError extends Error {
  readonly status: number;
  /** 502 の本文の error_code。ルーターが返したエラーの値で、応答を解釈できなかったときは null */
  readonly routerErrorCode: unknown;

  constructor(
    message: string,
    { status, routerErrorCode }: { status: number; routerErrorCode: unknown },
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.routerErrorCode = routerErrorCode;
  }
}

/**
 * orval が生成する API の関数 (`generated.ts`) が要求を送る fetch。画面は API と同じ origin から配信されるので、相対パスで呼ぶ。
 * 成功の応答の本文を返し、失敗の応答と、成功の status で本文が空の応答は ApiError にする。成功の status で本文が JSON で
 * ないときは、JSON.parse の SyntaxError をそのまま投げる (GET の text/plain の応答だけは文字列のまま返す)。
 */
export async function fetcher<T>(url: string, init: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const text = await response.text();
  // text を返す読み取り (/api/metrics の Prometheus の text format) は、本文の文字列をそのまま返す。
  // 書き込みは成功の status でも JSON を読めなければ結果が分からない (isOutcomeUnknown) ので、GET に限る。
  const readsText =
    (init.method ?? "GET") === "GET" &&
    response.headers.get("Content-Type")?.startsWith("text/plain") === true;
  if (response.ok && readsText) {
    // 呼び出し側の型 (T) は、OpenAPI の text/plain の応答から生成した string。
    return text as T;
  }
  if (response.ok && text !== "") {
    // 本文の形は API の OpenAPI から生成した呼び出し側の型 (T) に従う。
    return JSON.parse(text) as T;
  }
  // 失敗の応答の本文が JSON でないとき (API との間の proxy が返す応答など) は、status だけから ApiError を作る。
  let error: unknown;
  try {
    error = text === "" ? undefined : JSON.parse(text);
  } catch (cause) {
    if (!(cause instanceof SyntaxError)) {
      throw cause;
    }
  }
  throw new ApiError(describeError(error, response), {
    status: response.status,
    routerErrorCode: isRecord(error) ? error["error_code"] : undefined,
  });
}

/** 型の無い呼び出し。OpenAPI から実行時に組み立てた操作 (上級者向けの画面) に使う。 */
export function callApi({
  method,
  path,
  query,
  body,
  signal,
}: {
  method: "GET" | "POST";
  path: string;
  query: URLSearchParams;
  body: unknown;
  signal?: AbortSignal | undefined;
}): Promise<unknown> {
  const search = query.size > 0 ? `?${query}` : "";
  return fetcher(`${path}${search}`, {
    method,
    signal: signal ?? null,
    ...(body !== undefined && {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
}
