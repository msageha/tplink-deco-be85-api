import type { ReactNode } from "react";

import type { WifiNetwork, WifiNetworkConfig } from "@/api/generated";
import { WifiCredentials } from "@/components/WifiCredentials";
import { NETWORK_LABELS, readNetwork, securityLabel, ssidLabel } from "@/lib/wifi";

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

/**
 * 1 つの Wi-Fi の名前・用途・セキュリティとパスワード。
 * 有効状態は、分かるときは renderStatus で描き、分からないときは「状態不明」と出す。children には操作を置く。
 */
export function WifiNetworkView({
  network,
  current,
  label,
  renderStatus,
  children,
}: {
  network: WifiNetwork;
  current: WifiNetworkConfig;
  label: string;
  renderStatus: (enabled: boolean) => ReactNode;
  children?: ReactNode;
}) {
  const { enabled, hidden, ssid, password, encryption, open } = readNetwork(current);
  return (
    <div className="space-y-3 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold text-sm">{NETWORK_LABELS[network]} Wi-Fi</p>
          <p className="truncate font-bold text-lg">{ssidLabel(ssid)}</p>
          <p className="muted text-sm">
            {networkHint(network, current.host_isolation)} ・ セキュリティ:{" "}
            {securityLabel(encryption)}
            {hidden ? " ・ 名前を隠しています" : ""}
          </p>
        </div>
        {enabled === null ? (
          <span className="badge badge-warn">状態不明</span>
        ) : (
          renderStatus(enabled)
        )}
      </div>
      {/* 値が変わったら作り直し、表示中のパスワードを隠す */}
      <WifiCredentials key={`${ssid}\n${password}`} label={label} open={open} password={password} />
      {children}
    </div>
  );
}
