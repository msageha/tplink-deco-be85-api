// @ts-check
import react from "@astrojs/react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

export default defineConfig({
  // ビルドした静的ファイルは、API と同じ origin の `/static/` の下で配信される (`api/src/main.py` の mount)。
  base: "/static",
  // Astro がビルド時にインラインの script と style の hash を計算して、各ページの <meta http-equiv> に出す。
  // meta では frame-ancestors を指定できないので、それは API が静的ファイルの応答ヘッダに付ける (`api/src/api/web.py`)。
  security: {
    csp: {
      directives: [
        "default-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ],
    },
  },
  // markdown を使わない。既定の Shiki のコードの色付けはインラインの style を出し、CSP と両立しない (ビルドが警告する)。
  markdown: { syntaxHighlight: false },
  integrations: [react()],
  vite: {
    plugins: [tailwindcss()],
    server: {
      // astro dev だけ API と origin が分かれるので、API (`mise run dev`) へ proxy する。
      proxy: { "/api": "http://127.0.0.1:8000", "/openapi.json": "http://127.0.0.1:8000" },
    },
  },
});
