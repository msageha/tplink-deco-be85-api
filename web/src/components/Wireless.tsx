import type { ReactNode } from "react";

import {
  getWireless,
  type WifiBand,
  type WifiBandConfig,
  type WifiNetwork,
  type WifiNetworkConfig,
  type WirelessConfig,
} from "@/api/generated";
import { LoadView } from "@/components/LoadView";
import { RefreshStatus } from "@/components/RefreshStatus";
import { useConfirmedWrite } from "@/components/useConfirmedWrite";
import { WifiNetworkSettings } from "@/components/WifiNetworkSettings";
import { WifiNetworkView } from "@/components/WifiNetworkView";
import { WifiQrShare } from "@/components/WifiQrShare";
import { WriteResultMessage } from "@/components/WriteResultMessage";
import { AUTO_REFRESH_INTERVAL_MS, useLoad } from "@/lib/useLoad";
import { BAND_LABELS, NETWORK_LABELS, sharedQrCodes, type WifiBandKey } from "@/lib/wifi";

// 帯域ごとの向き・不向きを、使う人が選べる言葉で添える。
const BAND_HINTS: Record<WifiBandKey, string> = {
  band2_4: "壁越しや離れた部屋でもつながりやすい",
  band5_1: "近くの部屋で速い",
  band6: "対応する新しい機器で最も速い",
  mlo: "Wi-Fi 7 対応の機器が複数の帯域を同時に使う。オン・オフと名前・パスワードの変更は Deco アプリで行います",
};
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
  renderNetwork,
}: {
  band: WifiBandKey;
  networks: WifiBandConfig;
  renderNetwork: (network: WifiNetwork, current: WifiNetworkConfig) => ReactNode;
}) {
  return (
    <section className="card space-y-3">
      <div>
        <h2 className="card-title">{BAND_LABELS[band]}</h2>
        <p className="muted text-sm">{BAND_HINTS[band]}</p>
      </div>
      {NETWORKS.map((network) => {
        const current = networks[network];
        return current ? <div key={network}>{renderNetwork(network, current)}</div> : null;
      })}
    </section>
  );
}

// 書き込みの API (band は band2_4 / band5_1 / band6 だけ) は MLO を受け付けないので、切り替えと変更を出さない。
function MloNetwork({ network, current }: { network: WifiNetwork; current: WifiNetworkConfig }) {
  return (
    <WifiNetworkView
      current={current}
      label={`${BAND_LABELS.mlo} の${NETWORK_LABELS[network]} Wi-Fi`}
      network={network}
      renderStatus={(enabled) =>
        enabled ? (
          <span className="badge badge-ok">有効</span>
        ) : (
          <span className="badge badge-off">無効</span>
        )
      }
    />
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
              ? [
                  <BandCard
                    band={band}
                    key={band}
                    networks={networks}
                    renderNetwork={(network, current) => (
                      <WifiNetworkSettings
                        band={band}
                        current={current}
                        network={network}
                        onWrite={request}
                      />
                    )}
                  />,
                ]
              : [];
          });
          if (wlan.mlo) {
            cards.push(
              <BandCard
                band="mlo"
                key="mlo"
                networks={wlan.mlo}
                renderNetwork={(network, current) => (
                  <MloNetwork current={current} network={network} />
                )}
              />,
            );
          }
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
