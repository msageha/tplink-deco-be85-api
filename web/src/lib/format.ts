const PERCENT = 100;

/** ルーターの使用率 (0〜1 の比率) を百分率で表す */
export function formatUsage(ratio: number | null | undefined): string {
  return ratio === null || ratio === undefined ? "-" : `${Math.round(ratio * PERCENT)}%`;
}

/** ルーターが base64 で返す文字列 (SSID など) を平文にする。base64 の UTF-8 として読めなければ null */
export function decodeBase64Text(value: string): string | null {
  try {
    const bytes = Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
    // 先頭の U+FEFF も SSID の一部なので、BOM として落とさない。
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch (error) {
    // atob は base64 でない文字列で DOMException を、fatal の TextDecoder は UTF-8 でないバイト列で TypeError を投げる。
    if (error instanceof DOMException || error instanceof TypeError) {
      return null;
    }
    throw error;
  }
}
