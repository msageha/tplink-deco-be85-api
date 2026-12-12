import type { ReactNode } from "react";

import { LoadView } from "@/components/LoadView";
import { Online } from "@/components/Online";
import { api, unwrap } from "@/lib/api";
import { formatUsage } from "@/lib/format";
import { useLoad } from "@/lib/useLoad";

async function loadDashboard(signal: AbortSignal) {
  const [health, summary] = await Promise.all([
    api.GET("/api/health", { signal }).then(unwrap),
    api.GET("/api/dashboard", { signal }).then(unwrap),
  ]);
  return { health, summary };
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="card">
      <div className="text-slate-500 text-xs">{label}</div>
      <div className="mt-1 break-words font-semibold">{value}</div>
    </div>
  );
}

export function Dashboard() {
  const { state, reload } = useLoad(loadDashboard);
  return (
    <LoadView onRetry={reload} state={state}>
      {({ health, summary }) => (
        <div className="space-y-6">
          <section aria-label="概況" className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="インターネット" value={<Online online={summary.internet_online} />} />
            <Stat label="WAN IPv4" value={summary.wan_ipv4 ?? "-"} />
            <Stat label="接続方式" value={summary.connection_type ?? "-"} />
            <Stat label="接続先" value={String(health["host"] ?? "-")} />
            <Stat label="CPU 使用率" value={formatUsage(summary.cpu_usage)} />
            <Stat label="メモリ使用率" value={formatUsage(summary.mem_usage)} />
            <Stat label="Deco" value={`${summary.deco_count} 台`} />
            <Stat label="オンラインのクライアント" value={`${summary.online_clients} 台`} />
          </section>
          <section className="card">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-semibold">Deco</h2>
              <button className="button" onClick={reload} type="button">
                更新
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>名前</th>
                    <th>役割</th>
                    <th>機種</th>
                    <th>IP</th>
                    <th>MAC</th>
                    <th>ファームウェア</th>
                    <th>状態</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.decos.map((deco) => (
                    <tr key={deco.mac ?? deco.device_ip ?? deco.nickname}>
                      <td>{deco.nickname ?? "-"}</td>
                      <td>{deco.role ?? "-"}</td>
                      <td>{deco.device_model ?? "-"}</td>
                      <td>{deco.device_ip ?? "-"}</td>
                      <td className="font-mono">{deco.mac ?? "-"}</td>
                      <td>{deco.software_ver ?? "-"}</td>
                      <td>
                        <Online online={deco.online} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </LoadView>
  );
}
