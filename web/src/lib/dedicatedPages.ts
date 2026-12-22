// 専用の画面で変える機能 (機能の id → 画面の名前と、web UI の base からの path)。専用の画面は、ルーターが求める
// 項目のまとまりと型 (MLO は全項目、ゲストの帯域の上限は 3 つそろえて数値で、など) を整えて送る。ここで一部の項目だけを
// 送ると、拒まれるか、MLO が無効になるような思わぬ変化が起きるので、上級者向けのページでは今の値の表示だけにする。
const DEDICATED_PAGES: Readonly<Record<string, DedicatedPage>> = {
  "/api/app/wireless/wlan": { label: "Wi-Fi", path: "wireless/" },
  "/api/app/wireless/mlo_network": { label: "Wi-Fi", path: "wireless/" },
  "/api/luci/wireless/wlan": { label: "Wi-Fi", path: "wireless/" },
  "/api/app/network/upnp": { label: "ネットワーク", path: "network/" },
  "/api/app/smart_network/app_qos": { label: "ネットワーク", path: "network/" },
  "/api/app/device/led": { label: "メンテナンス", path: "system/" },
  "/api/app/cloud/auto_upgrade": { label: "メンテナンス", path: "system/" },
  "/api/luci/device/speedtest": { label: "ホーム", path: "" },
  "/api/app/device/speedtest": { label: "ホーム", path: "" },
};

/** 機能を変える専用の画面。path は web UI の base (/static/) からの相対 */
export interface DedicatedPage {
  label: string;
  path: string;
}

/** 機能 (上級者向けのページの機能の id) を変える専用の画面。無ければ null */
export function dedicatedPageFor(groupId: string): DedicatedPage | null {
  return DEDICATED_PAGES[groupId] ?? null;
}
