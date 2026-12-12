import { useState } from "react";

import { LoadView } from "@/components/LoadView";
import { Online } from "@/components/Online";
import { api, unwrap } from "@/lib/api";
import type { components } from "@/lib/schema";
import { useLoad } from "@/lib/useLoad";

type ClientDevice = components["schemas"]["ClientDevice"];

// 2 つの一覧は別の API なので別に読み、片方の失敗でもう片方を隠さない。
async function loadClients(signal: AbortSignal) {
  return unwrap(await api.GET("/api/clients", { signal }));
}

async function loadBlockedClients(signal: AbortSignal) {
  return unwrap(await api.GET("/api/clients/blocked", { signal }));
}

function matches(client: ClientDevice, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle === "") {
    return true;
  }
  return [client.name, client.ip, client.mac].some(
    (value) => value?.toLowerCase().includes(needle) ?? false,
  );
}

function ClientTable({ clients, empty }: { clients: ClientDevice[]; empty: string }) {
  if (clients.length === 0) {
    return <p className="text-slate-500 text-sm">{empty}</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="data-table">
        <thead>
          <tr>
            <th>名前</th>
            <th>IP</th>
            <th>MAC</th>
            <th>接続</th>
            <th>種別</th>
            <th>状態</th>
          </tr>
        </thead>
        <tbody>
          {clients.map((client) => (
            <tr key={client.mac ?? client.ip ?? client.name}>
              <td>{client.name ?? "-"}</td>
              <td>{client.ip ?? "-"}</td>
              <td className="font-mono">{client.mac ?? "-"}</td>
              <td>{client.connection_type ?? client.wire_type ?? "-"}</td>
              <td>{client.client_type ?? "-"}</td>
              <td>
                <Online online={client.online} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Clients() {
  const clients = useLoad(loadClients);
  const blocked = useLoad(loadBlockedClients);
  const [query, setQuery] = useState("");
  const [onlineOnly, setOnlineOnly] = useState(true);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-sm">
          検索
          <input
            className="field"
            onChange={(event) => setQuery(event.target.value)}
            placeholder="名前・IP・MAC"
            type="search"
            value={query}
          />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            checked={onlineOnly}
            onChange={(event) => setOnlineOnly(event.target.checked)}
            type="checkbox"
          />
          オンラインだけ
        </label>
        <button
          className="button"
          onClick={() => {
            clients.reload();
            blocked.reload();
          }}
          type="button"
        >
          更新
        </button>
      </div>
      <section className="card">
        <h2 className="mb-3 font-semibold">接続しているクライアント</h2>
        <LoadView onRetry={clients.reload} state={clients.state}>
          {(list) => (
            <ClientTable
              clients={list.filter(
                (client) => (!onlineOnly || client.online) && matches(client, query),
              )}
              empty={
                list.length === 0
                  ? "ルーターに記録されたクライアントはありません。"
                  : "条件に合うクライアントはありません。"
              }
            />
          )}
        </LoadView>
      </section>
      <section className="card">
        <h2 className="mb-3 font-semibold">ブロック中のクライアント</h2>
        <LoadView onRetry={blocked.reload} state={blocked.state}>
          {(list) => (
            <ClientTable
              clients={list.filter((client) => matches(client, query))}
              empty={
                list.length === 0
                  ? "ブロック中のクライアントはありません。"
                  : "条件に合うブロック中のクライアントはありません。"
              }
            />
          )}
        </LoadView>
      </section>
    </div>
  );
}
