import { type SubmitEvent, useRef, useState } from "react";

import {
  postWireless,
  postWirelessConfig,
  type WifiBand,
  type WifiNetwork,
  type WifiNetworkConfig,
} from "@/api/generated";
import { EnableSwitch } from "@/components/EnableSwitch";
import type { Write } from "@/components/useConfirmedWrite";
import { WifiNetworkView } from "@/components/WifiNetworkView";
import {
  BAND_LABELS,
  diffSettings,
  type EditableSettings,
  NETWORK_LABELS,
  readNetwork,
  securityLabel,
  ssidLabel,
} from "@/lib/wifi";

/** 帯域の 1 つの Wi-Fi の表示と、有効・無効の切り替えと名前・パスワードの変更 */
export function WifiNetworkSettings({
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
  const { hidden, ssid, encryption } = readNetwork(current);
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
      description: `${label} (名前: ${ssidLabel(ssid)}、セキュリティ: ${securityLabel(encryption)}) を${action}にします。${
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
    </WifiNetworkView>
  );
}
