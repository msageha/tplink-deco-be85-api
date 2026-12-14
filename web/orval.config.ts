import { defineConfig } from "orval";

const API_PREFIX = /^\/api\//u;
const WORD_SEPARATOR = /[^A-Za-z0-9]+/u;

/**
 * 生成する関数の名前を、HTTP メソッドと /api の後のパスから作る (POST /api/wireless/config → postWirelessConfig)。
 * 既定は FastAPI の operationId (`<関数名>_<パス>_<メソッド>`) から作るので長い。
 */
function operationName(_operation: unknown, route: string, verb: string): string {
  const [first = "", ...rest] = [
    verb,
    ...route.replace(API_PREFIX, "").split(WORD_SEPARATOR),
  ].filter((word) => word !== "");
  return first + rest.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join("");
}

export default defineConfig({
  api: {
    // mise run openapi-client と Dockerfile が、API のアプリから作った OpenAPI をここに置く (追跡しない)。
    input: { target: "openapi.json" },
    output: {
      target: "src/api/generated.ts",
      client: "fetch",
      mode: "single",
      // パス引数に区切りの文字 (/ など) が入っても、別の endpoint を指さないよう encode する。
      urlEncodeParameters: true,
      override: {
        // 生成物は追跡しないので、orval の版を書く header は要らない。
        header: false,
        operationName,
        // 失敗の応答は fetcher が ApiError にするので、成功の本文だけを返す型にする。
        fetch: { includeHttpResponseReturnType: false },
        mutator: { path: "src/api/client.ts", name: "fetcher" },
      },
    },
  },
});
