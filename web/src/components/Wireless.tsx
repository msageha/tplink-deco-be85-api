import { type SubmitEvent, useRef, useState } from "react";

import {
  getWireless,
  postWireless,
  postWirelessConfig,
  type WifiBand,
  type WifiBandConfig,
  type WifiNetwork,
  type WifiNetworkConfig,
  type WirelessConfig,
} from "@/api/generated";
import { EnableSwitch } from "@/components/EnableSwitch";
import { LoadView } from "@/components/LoadView";
import { RefreshStatus } from "@/components/RefreshStatus";
import { useConfirmedWrite, type Write } from "@/components/useConfirmedWrite";
import { WifiCredentials } from "@/components/WifiCredentials";
import { WifiQrShare } from "@/components/WifiQrShare";
import { WriteResultMessage } from "@/components/WriteResultMessage";
import { AUTO_REFRESH_INTERVAL_MS, useLoad } from "@/lib/useLoad";
import { diffSettings, type EditableSettings, readNetwork, sharedQrCodes } from "@/lib/wifi";

const BAND_LABELS: Record<WifiBand, string> = {
  band2_4: "2.4 GHz",
  band5_1: "5 GHz",
  band6: "6 GHz",
};
const NETWORK_LABELS: Record<WifiNetwork, string> = { host: "家族用", guest: "ゲスト" };

/** ネットワークの用途。ゲストは、家の機器との通信を遮断しているか (host_isolation) も添える */
function networkHint(network: WifiNetwork, hostIsolation: boolean | null | undefined): string {
  if (network === "host") {
    return "家の機器をつなぐ";
  }
  if (hostIsolation === true) {
    return "来客用。家の機器とは分けています";
  }
  return hostIsolation === false ? "来客用。家の機器にもつながります" : "来客用";
}
// 帯域ごとの向き・不向きを、使う人が選べる言葉で添える。
const BAND_HINTS: Record<WifiBand, string> = {
  band2_4: "壁越しや離れた部屋でもつながりやすい",
  band5_1: "近くの部屋で速い",
  band6: "対応する新しい機器で最も速い",
};
// ルーターが返す暗号化方式の値を、画面の表記にする。ほかの値は大文字にして出す。
const SECURITY_LABELS: Record<string, string> = {
  wpa2: "WPA2 (標準)",
  "wpa2+wpa": "WPA/WPA2 (古い機器もつながる)",
  wpa3: "WPA3 (より安全)",
  owe: "OWE (パスワードなしで暗号化)",
  none: "なし (暗号化しない)",
};

function securityLabel(encryption: string | null): string {
  if (encryption === null) {
    return "不明";
  }
  const label = Object.hasOwn(SECURITY_LABELS, encryption)
    ? SECURITY_LABELS[encryption]
    : undefined;
  return label ?? encryption.toUpperCase();
}
const BANDS: WifiBand[] = ["band2_4", "band5_1", "band6"];
const NETWORKS: WifiNetwork[] = ["host", "guest"];

function loadWireless(signal: AbortSignal) {
  return getWireless({ signal });
}

function QrShareCard({ wlan }: { wlan: WirelessConfig }) {
  const codes = sharedQrCodes(wlan);
  if (codes.length === 0) {
    return null;
  }
  return (
    <section className="card space-y-3">
      <div>
        <h2 className="card-title">スマートフォンをつなぐ</h2>
        <p className="muted text-sm">
          QR コードをスマートフォンのカメラで読むと、Wi-Fi
          につながります。帯域は機器が自動で選びます。
        </p>
      </div>
      {codes.map(({ network, bands, ssid, qrText }) => (
        <div
          className="flex flex-col gap-2 rounded-xl border border-slate-200 p-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800"
          key={`${network}\n${qrText}`}
        >
          <div className="min-w-0">
            <p className="font-semibold text-sm">{NETWORK_LABELS[network]} Wi-Fi</p>
            <p className="truncate font-bold text-lg">{ssid}</p>
            <p className="muted text-sm">{bands.map((band) => BAND_LABELS[band]).join(" ・ ")}</p>
          </div>
          <WifiQrShare label={`${NETWORK_LABELS[network]} Wi-Fi「${ssid}」`} qrText={qrText} />
        </div>
      ))}
    </section>
  );
}

