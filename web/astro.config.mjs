// @ts-check
import react from "@astrojs/react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

export default defineConfig({
  // ビルドした静的ファイルは、API と同じ origin の `/static/` の下で配信される (`api/src/main.py` の mount)。
  base: "/static",
  // astro dev は、文書で案内する URL (http://127.0.0.1:4321/static/) で開けるよう、IPv4 の loopback で待ち受ける。
  // 既定の localhost は、IPv6 を優先する環境で ::1 だけを待ち受ける。
  // astro dev が返す HTML にも、API サーバーと同じく操作画面を別の origin のページに埋め込ませないヘッダーを付ける。
  server: { host: "127.0.0.1", headers: { "Content-Security-Policy": "frame-ancestors 'none'" } },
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
      // astro dev だけ API と origin が分かれるので、API (`mise run dev`) へ proxy する。API は状態を変える要求の Origin を Host と
      // 照合するので、Host をブラウザが送ったまま転送する (文字列だけの指定は Host を転送先に書き換える)。
      proxy: {
        "/api": { target: "http://127.0.0.1:8000", changeOrigin: false },
        "/openapi.json": "http://127.0.0.1:8000",
      },
    },
  },
});
