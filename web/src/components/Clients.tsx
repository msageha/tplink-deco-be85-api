import { useState } from "react";

import {
  type ClientDevice,
  getClients,
  getClientsBlocked,
  postLuciClientBlackListBlock,
  postLuciClientBlackListUnblock,
} from "@/api/generated";
import { type Column, DataList } from "@/components/DataList";
import { LoadView } from "@/components/LoadView";
import { Online } from "@/components/Online";
import { RefreshStatus } from "@/components/RefreshStatus";
import { Reservations } from "@/components/Reservations";
import { useConfirmedWrite } from "@/components/useConfirmedWrite";
import { WriteResultMessage } from "@/components/WriteResultMessage";
import { encodeBase64Text } from "@/lib/base64";
import { formatRate } from "@/lib/format";
import { AUTO_REFRESH_INTERVAL_MS, useLoad } from "@/lib/useLoad";

// ルーターが返すつなぎ方の値を、画面の表記にする。ほかの値はそのまま出す。
const CONNECTION_LABELS: Record<string, string> = {
  band2_4: "Wi-Fi (2.4 GHz)",
  band5: "Wi-Fi (5 GHz)",
  band5_1: "Wi-Fi (5 GHz)",
  band6: "Wi-Fi (6 GHz)",
  wired: "有線 (LAN ケーブル)",
  wireless: "Wi-Fi",
};

// ルーターが返す機器の種類の値を、画面の表記にする。ほかの値はそのまま出す。
const CLIENT_TYPE_LABELS: Record<string, string> = {
  pc: "パソコン",
  phone: "スマートフォン",
  tablet: "タブレット",
  tv: "テレビ",
  camera: "カメラ",
  printer: "プリンター",
  speaker: "スピーカー",
  watch: "腕時計",
  game: "ゲーム機",
  iot: "家電など",
  other: "その他",
};

// 2 つの一覧は別の API なので別に読み、片方の失敗でもう片方を隠さない。
function loadClients(signal: AbortSignal) {
  return getClients(undefined, { signal });
}