function BandCard({
  band,
  networks,
  onWrite,
}: {
  band: WifiBand;
  networks: WifiBandConfig;
  onWrite: (write: Write) => void;
}) {
  return (
    <section className="card space-y-3">
      <div>
        <h2 className="card-title">{BAND_LABELS[band]}</h2>
        <p className="muted text-sm">{BAND_HINTS[band]}</p>
      </div>
      {NETWORKS.map((network) => {
        const current = networks[network];
        return current ? (
          <NetworkSettings
            band={band}
            current={current}
            key={network}
            network={network}
            onWrite={onWrite}
          />
        ) : null;
      })}
    </section>
  );
}

function NetworkSettings({
  band,
  network,
  current,
  onWrite,
}: {
  band: WifiBand;
  network: WifiNetwork;
  current: WifiNetworkConfig;
  onWrite: (write: Write) => void;
}) {
  // 編集を始めた時点の値。変更した項目はこれと比べて決める (自動更新で current が変わっても、触っていない項目を書かない)。
  const [editBase, setEditBase] = useState<EditableSettings | null>(null);
  const { enabled, hidden, ssid, password, encryption, open } = readNetwork(current);
  const ssidLabel =
    ssid === null ? "名前を読み取れませんでした" : ssid || "名前が設定されていません";
  const editButton = useRef<HTMLButtonElement>(null);
  const ssidInput = useRef<HTMLInputElement>(null);

  // フォームを開いたら名前の欄へ、閉じたら「変更」のボタンへフォーカスを移す (押したボタンが消えて行き先を失わないため)。
  function openEdit() {
    setEditBase({ ssid: ssid ?? "", hidden });
    requestAnimationFrame(() => ssidInput.current?.focus());
  }

  function closeEdit() {
    setEditBase(null);
    requestAnimationFrame(() => editButton.current?.focus());
  }
  const label = `${BAND_LABELS[band]} の${NETWORK_LABELS[network]} Wi-Fi`;
  const idPrefix = `${band}-${network}`;

  function toggle(currentlyEnabled: boolean) {
    const action = currentlyEnabled ? "無効" : "有効";
    onWrite({
      title: `${label} を${action}にする`,
      description: `${label} (名前: ${ssidLabel}、セキュリティ: ${securityLabel(encryption)}) を${action}にします。${
        currentlyEnabled
          ? "この Wi-Fi につないでいる機器は、つながらなくなります。いまこの画面を見ている機器がこの Wi-Fi につながっている場合は、この画面も使えなくなります。"
          : ""
      }`,
      confirmLabel: `${action}にする`,
      destructive: currentlyEnabled,
      send: () => postWireless({ band, network, enable: !currentlyEnabled }),
    });
  }

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    // 失敗やキャンセルの後も入力を残すが、パスワードだけは画面に残さない。
    const passwordInput = event.currentTarget.elements.namedItem("password");
    if (passwordInput instanceof HTMLInputElement) {
      passwordInput.value = "";
    }
    if (editBase === null) {
      return;
    }
    const { settings, changes, conflicts } = diffSettings({
      base: editBase,
      current: { ssid: ssid ?? "", hidden },
      input: {
        ssid: String(form.get("ssid") ?? ""),
        password: String(form.get("password") ?? ""),
        hidden: form.get("enable_hide_ssid") === "on",
      },
    });
    if (changes.length === 0) {
      closeEdit();
      return;
    }
    const conflictNote =
      conflicts.length === 0
        ? ""
        : ` 編集を始めた後に、ルーター側でも ${conflicts.join("・")} が変わっています。`;
    onWrite({
      title: `${label} の設定を変える`,
      description: `${label} の${changes.join("、")}変更します。つないでいる機器は一度切れ、新しい設定でつなぎ直す必要があります (この画面を見ている機器も含みます)。${conflictNote}`,
      confirmLabel: "変更する",
      destructive: false,
      // 自動更新や書き込み後の読み直しはフォームを残すので、送れたときに閉じる。
      send: async () => {
        const updated = await postWirelessConfig({ band, network, settings });
        closeEdit();
        return updated;
      },
    });
  }

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold text-sm">{NETWORK_LABELS[network]} Wi-Fi</p>
          <p className="truncate font-bold text-lg">{ssidLabel}</p>
          <p className="muted text-sm">
            {networkHint(network, current.host_isolation)} ・ セキュリティ:{" "}
            {securityLabel(encryption)}
            {hidden ? " ・ 名前を隠しています" : ""}
          </p>
        </div>
        {enabled === null ? (
          <span className="badge badge-warn">状態不明</span>
        ) : (
          <EnableSwitch enabled={enabled} label={label} onToggle={() => toggle(enabled)} />
        )}
      </div>
      {/* 値が変わったら作り直し、表示中のパスワードを隠す */}
      <WifiCredentials key={`${ssid}\n${password}`} label={label} open={open} password={password} />
      {editBase === null ? (
        <button
          aria-label={`${label} の名前・パスワードを変更`}
          className="button w-full sm:w-auto"
          onClick={openEdit}
          ref={editButton}
          type="button"
        >
          名前・パスワードを変更
        </button>
      ) : (
        <form
          className="space-y-3 rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-950"
          onSubmit={submit}
        >
          <div className="flex flex-col gap-1">
            <label htmlFor={`${idPrefix}-ssid`}>Wi-Fi の名前 (SSID)</label>
            <input
              className="field"
              defaultValue={editBase.ssid}
              id={`${idPrefix}-ssid`}
              name="ssid"
              ref={ssidInput}
              required={true}
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={`${idPrefix}-password`}>新しいパスワード</label>
            <input
              autoComplete="new-password"
              className="field"
              id={`${idPrefix}-password`}
              name="password"
              placeholder="変えないときは空のまま"
              type="password"
            />
          </div>
          <label className="flex min-h-11 items-center gap-2 pointer-fine:min-h-9">
            <input
              className="h-5 w-5 accent-sky-600"
              defaultChecked={editBase.hidden}
              name="enable_hide_ssid"
              type="checkbox"
            />
            名前を隠す (周りの機器の Wi-Fi の一覧に出さない)
          </label>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button className="button" onClick={closeEdit} type="button">
              やめる
            </button>
            <button className="button button-primary" type="submit">
              変更内容を確認する
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

export function Wireless() {
  const { state, reload } = useLoad(loadWireless, { refreshIntervalMs: AUTO_REFRESH_INTERVAL_MS });
  const { request, result, dialog } = useConfirmedWrite(reload);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="muted text-sm">
          設定を変えると、その Wi-Fi につないでいる機器は一時的に切れます。
        </p>
        <RefreshStatus autoRefresh={true} onRefresh={reload} states={[state]} />
      </div>
      <WriteResultMessage result={result} />
      <LoadView onRetry={reload} state={state}>
        {(wlan) => {
          const cards = BANDS.flatMap((band) => {
            const networks = wlan[band];
            return networks
              ? [<BandCard band={band} key={band} networks={networks} onWrite={request} />]
              : [];
          });
          return cards.length === 0 ? (
            <p className="muted text-sm">
              ルーターの応答に表示できる Wi-Fi の設定がありません。「上級者向け」の GET
              /api/wireless で応答を確かめてください。
            </p>
          ) : (
            <>
              <QrShareCard wlan={wlan} />
              <div className="grid gap-4 lg:grid-cols-2">{cards}</div>
            </>
          );
        }}
      </LoadView>
      {dialog}
    </div>
  );
}
