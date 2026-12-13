import createClient from "openapi-fetch";

import { isRecord } from "@/lib/record";
import type { paths } from "@/lib/schema";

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

/** API の応答の本文を返す。失敗した応答は ApiError にする */
export function unwrap<T>({ data, error, response }: FetchResult<T>): T {
  if (!response.ok || error !== undefined || data === undefined) {
    const routerErrorCode = isRecord(error) ? error["error_code"] : undefined;
    throw new ApiError(describeError(error, response), {
      status: response.status,
      routerErrorCode,
    });
  }
  return data;
}

/**
 * 型の無い呼び出し。OpenAPI から実行時に組み立てた操作 (上級者向けの画面) に使う。
 * 本文を読めない応答 (JSON でない・空) は data を undefined として unwrap に渡し、失敗にする。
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

// 画面は API と同じ origin から配信されるので、相対パスで呼ぶ。
export const api = createClient<paths>();
