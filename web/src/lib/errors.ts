import { ApiError } from "@/lib/api";

// API の失敗の status (api/src/main.py の例外との対応)。
const BAD_REQUEST = 400;
const UNAUTHORIZED = 401;
const PAYLOAD_TOO_LARGE = 413;
const UNPROCESSABLE = 422;
const BAD_GATEWAY = 502;
const GATEWAY_TIMEOUT = 504;
// これより小さい status は成功。成功なのに本文を読めなかった応答の判定に使う。
const MULTIPLE_CHOICES = 300;

function summarize(error: unknown): string {
  // fetch の TypeError は、この機器から API のサーバーへ届かなかったことを表す。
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
