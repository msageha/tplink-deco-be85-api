import { decodeBase64Text } from "@/lib/format";
import type { components } from "@/lib/schema";

type WifiBand = components["schemas"]["WifiBand"];
type WirelessSettings = components["schemas"]["WirelessSettings"];

// QR コードの Wi-Fi の書式 (`WIFI:T:<方式>;S:<SSID>;P:<パスワード>;H:<非表示>;;`) で、値の中で区切りと解釈される文字。
// 値を二重引用符では囲まない (Android の parser は引用符を外さず、値の一部として扱う)。
const SPECIAL_CHARACTERS = /[\\;,:"]/gu;

function escapeValue(value: string): string {
  return value.replace(SPECIAL_CHARACTERS, (character) => `\\${character}`);
}

/**
 * スマートフォンのカメラで読むと Wi-Fi に接続できる QR コードの文字列。
 * パスワードの無いネットワーク (オープン・OWE) は `nopass`。6 GHz は規格上 WPA3 (SAE) か OWE だけなので `SAE`、
 * それ以外は `WPA` とする。2.4 / 5 GHz を `SAE` にしないのは、ルーターの encryption_mode の値が WPA3 専用と
 * WPA2 / WPA3 の移行モードのどちらを指すかが分からず、`SAE` にすると WPA2 だけの端末が移行モードに接続できなくなるため。
 */
export function wifiQrText({
  ssid,
  password,
  hidden,
  sae,
}: {
  ssid: string;
  password: string;
  hidden: boolean;
  /** WPA3 (SAE) だけを受け付けるネットワークか */
  sae: boolean;
}): string {
  const security =
    password === "" ? "T:nopass;" : `T:${sae ? "SAE" : "WPA"};P:${escapeValue(password)};`;
  return `WIFI:${security}S:${escapeValue(ssid)};${hidden ? "H:true;" : ""};`;
}

export interface EditableSettings {
  ssid: string;
  hidden: boolean;
}

/** ルーターの応答の 1 ネットワーク分を、画面に出す値として読む */
export function readNetwork(band: WifiBand, current: Record<string, unknown>) {
  // 応答に有効状態が無いときは不明として、切り替えを出さない (反転する元の値が分からない)。
  const enabled = typeof current["enable"] === "boolean" ? current["enable"] : null;
  const hidden = current["enable_hide_ssid"] === true;
  const rawSsid = typeof current["ssid"] === "string" ? current["ssid"] : "";
  // 平文に戻せない SSID は、ルーターの値のまま表示するが、接続の情報としては共有しない。
  const decodedSsid = decodeBase64Text(rawSsid);
  const ssid = decodedSsid ?? rawSsid;
  const encryption =
    typeof current["encryption_mode"] === "string" ? current["encryption_mode"] : null;
  // パスワードで守らないと分かるネットワーク (OWE・なし)。パスワードが応答に無いだけの暗号化されたネットワークと区別し、
  // そちらには「パスワードなし」と表示せず、パスワード無しの QR コードも出さない。
  const open = encryption === "owe" || encryption === "none";
  // パスワードを使わないネットワークの応答に以前のパスワードが残っていても、表示・共有しない。
  // 平文に戻せないパスワードは、読み取れなかったものとして扱う。
  const password =
    !open && typeof current["password"] === "string"
      ? (decodeBase64Text(current["password"]) ?? "")
      : "";
  const qrText =
    decodedSsid !== null && decodedSsid !== "" && (password !== "" || open)
      ? wifiQrText({ ssid: decodedSsid, password, hidden, sae: band === "band6" })
      : null;
  return { enabled, hidden, ssid, password, encryption, open, qrText };
}

/**
 * 編集フォームの入力から、送る設定と確認画面に出す変更点を作る。変更したかは編集を始めた時点の値 (base) と比べ、
 * 変更した項目がルーター側でも変わっていた (current が base と違う) ものは conflicts に入れ、ルーター側がすでに
 * 入力と同じ値になった項目は送らない。
 * パスワードは、入力欄に入れたときだけ変更とする (空欄は今のまま)。
 */
export function diffSettings({
  base,
  current,
  input,
}: {
  base: EditableSettings;
  current: EditableSettings;
  input: EditableSettings & { password: string };
}): { settings: WirelessSettings; changes: string[]; conflicts: string[] } {
  const settings: WirelessSettings = {};
  const changes: string[] = [];
  const conflicts: string[] = [];
  if (input.ssid !== base.ssid && input.ssid !== current.ssid) {
    settings.ssid = input.ssid;
    changes.push(`名前を「${input.ssid}」に`);
    if (current.ssid !== base.ssid) {
      conflicts.push(`名前 (今の値は「${current.ssid}」)`);
    }
  }
  if (input.password !== "") {
    settings.password = input.password;
    changes.push("パスワードを新しい値に");
  }
  if (input.hidden !== base.hidden && input.hidden !== current.hidden) {
    settings.enable_hide_ssid = input.hidden;
    // 真偽値なので、入力が base とも current とも違うなら base と current は同じで、競合は起きない。
    changes.push(input.hidden ? "名前を隠すように" : "名前を表示するように");
  }
  return { settings, changes, conflicts };
}
