import { type SubmitEvent, useRef, useState } from "react";

import {
  postWireless,
  postWirelessConfig,
  type WifiNetwork,
  type WifiNetworkConfig,
  type WirelessSettings,
} from "@/api/generated";
import { EnableSwitch } from "@/components/EnableSwitch";
import type { Write } from "@/components/useConfirmedWrite";
import { WifiNetworkView } from "@/components/WifiNetworkView";
import { updateMlo } from "@/lib/mlo";
import {
  BAND_LABELS,
  diffSettings,
  type EditableSettings,
  NETWORK_LABELS,
  readNetwork,
  securityLabel,
  ssidLabel,
  type WifiBandKey,
} from "@/lib/wifi";

// Wi-Fi の名前 (SSID) の上限 (バイト)。
const MAX_SSID_BYTES = 32;

// MLO は帯域の Wi-Fi と別の操作 (家族用だけ) で書く。帯域の Wi-Fi は、band と network を指定する API で書く。
function sendEnable(band: WifiBandKey, network: WifiNetwork, enable: boolean): Promise<unknown> {
  return band === "mlo" ? updateMlo({ enable }) : postWireless({ band, network, enable });
}

function sendSettings(
  band: WifiBandKey,
  network: WifiNetwork,
  settings: WirelessSettings,
): Promise<unknown> {
  if (band !== "mlo") {
    return postWirelessConfig({ band, network, settings });
  }
  const { ssid, password, enable_hide_ssid: hidden } = settings;
  return updateMlo({
    ...(typeof ssid === "string" ? { ssid } : {}),
    ...(typeof password === "string" ? { password } : {}),
    ...(typeof hidden === "boolean" ? { enable_hide_ssid: hidden } : {}),
  });
}

/** 帯域の 1 つの Wi-Fi の表示と、有効・無効の切り替えと名前・パスワードの変更 */
export function WifiNetworkSettings({
  band,
  network,
  current,
  onWrite,
}: {
  band: WifiBandKey;
  network: WifiNetwork;
  current: WifiNetworkConfig;
  onWrite: (write: Write) => void;
}) {
  // 編集を始めた時点の値。変更した項目はこれと比べて決める (自動更新で current が変わっても、触っていない項目を書かない)。
  const [editBase, setEditBase] = useState<EditableSettings | null>(null);
  const { hidden, ssid, encryption, open } = readNetwork(current);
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
  const editLabel = open ? "名前を変更" : "名前・パスワードを変更";

  function toggle(currentlyEnabled: boolean) {
    const action = currentlyEnabled ? "無効" : "有効";
    onWrite({
      title: `${label} を${action}にする`,
      description: `${label} (名前: ${ssidLabel(ssid)}、セキュリティ: ${securityLabel(encryption)}) を${action}にします。${
        currentlyEnabled
          ? "この Wi-Fi につないでいる機器は、つながらなくなります。いまこの画面を見ている機器がこの Wi-Fi につながっている場合は、この画面も使えなくなります。"
          : ""
      }`,
      confirmLabel: `${action}にする`,
      destructive: currentlyEnabled,
      send: () => sendEnable(band, network, !currentlyEnabled),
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
        const updated = await sendSettings(band, network, settings);
        closeEdit();
        return updated;
      },
    });
  }

  return (
    <WifiNetworkView
      current={current}
      label={label}
      network={network}
      renderStatus={(enabled) => (
        <EnableSwitch enabled={enabled} label={label} onToggle={() => toggle(enabled)} />
      )}
    >
      {editBase === null ? (
        <button
          aria-label={`${label} の${editLabel}`}
          className="button w-full sm:w-auto"
          onClick={openEdit}
          ref={editButton}
          type="button"
        >
          {editLabel}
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
              // 名前の上限は Wi-Fi の規格の 32 バイトで、文字数ではないので maxLength では表せない。
              onChange={(event) =>
                event.currentTarget.setCustomValidity(
                  new TextEncoder().encode(event.currentTarget.value).length > MAX_SSID_BYTES
                    ? "名前が長すぎます。英数字なら 32 文字、日本語なら 10 文字程度までにしてください"
                    : "",
                )
              }
              ref={ssidInput}
              required={true}
            />
          </div>
          {/* 暗号化方式は変えないので、パスワードを使わない Wi-Fi (OWE・なし) はパスワードを書き込んでも守られない。
              守られたと誤解させないよう、欄を出さない。 */}
          {open ? null : (
            <div className="flex flex-col gap-1">
              <label htmlFor={`${idPrefix}-password`}>新しいパスワード</label>
              <input
                autoComplete="new-password"
                className="field"
                id={`${idPrefix}-password`}
                name="password"
                // WPA のパスワードは、ASCII の印字可能文字で 8〜63 文字。maxLength は、長い値を貼り付けたときに黙って切り詰める
                // (64 桁の PSK が別のパスワードになる) ので使わない。
                pattern="[ -~]{8,63}"
                placeholder="変えないときは空のまま (半角 8〜63 文字)"
                title="半角の英数字と記号で 8〜63 文字にしてください"
                type="password"
              />
            </div>
          )}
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
    </WifiNetworkView>
  );
}
