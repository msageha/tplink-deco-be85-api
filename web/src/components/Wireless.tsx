import { type SubmitEvent, useState } from "react";

import { LoadView } from "@/components/LoadView";
import { useConfirmedWrite, type Write } from "@/components/useConfirmedWrite";
import { WriteResultMessage } from "@/components/WriteResultMessage";
import { api, unwrap } from "@/lib/api";
import { decodeBase64Text } from "@/lib/format";
import { isRecord } from "@/lib/record";
import type { components } from "@/lib/schema";
import { useLoad } from "@/lib/useLoad";

type WifiBand = components["schemas"]["WifiBand"];
type WifiNetwork = components["schemas"]["WifiNetwork"];
type WirelessSettings = components["schemas"]["WirelessSettings"];

const BAND_LABELS: Record<WifiBand, string> = {
  band2_4: "2.4 GHz",
  band5_1: "5 GHz",
  band6: "6 GHz",
};
const NETWORK_LABELS: Record<WifiNetwork, string> = { host: "通常", guest: "ゲスト" };
const NETWORKS: WifiNetwork[] = ["host", "guest"];

function isWifiBand(value: string): value is WifiBand {
  return Object.hasOwn(BAND_LABELS, value);
}

async function loadWireless(signal: AbortSignal) {
  return unwrap(await api.GET("/api/wireless", { signal }));
}

function BandCard({
  band,
  networks,
  onWrite,
}: {
  band: WifiBand;
  networks: Record<string, unknown>;
  onWrite: (write: Write<unknown>) => void;
}) {
  return (
    <section className="card space-y-4">
      <h2 className="font-semibold">{BAND_LABELS[band]}</h2>
      {NETWORKS.map((network) => {
        const current = networks[network];
        return isRecord(current) ? (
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
  current: Record<string, unknown>;
  onWrite: (write: Write<unknown>) => void;
}) {
  const [editing, setEditing] = useState(false);
  // 応答に有効状態が無いときは不明として、切り替えを出さない (反転する元の値が分からない)。
  const enabled = typeof current["enable"] === "boolean" ? current["enable"] : null;
  const hidden = current["enable_hide_ssid"] === true;
  const ssid = typeof current["ssid"] === "string" ? decodeBase64Text(current["ssid"]) : "";
  const encryption =
    typeof current["encryption_mode"] === "string" ? current["encryption_mode"] : "不明";
  const label = `${BAND_LABELS[band]} の${NETWORK_LABELS[network]} Wi-Fi`;
  const idPrefix = `${band}-${network}`;

  function toggle(currentlyEnabled: boolean) {
    const action = currentlyEnabled ? "無効" : "有効";
    onWrite({
      title: `${label} を${action}にする`,
      description: `${label} (SSID: ${ssid || "なし"}、暗号化: ${encryption}) を${action}にします。`,
      confirmLabel: `${action}にする`,
      send: () =>
        api
          .POST("/api/wireless", { body: { band, network, enable: !currentlyEnabled } })
          .then(unwrap),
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
    const newSsid = String(form.get("ssid") ?? "");
    const password = String(form.get("password") ?? "");
    const newHidden = form.get("enable_hide_ssid") === "on";
    const settings: WirelessSettings = {};
    const changes: string[] = [];
    if (newSsid !== ssid) {
      settings.ssid = newSsid;
      changes.push(`SSID を「${newSsid}」に`);
    }
    if (password !== "") {
      settings.password = password;
      changes.push("パスワードを新しい値に");
    }
    if (newHidden !== hidden) {
      settings.enable_hide_ssid = newHidden;
      changes.push(newHidden ? "SSID を隠すように" : "SSID を公開するように");
    }
    if (changes.length === 0) {
      setEditing(false);
      return;
    }
    onWrite({
      title: `${label} の設定を変える`,
      description: `${label} の ${changes.join("、")}変更します。`,
      confirmLabel: "変更する",
      send: () =>
        api.POST("/api/wireless/config", { body: { band, network, settings } }).then(unwrap),
    });
  }

  return (
    <div className="space-y-2 border-slate-100 border-t pt-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="w-14 text-slate-500 text-sm">{NETWORK_LABELS[network]}</span>
        <span className="font-medium">{ssid || "-"}</span>
        <span className={enabled ? "text-emerald-700 text-sm" : "text-slate-500 text-sm"}>
          {enabled === null ? "状態不明" : enabled ? "有効" : "無効"}
        </span>
        <span className="text-slate-500 text-xs">暗号化: {encryption}</span>
        <div className="ml-auto flex gap-2">
          {enabled === null ? null : (
            <button className="button" onClick={() => toggle(enabled)} type="button">
              {enabled ? "無効にする" : "有効にする"}
            </button>
          )}
          <button
            aria-expanded={editing}
            className="button"
            onClick={() => setEditing(!editing)}
            type="button"
          >
            編集
          </button>
        </div>
      </div>
      {editing ? (
        <form className="grid items-center gap-2 text-sm sm:grid-cols-[8rem_1fr]" onSubmit={submit}>
          <label htmlFor={`${idPrefix}-ssid`}>SSID</label>
          <input
            className="field"
            defaultValue={ssid}
            id={`${idPrefix}-ssid`}
            name="ssid"
            required
          />
          <label htmlFor={`${idPrefix}-password`}>パスワード</label>
          <input
            autoComplete="new-password"
            className="field"
            id={`${idPrefix}-password`}
            name="password"
            placeholder="変えないときは空のまま"
            type="password"
          />
          <span />
          <label className="flex items-center gap-2">
            <input defaultChecked={hidden} name="enable_hide_ssid" type="checkbox" />
            SSID を隠す
          </label>
          <span />
          <div className="flex gap-2">
            <button className="button button-primary" type="submit">
              確認へ
            </button>
            <button className="button" onClick={() => setEditing(false)} type="button">
              やめる
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}

export function Wireless() {
  const { state, reload } = useLoad(loadWireless);
  const { request, result, dialog } = useConfirmedWrite<unknown>(reload);

  return (
    <div className="space-y-6">
      <p className="text-slate-600 text-sm">
        設定を変えると、その Wi-Fi に接続中の端末は一時的に切断されます。
      </p>
      <WriteResultMessage result={result} />
      <LoadView onRetry={reload} state={state}>
        {(wlan) => {
          const cards = Object.entries(wlan).flatMap(([band, networks]) =>
            isWifiBand(band) && isRecord(networks)
              ? [<BandCard band={band} key={band} networks={networks} onWrite={request} />]
              : [],
          );
          return cards.length === 0 ? (
            <p className="text-slate-500 text-sm">
              ルーターの応答に表示できる Wi-Fi の設定がありません。「API 操作」の GET /api/wireless
              で応答を確かめてください。
            </p>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">{cards}</div>
          );
        }}
      </LoadView>
      {dialog}
    </div>
  );
}
