import { isRecord } from "@/lib/record";

interface FetchResult<T> {
  data?: T;
  error?: unknown;
  response: Response;
}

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

/** API の応答の本文を返す。失敗した応答は ApiError にする */
function unwrap<T>({ data, error, response }: FetchResult<T>): T {
  if (!response.ok || error !== undefined || data === undefined) {
    const routerErrorCode = isRecord(error) ? error["error_code"] : undefined;
    throw new ApiError(describeError(error, response), {
      status: response.status,
      routerErrorCode,
    });
  }
  return data;
}

/** API が失敗を返した応答。message は API の detail を読める形にしたもの */
export class ApiError extends Error {
  readonly status: number;
  /** 502 の本文の error_code。ルーターが返したエラーの値で、応答を解釈できなかったときは null */
  readonly routerErrorCode: unknown;

  constructor(
    message: string,
    {
      status,
      routerErrorCode,
      cause,
    }: { status: number; routerErrorCode: unknown; cause?: unknown },
  ) {
    super(message, { cause });
    this.name = "ApiError";
    this.status = status;
    this.routerErrorCode = routerErrorCode;
  }
}

/**
 * 型の無い呼び出し。OpenAPI から実行時に組み立てた操作 (上級者向けの画面) に使う。
 * 本文が JSON でない応答と、成功の status で本文が空の応答は ApiError にする。
 */
export async function callApi({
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
  const response = await fetch(`${path}${search}`, {
    method,
    signal: signal ?? null,
    ...(body !== undefined && {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  const text = await response.text();
  let parsed: unknown;
  try {
    parsed = text === "" ? undefined : JSON.parse(text);
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }
    throw new ApiError(`${response.status}: the response is not JSON`, {
      status: response.status,
      routerErrorCode: undefined,
      cause: error,
    });
  }
  return response.ok ? unwrap({ data: parsed, response }) : unwrap({ error: parsed, response });
}

/**
 * orval が生成する API の関数 (`generated.ts`) が要求を送る fetch。画面は API と同じ origin から配信されるので、相対パスで呼ぶ。
 * 成功の応答の本文を返し、失敗の応答と、成功の status で本文が空の応答は ApiError にする。失敗の応答の本文が JSON でない
 * とき (API との間の proxy が返す応答など) は、status だけから ApiError を作る。
 */
export async function fetcher<T>(url: string, init: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const text = await response.text();
  if (response.ok) {
    // 本文の形は API の OpenAPI から生成した呼び出し側の型 (T) に従う。
    return unwrap(text === "" ? { response } : { data: JSON.parse(text) as T, response });
  }
  let error: unknown = text;
  try {
    error = JSON.parse(text);
  } catch (cause) {
    if (!(cause instanceof SyntaxError)) {
      throw cause;
    }
  }
  return unwrap({ error, response });
}
