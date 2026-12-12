import createClient from "openapi-fetch";

import { isRecord } from "@/lib/record";
import type { paths } from "@/lib/schema";

// ルーターの失敗 (DecoError) と、ルーターに届かなかったとき (DecoConnectionError) の status。
const BAD_GATEWAY = 502;
// これより小さい status は成功。成功なのに本文を読めなかった応答の判定に使う。
const MULTIPLE_CHOICES = 300;
const GATEWAY_TIMEOUT = 504;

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
 * 書き込みの結果が分からない失敗か。応答が届かなかった (fetch の TypeError)・API がルーターに届かなかった (504)・
 * ルーターの応答を解釈できなかった (error_code が数値でない 502)・成功の status なのに本文を読めなかったときは、
 * ルーターが変更を反映した後の失敗も含むので、失敗とは言い切れない。error_code が数値の 502 は、ルーターが要求を拒否したもの。
 */
export function isOutcomeUnknown(error: unknown): boolean {
  // openapi-fetch は、成功の status の本文を JSON として読めないと SyntaxError を投げる。
  if (error instanceof TypeError || error instanceof SyntaxError) {
    return true;
  }
  if (!(error instanceof ApiError)) {
    return false;
  }
  return (
    error.status < MULTIPLE_CHOICES ||
    error.status === GATEWAY_TIMEOUT ||
    (error.status === BAD_GATEWAY && typeof error.routerErrorCode !== "number")
  );
}

/**
 * 型の無い呼び出し。OpenAPI から実行時に組み立てた操作 (API 操作の画面) に使う。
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
