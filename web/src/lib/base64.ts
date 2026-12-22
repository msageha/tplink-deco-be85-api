/** 文字列を UTF-8 の base64 にする。ルーターは名前 (機器名・ポート開放の名前など) を base64 で持つ */
export function encodeBase64Text(text: string): string {
  return btoa(String.fromCodePoint(...new TextEncoder().encode(text)));
}

/**
 * UTF-8 の base64 を文字列に戻す。base64 でないか UTF-8 として読めない値は、平文の名前としてそのまま返す
 * (Deco アプリ以外から登録した名前などで、ルーターが平文を返すことがあるため)。
 */
export function decodeBase64Text(text: string): string {
  try {
    const bytes = Uint8Array.from(atob(text), (char) => char.codePointAt(0) ?? 0);
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (error) {
    // atob は base64 でない文字列で DOMException を、fatal の TextDecoder は UTF-8 でない列で TypeError を投げる。
    if (error instanceof DOMException || error instanceof TypeError) {
      return text;
    }
    throw error;
  }
}
