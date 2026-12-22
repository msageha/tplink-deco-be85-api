import type { ReactNode } from "react";

import {
  getClients,
  getNetworkWan,
  postAppDhcpDhcpInfoRead,
  postAppNetworkWanDohdotRead,
} from "@/api/generated";
import { LoadView } from "@/components/LoadView";
import { RefreshStatus } from "@/components/RefreshStatus";
import { isRecord } from "@/lib/record";
import { useLoad } from "@/lib/useLoad";

// 暗号化した DNS の方式を、画面の表記にする。ほかの値はそのまま出す。
const ENCRYPTED_DNS_LABELS: Record<string, string> = { doh: "DNS over HTTPS", dot: "DNS over TLS" };

function text(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && value !== "" ? value : null;
}

function loadClients(signal: AbortSignal) {
  return getClients(undefined, { signal });
}

async function loadDnsDhcp(signal: AbortSignal) {
  const [dhcp, wan, doh] = await Promise.all([
    postAppDhcpDhcpInfoRead({}, { signal }),
    getNetworkWan({ signal }),
    postAppNetworkWanDohdotRead({}, { signal }),
  ]);
  if (!(isRecord(dhcp) && isRecord(doh))) {
    throw new Error("DHCP or DoH setting is not an object");
  }
  const wanInfo =
    isRecord(wan["wan"]) && isRecord(wan["wan"]["ip_info"]) ? wan["wan"]["ip_info"] : {};
  const dohConfig = isRecord(doh["config"]) ? doh["config"] : {};
  const servers = dohConfig["dns_server"];
  const inUse = dhcp["ip_amount_in_use"];
  return {
    dhcp: {
      start: text(dhcp, "start_ip"),
      end: text(dhcp, "end_ip"),
      gateway: text(dhcp, "gateway"),
      dns: [text(dhcp, "dns1"), text(dhcp, "dns2")].flatMap((ip) => (ip === null ? [] : [ip])),
      inUse: typeof inUse === "number" ? inUse : null,
    },
    wanDns: [text(wanInfo, "dns1"), text(wanInfo, "dns2")].flatMap((ip) =>
      ip === null ? [] : [ip],
    ),
    encryptedDns: {
      enabled: doh["enable"] === true,
      type: text(dohConfig, "dns_type"),
      servers: Array.isArray(servers) ? servers.filter((server) => typeof server === "string") : [],
    },
  };
}

function encryptedDnsLabel({
  enabled,
  type,
  servers,
}: {
  enabled: boolean;
  type: string | null;
  servers: string[];
}): string {
  if (!enabled) {
    return "使っていません";
  }
  const method = (type === null ? undefined : ENCRYPTED_DNS_LABELS[type]) ?? type ?? "使っています";
  return servers.length === 0 ? method : `${method} (${servers.join("、")})`;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="muted">{label}</dt>
      <dd className="break-all">{children}</dd>
    </>
  );
}

/** 機器に配る IP アドレスと DNS (DHCP) と、Deco 自身がインターネット側で使う DNS。変更は Deco アプリで行う */
export function DnsDhcp() {
  const { state, reload } = useLoad(loadDnsDhcp);
  // 機器の名前は、DNS の宛先が家の中の機器 (Pi-hole など) のときに添えるだけなので、別に読み、読めたときだけ使う。
  const clients = useLoad(loadClients);
  const names = new Map(
    clients.state.status === "ok"
      ? clients.state.data.flatMap((client) =>
          client.ip && client.name ? [[client.ip, client.name] as const] : [],
        )
      : [],
  );
  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="card-title">DNS と IP アドレスの割り当て (DHCP)</h2>
          <p className="muted text-sm">
            家の機器に配っている設定と、Deco が使っている DNS です。変更は Deco アプリで行います。
          </p>
        </div>
        <RefreshStatus autoRefresh={false} onRefresh={reload} states={[state]} />
      </div>
      <LoadView onRetry={reload} state={state}>
        {({ dhcp, wanDns, encryptedDns }) => {
          const withName = (ip: string) => {
            const name = names.get(ip);
            return name === undefined ? ip : `${ip} (${name})`;
          };
          return (
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <h3 className="mb-1 font-semibold">家の機器に配る設定</h3>
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                  <Row label="DNS サーバー">
                    {dhcp.dns.length === 0 ? "-" : dhcp.dns.map(withName).join("、")}
                  </Row>
                  <Row label="割り当てる範囲">
                    <span className="tabular-nums">
                      {dhcp.start ?? "-"} 〜 {dhcp.end ?? "-"}
                    </span>
                  </Row>
                  <Row label="使用中">{dhcp.inUse === null ? "-" : `${dhcp.inUse} 個`}</Row>
                  <Row label="ゲートウェイ">
                    <span className="tabular-nums">{dhcp.gateway ?? "-"}</span>
                  </Row>
                </dl>
              </div>
              <div>
                <h3 className="mb-1 font-semibold">Deco が使う DNS (インターネット側)</h3>
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                  <Row label="DNS サーバー">{wanDns.length === 0 ? "-" : wanDns.join("、")}</Row>
                  <Row label="暗号化した DNS">{encryptedDnsLabel(encryptedDns)}</Row>
                </dl>
              </div>
            </div>
          );
        }}
      </LoadView>
    </section>
  );
}