function loadBlockedClients(signal: AbortSignal) {
  return getClientsBlocked({ signal });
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

/** オンラインを先に、その中は名前の順に並べる */
function byOnlineThenName(a: ClientDevice, b: ClientDevice): number {
  const online = Number(b.online === true) - Number(a.online === true);
  return online === 0 ? (a.name ?? "").localeCompare(b.name ?? "", "ja") : online;
}

function connectionLabel(client: ClientDevice): string {
  const connection = client.connection_type ?? client.wire_type;
  return connection === null || connection === undefined
    ? "-"
    : (CONNECTION_LABELS[connection] ?? connection);
}

const TITLE: Column<ClientDevice> = {
  label: "名前",
  render: (client) => client.name ?? "名前の分からない機器",
};
const STATUS: Column<ClientDevice> = {
  label: "状態",
  render: (client) => <Online online={client.online} />,
};
const COLUMNS: Column<ClientDevice>[] = [
  { label: "つなぎ方", render: connectionLabel },
  {
    label: "種類",
    render: (client) =>
      client.client_type === null || client.client_type === undefined
        ? "-"
        : (CLIENT_TYPE_LABELS[client.client_type] ?? client.client_type),
  },
  {
    label: "IP アドレス",
    render: (client) => <span className="tabular-nums">{client.ip ?? "-"}</span>,
  },
  {
    label: "MAC アドレス",
    render: (client) => <span className="font-mono text-sm">{client.mac ?? "-"}</span>,
  },
];
// 今の速さ (ルーターが数秒ごとに測る値)。接続を禁止した機器には出さない。
const SPEED: Column<ClientDevice> = {
  label: "今の速さ",
  render: (client) => (
    <span className="whitespace-nowrap tabular-nums">
      ↓ {formatRate(client.down_speed)} ・ ↑ {formatRate(client.up_speed)}
    </span>
  ),
};

/** 今いちばん回線を使っている (下りと上りの合計が速い) 機器を先に並べる */
function bySpeed(a: ClientDevice, b: ClientDevice): number {
  const total = (client: ClientDevice) => (client.down_speed ?? 0) + (client.up_speed ?? 0);
  return total(b) - total(a);
}

function clientKey(client: ClientDevice): string {
  return client.mac ?? client.ip ?? client.name ?? "";
}

export function Clients() {
  const clients = useLoad(loadClients, { refreshIntervalMs: AUTO_REFRESH_INTERVAL_MS });
  const blocked = useLoad(loadBlockedClients, { refreshIntervalMs: AUTO_REFRESH_INTERVAL_MS });
  const [query, setQuery] = useState("");
  const write = useConfirmedWrite(() => {
    clients.reload();
    blocked.reload();
  });
  const [onlineOnly, setOnlineOnly] = useState(true);
  const [sortBySpeed, setSortBySpeed] = useState(false);
  const shownClients =
    clients.state.status === "ok"
      ? clients.state.data
          .filter((client) => (!onlineOnly || client.online) && matches(client, query))
          .toSorted(sortBySpeed ? bySpeed : byOnlineThenName)
      : [];

  function block(client: ClientDevice, mac: string) {
    const name = client.name ?? mac;
    write.request({
      title: `「${name}」の接続を禁止`,
      description: `「${name}」は、Wi-Fi にも有線にもつながらなくなります。下の「接続を禁止した機器」から解除できます。`,
      confirmLabel: "禁止する",
      destructive: true,
      // ルーターは名前を base64 で持つ。
      send: () =>
        postLuciClientBlackListBlock({
          params: {
            client_list: [
              {
                mac,
                name: encodeBase64Text(client.name ?? ""),
                client_type: client.client_type ?? "other",
              },
            ],
          },
        }),
    });
  }

  function unblock(client: ClientDevice, mac: string) {
    const name = client.name ?? mac;
    write.request({
      title: `「${name}」の接続の禁止を解除`,
      description: `「${name}」が、また Deco につながれるようになります。`,
      confirmLabel: "解除する",
      destructive: false,
      send: () => postLuciClientBlackListUnblock({ params: { client_list: [mac] } }),
    });
  }

  const blockColumn: Column<ClientDevice> = {
    label: "操作",
    render: (client) => {
      const { mac } = client;
      return mac ? (
        <button
          aria-label={`「${client.name ?? mac}」の接続を禁止`}
          className="button"
          onClick={() => block(client, mac)}
          type="button"
        >
          接続を禁止
        </button>
      ) : null;
    },
  };
  const unblockColumn: Column<ClientDevice> = {
    label: "操作",
    render: (client) => {
      const { mac } = client;
      return mac ? (
        <button
          aria-label={`「${client.name ?? mac}」の接続の禁止を解除`}
          className="button"
          onClick={() => unblock(client, mac)}
          type="button"
        >
          解除
        </button>
      ) : null;
    },
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <input
          aria-label="機器の名前・IP アドレスで探す"
          className="field min-w-0 basis-full sm:max-w-xs sm:basis-auto sm:flex-1"
          onChange={(event) => setQuery(event.target.value)}
          placeholder="機器の名前・IP アドレスで探す"
          type="search"
          value={query}
        />
        <label className="flex min-h-11 items-center gap-2 text-sm pointer-fine:min-h-9">
          <input
            checked={onlineOnly}
            className="h-5 w-5 accent-sky-600"
            onChange={(event) => setOnlineOnly(event.target.checked)}
            type="checkbox"
          />
          いまつながっている機器だけ
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm pointer-fine:min-h-9">
          <input
            checked={sortBySpeed}
            className="h-5 w-5 accent-sky-600"
            onChange={(event) => setSortBySpeed(event.target.checked)}
            type="checkbox"
          />
          今の速さが速い順に並べる
        </label>
        <div className="ml-auto">
          <RefreshStatus
            autoRefresh={true}
            onRefresh={() => {
              clients.reload();
              blocked.reload();
            }}
            states={[clients.state, blocked.state]}
          />
        </div>
      </div>
      <section className="card">
        {/* 見出しは読み込み中・失敗のときも出し、件数だけを読めたときに足す */}
        <h2 className="card-title mb-3">
          Deco に記録された機器{" "}
          {clients.state.status === "ok" ? (
            <span className="muted font-normal text-sm">
              表示中 {shownClients.length} 台 / 全 {clients.state.data.length} 台
            </span>
          ) : null}
        </h2>
        <LoadView onRetry={clients.reload} state={clients.state}>
          {(list) => (
            <DataList
              badge={STATUS}
              columns={[...COLUMNS, SPEED, blockColumn]}
              empty={
                list.length === 0
                  ? "Deco に記録された機器はありません。"
                  : "条件に合う機器はありません。検索の言葉や「いまつながっている機器だけ」を見直してください。"
              }
              getKey={clientKey}
              items={shownClients}
              title={TITLE}
            />
          )}
        </LoadView>
      </section>
      <section className="card">
        <h2 className="card-title">接続を禁止した機器</h2>
        <p className="muted mb-3 text-sm">
          つながらないようにした機器です (Deco
          アプリの「ブロック」と同じ)。「解除」で、またつながれるようになります。
        </p>
        <LoadView onRetry={blocked.reload} state={blocked.state}>
          {(list) => (
            <DataList
              columns={[...COLUMNS, unblockColumn]}
              empty={
                list.length === 0
                  ? "接続を禁止した機器はありません。"
                  : "条件に合う機器はありません。"
              }
              getKey={clientKey}
              items={list.filter((client) => matches(client, query))}
              title={TITLE}
            />
          )}
        </LoadView>
      </section>
      <Reservations clients={clients.state.status === "ok" ? clients.state.data : []} />
      <WriteResultMessage result={write.result} successMessage="設定しました" />
      {write.dialog}
    </div>
  );
}
