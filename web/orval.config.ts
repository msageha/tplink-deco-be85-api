import { defineConfig } from "orval";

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
        // 失敗の応答は fetcher が ApiError にするので、成功の本文だけを返す型にする。
        fetch: { includeHttpResponseReturnType: false },
        mutator: { path: "src/api/client.ts", name: "fetcher" },
      },
    },
  },
});
