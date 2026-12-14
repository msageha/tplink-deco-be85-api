// API の /docs (Swagger UI) が読む swagger-ui-dist の配布物を、ビルド結果の swagger-ui/ に置く。CDN から読むと、
// API と同じ origin で動く script の中身を固定できないので、lockfile で固定した package から配る。
import type { APIRoute, GetStaticPaths } from "astro";
// Swagger UI 自身のライセンス (Apache-2.0) と、それが求める NOTICE
import license from "swagger-ui-dist/LICENSE?raw";
import notice from "swagger-ui-dist/NOTICE?raw";
// biome-ignore lint/correctness/noUnresolvedImports: Vite の ?raw は中身の文字列を default export で返すが、biome は CSS の module として解決する
import css from "swagger-ui-dist/swagger-ui.css?raw";
import bundle from "swagger-ui-dist/swagger-ui-bundle.js?raw";
// bundle の先頭のコメントがこの名前で指す、bundle に含まれるライブラリのライセンスの表示
import bundleLicense from "swagger-ui-dist/swagger-ui-bundle.js.LICENSE.txt?raw";

const files: Record<string, string> = {
  "swagger-ui-bundle.js": bundle,
  "swagger-ui-bundle.js.LICENSE.txt": bundleLicense,
  "swagger-ui.css": css,
  LICENSE: license,
  NOTICE: notice,
};

export const getStaticPaths = (() =>
  Object.entries(files).map(([file, body]) => ({
    params: { file },
    props: { body },
  }))) satisfies GetStaticPaths;

export const GET: APIRoute<{ body: string }> = ({ props }) => new Response(props.body);
