import { ApiError } from "@/api/client";

// API の失敗の status (api/src/main.py の例外との対応。500 は API の想定外の失敗)。
const BAD_REQUEST = 400;
const UNAUTHORIZED = 401;
// 状態を変える要求を、開いたページの origin が API の Host と違うために API が拒んだ (api/src/main.py)。
const FORBIDDEN = 403;
const PAYLOAD_TOO_LARGE = 413;
const UNPROCESSABLE = 422;
const INTERNAL_SERVER_ERROR = 500;
const BAD_GATEWAY = 502;
const GATEWAY_TIMEOUT = 504;

function summarize(error: unknown): string {
  // fetch の TypeError は、API のサーバーと通信できなかった (要求が届かなかったか、応答を受け取る前に切れた) ことを表す。
  if (error instanceof TypeError) {
    return "サーバーと通信できませんでした。この機器がネットワークにつながっているか確かめてください。";
  }
  if (!(error instanceof ApiError)) {
    return "うまくいきませんでした。少し待ってからもう一度お試しください。";
  }
  switch (error.status) {
    case BAD_REQUEST:
    case UNPROCESSABLE:
      return "入力した内容に誤りがあります。内容を確かめてください。";
    case UNAUTHORIZED:
      return "Deco にログインできませんでした。サーバーに設定した Deco の管理パスワードを確かめてください。";
    case FORBIDDEN:
      return "このページからの操作はサーバーに拒否されました。サーバーのアドレスを直接開いて操作してください。";
    case PAYLOAD_TOO_LARGE:
      return "設定の内容が長すぎて Deco に送れませんでした。";
    case BAD_GATEWAY:
      return "Deco が操作を受け付けませんでした。少し待ってからもう一度お試しください。";
    case GATEWAY_TIMEOUT:
      return "Deco から応答がありませんでした。Deco の電源とケーブルを確かめて、少し待ってからもう一度お試しください。";
    default:
      return "うまくいきませんでした。少し待ってからもう一度お試しください。";
  }
}

/** 画面に出す失敗。summary は詳しくない人に向けた文、detail は調べるための技術的な内容 */
export interface Problem {
  summary: string;
  detail: string;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 失敗を、詳しくない人に向けた文と技術的な内容の組にする */
export function describeProblem(error: unknown): Problem {
  return { summary: summarize(error), detail: errorMessage(error) };
}

/**
 * 書き込みの結果が分からない失敗か。拒否されたと分かる失敗 (API の入力検証などの 4xx と、ルーターが error_code を
 * 返した 502) のほかは、ルーターが変更を反映した後の失敗も含むので、失敗とは言い切れない: 応答が届かなかった
 * (fetch の TypeError)・API や途中の中継が失敗した・成功の status なのに本文を読めなかった。
 */
export function isOutcomeUnknown(error: unknown): boolean {
  // API の関数が使う fetcher は、成功の status の本文を JSON として読めないと SyntaxError を投げる。
  if (error instanceof TypeError || error instanceof SyntaxError) {
    return true;
  }
  if (!(error instanceof ApiError)) {
    return false;
  }
  const rejected =
    (error.status >= BAD_REQUEST && error.status < INTERNAL_SERVER_ERROR) ||
    (error.status === BAD_GATEWAY && typeof error.routerErrorCode === "number");
  return !rejected;
}
