import {
  WifiBand,
  WifiNetwork,
  type WifiNetworkConfig,
  type WirelessConfig,
  type WirelessSettings,
} from "@/api/generated";

// QR コードの Wi-Fi の書式 (`WIFI:T:<方式>;S:<SSID>;P:<パスワード>;H:<非表示>;;`) で、値の中で区切りと解釈される文字。
// 値を二重引用符では囲まない (Android の parser は引用符を外さず、値の一部として扱う)。
const SPECIAL_CHARACTERS = /[\\;,:"]/gu;

function escapeValue(value: string): string {
  return value.replace(SPECIAL_CHARACTERS, (character) => `\\${character}`);
}

type QrSecurity = "WPA" | "SAE" | "nopass";

// 暗号化方式 (ルーターの encryption_mode) ごとの、QR コードの認証方式。ほかの方式は QR コードを作らない。
// WPA3 専用 (wpa3) だけを SAE にする。WPA2 を受け付けるネットワークは、WPA3 と併用していても WPA で接続できる。
const QR_SECURITY: Record<string, QrSecurity> = {
  wpa: "WPA",
  wpa2: "WPA",
  "wpa2+wpa": "WPA",
  wpa3: "SAE",
  owe: "nopass",
  none: "nopass",
};

// ルーターが返す暗号化方式の値を、画面の表記にする。ほかの値は大文字にして出す。
const SECURITY_LABELS: Record<string, string> = {
  wpa2: "WPA2 (標準)",
  "wpa2+wpa": "WPA/WPA2 (古い機器もつながる)",
  wpa3: "WPA3 (より安全)",
  owe: "OWE (パスワードなしで暗号化)",
  none: "なし (暗号化しない)",
};

interface QrCredentials {
  ssid: string;
  password: string;
  hidden: boolean;
  security: QrSecurity;
}

/** スマートフォンのカメラで読むと Wi-Fi に接続できる QR コードの文字列 */
function wifiQrText({ ssid, password, hidden, security }: QrCredentials): string {
  const credentials =
    security === "nopass" ? "T:nopass;" : `T:${security};P:${escapeValue(password)};`;
  return `WIFI:${credentials}S:${escapeValue(ssid)};${hidden ? "H:true;" : ""};`;
}

export interface EditableSettings {
  ssid: string;
  hidden: boolean;
}

/** API の Wi-Fi の設定の 1 ネットワーク分を、画面に出す値として読む */
export function readNetwork(network: WifiNetworkConfig) {
  // 応答に有効状態が無いときは不明として、切り替えを出さない (反転する元の値が分からない)。
  const enabled = network.enable ?? null;
  const hidden = network.enable_hide_ssid === true;
  // null は、API が平文に戻せなかった (読み取れなかった) 値。
  const ssid = network.ssid ?? null;
  const encryption = network.encryption_mode ?? null;
  const security =
    encryption !== null && Object.hasOwn(QR_SECURITY, encryption)
      ? QR_SECURITY[encryption]
      : undefined;
  // パスワードで守らないと分かるネットワーク (OWE・なし)。パスワードが読めないだけの暗号化されたネットワークと区別し、
  // そちらには「パスワードなし」と表示せず、パスワード無しの QR コードも出さない。
  const open = security === "nopass";
  // パスワードを使わないネットワークの応答に以前のパスワードが残っていても、表示・共有しない。
  const password = open ? "" : (network.password ?? "");
  // QR コードに要る情報。そろわないときは null。
  const qr: QrCredentials | null =
    ssid !== null && ssid !== "" && security !== undefined && (open || password !== "")
      ? { ssid, password, hidden, security }
      : null;
  return { enabled, hidden, ssid, password, encryption, open, qr };
}

/** Wi-Fi の設定 (WirelessConfig) のうち、端末をつなぐ Wi-Fi (host / guest) を持つまとまり: 帯域と MLO */
export type WifiBandKey = WifiBand | "mlo";

export const BAND_LABELS: Record<WifiBandKey, string> = {
  band2_4: "2.4 GHz",
  band5_1: "5 GHz",
  band6: "6 GHz",
  mlo: "MLO",
};
export const NETWORK_LABELS: Record<WifiNetwork, string> = { host: "家族用", guest: "ゲスト" };

export function securityLabel(encryption: string | null): string {
  if (encryption === null) {
    return "不明";
  }
  const label = Object.hasOwn(SECURITY_LABELS, encryption)
    ? SECURITY_LABELS[encryption]
    : undefined;
  return label ?? encryption.toUpperCase();
}

export function ssidLabel(ssid: string | null): string {
  return ssid === null ? "名前を読み取れませんでした" : ssid || "名前が設定されていません";
}

/** 帯域をまたいで 1 つにまとめた、接続用の QR コード */
export interface SharedQrCode {
  network: WifiNetwork;
  /** この QR コードでつながる帯域と MLO */
  bands: WifiBandKey[];
  ssid: string;
  qrText: string;
}

/**
 * 家族用・ゲストのそれぞれで、名前・パスワード・名前の非表示が同じ帯域 (と MLO) の Wi-Fi を 1 つの QR コードにまとめる。
 * QR コードは端末に名前 (SSID) 単位の接続設定を保存させ、帯域はつないだ後に端末と Deco が選ぶので、帯域ごとに分けない。
 * 無効と分かっている Wi-Fi は含めない (つながらない帯域を QR コードの対象として示さない)。
 * 認証方式だけが違うとき (6 GHz だけ WPA3 専用など) は WPA にする。SAE にすると、WPA2 だけの帯域につなげなくなるため。
 * WPA で保存した接続設定から同じ名前の WPA3 の電波にもつなぐかは端末による (Android は既定で SAE を加えるが、
 * メーカーが無効にできる) ので、WPA3 専用の帯域を使えない端末はありうる。
 */
export function sharedQrCodes(wlan: WirelessConfig): SharedQrCode[] {
  const entries = Object.values(WifiNetwork).flatMap((network) =>
    [...Object.values(WifiBand), "mlo" as const].flatMap((band) => {
      const config = wlan[band]?.[network];
      if (!config) {
        return [];
      }
      const { enabled, qr } = readNetwork(config);
      return enabled === false || qr === null ? [] : [{ network, band, qr }];
    }),
  );
  const groups = new Map<
    string,
    { network: WifiNetwork; bands: WifiBandKey[]; qr: QrCredentials }
  >();
  for (const { network, band, qr } of entries) {
    const key = JSON.stringify([network, qr.ssid, qr.password, qr.hidden]);
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, { network, bands: [band], qr });
    } else {
      group.bands.push(band);
      // パスワードが同じなので、nopass (パスワードなし) と WPA・SAE は同じグループに入らない。
      if (qr.security === "WPA") {
        group.qr = { ...group.qr, security: "WPA" };
      }
    }
  }
  return [...groups.values()].map(({ network, bands, qr }) => ({
    network,
    bands,
    ssid: qr.ssid,
    qrText: wifiQrText(qr),
  }));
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
