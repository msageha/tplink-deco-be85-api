import { useState } from "react";

import {
  getClients,
  postAppDdnsDdnsGet,
  postAppNatVsAdd,
  postAppNatVsGetlist,
  postAppNatVsRemove,
  postAppNetworkUpnpRead,
  postAppNetworkUpnpWrite,
} from "@/api/generated";
import { type Column, DataList } from "@/components/DataList";
import { EnableSwitch } from "@/components/EnableSwitch";
import { LoadView } from "@/components/LoadView";
import { PortForwardingForm } from "@/components/PortForwardingForm";
import { RefreshStatus } from "@/components/RefreshStatus";
import { useConfirmedWrite } from "@/components/useConfirmedWrite";
import { WriteResultMessage } from "@/components/WriteResultMessage";
import {
  deviceNames,
  type PortForwardingInput,
  type PortForwardingRule,
  PROTOCOL_LABELS,
  parsePortForwardingList,
  portForwardingParams,
  protocolLabel,
} from "@/lib/portForwarding";
import { isRecord } from "@/lib/record";
import { useLoad } from "@/lib/useLoad";

async function loadRules(signal: AbortSignal) {
  return parsePortForwardingList(await postAppNatVsGetlist({}, { signal }));
}

function loadClients(signal: AbortSignal) {
  return getClients(undefined, { signal });
}

async function loadUpnp(signal: AbortSignal) {
  const result = await postAppNetworkUpnpRead({}, { signal });
  if (!(isRecord(result) && typeof result["enable"] === "boolean")) {
    throw new Error("UPnP setting has no enable");
  }
  return result["enable"];
}

async function loadDdns(signal: AbortSignal) {
  const result = await postAppDdnsDdnsGet({}, { signal });
  if (!isRecord(result)) {
    throw new Error("DDNS setting is not an object");
  }
  const info = isRecord(result["ddns_info"]) ? result["ddns_info"] : {};
  const domain = info["domain_name"];
  return {
    enabled: result["ddns_enable"] === true,
    domain: typeof domain === "string" ? domain : null,
    connected: info["connection_status"] === "success",
  };
}

function PortForwardingRules() {
  const rules = useLoad(loadRules);
  const clients = useLoad(loadClients);
  const { request, result, dialog } = useConfirmedWrite(rules.reload);
  // 追加できたら、入力欄を空に作り直す。失敗したときは直して送り直せるよう、入力を残す。
  const [formKey, setFormKey] = useState(0);
  const names =
    clients.state.status === "ok" ? deviceNames(clients.state.data) : new Map<string, string>();

  function device(ip: string): string {
    const name = names.get(ip);
    return name === undefined ? ip : `${name} (${ip})`;
  }

  function add(input: PortForwardingInput, deviceName: string | undefined) {
    const internalPort = input.internalPort.trim() || input.externalPort.trim();
    request({
      title: `ポート開放「${input.name.trim()}」を追加`,
      description: (
        <div className="space-y-2">
          <p>
            インターネットから {PROTOCOL_LABELS[input.protocol]} のポート{" "}
            {input.externalPort.trim()} への接続を、
            {deviceName === undefined ? "" : `「${deviceName}」 `}
            {input.internalIp.trim()} のポート {internalPort} に通します。
          </p>
          <p>インターネットのだれでも、この機器に接続を試みられるようになります。</p>
        </div>
      ),
      confirmLabel: "追加する",
      destructive: false,
      send: async () => {
        const response = await postAppNatVsAdd({ params: portForwardingParams(input) });
        setFormKey((key) => key + 1);
        return response;
      },
    });
  }

  function remove(rule: PortForwardingRule) {
    request({
      title: `ポート開放「${rule.name}」を削除`,
      description: `インターネットからポート ${rule.externalPort} への接続を、${device(rule.internalIp)} に通さなくなります。`,
      confirmLabel: "削除する",
      destructive: true,
      send: () => postAppNatVsRemove({ params: { port_forwarding_id: rule.id } }),
    });
  }

  const columns: Column<PortForwardingRule>[] = [
    {
      label: "インターネット側",
      render: (rule) => <span className="tabular-nums">{rule.externalPort}</span>,
    },
    { label: "通す先", render: (rule) => device(rule.internalIp) },
    {
      label: "機器側",
      render: (rule) => <span className="tabular-nums">{rule.internalPort}</span>,
    },
    { label: "プロトコル", render: (rule) => protocolLabel(rule.protocol) },
    {
      label: "操作",
      render: (rule) => (
        <button
          aria-label={`「${rule.name}」を削除`}
          className="button"
          disabled={rule.id === ""}
          onClick={() => remove(rule)}
          type="button"
        >
          削除
        </button>
      ),
    },
  ];

  return (
    <section className="card space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="card-title">ポート開放</h2>
          <p className="muted text-sm">
            インターネットから指定したポートへの接続を、家の中の機器に通します。ゲームやカメラ、自宅のサーバーを外から使うときに設定します。
          </p>
        </div>
        <RefreshStatus
          autoRefresh={false}
          onRefresh={() => {
            rules.reload();
            clients.reload();
          }}
          states={[rules.state, clients.state]}
        />
      </div>
      <LoadView onRetry={rules.reload} state={rules.state}>
        {({ rules: list, maxCount }) => (
          <div className="space-y-2">
            <DataList
              columns={columns}
              empty="ポート開放は設定されていません。"
              getKey={(rule) => rule.id || `${rule.externalPort}/${rule.protocol}`}
              items={list}
              title={{ label: "名前", render: (rule) => rule.name || "名前の無い設定" }}
            />
            {maxCount === null ? null : (
              <p className="muted text-sm">
                {list.length} / {maxCount} 件
              </p>
            )}
          </div>
        )}
      </LoadView>
      <div className="space-y-3 border-slate-200 border-t pt-4 dark:border-slate-800">
        <h3 className="font-semibold">追加する</h3>
        <PortForwardingForm
          clients={clients.state.status === "ok" ? clients.state.data : []}
          key={formKey}
          onSubmit={add}
        />
      </div>
      <WriteResultMessage result={result} successMessage="設定しました" />
      {dialog}
    </section>
  );
}

function Upnp() {
  const { state, reload } = useLoad(loadUpnp);
  const { request, result, dialog } = useConfirmedWrite(reload);

  function toggle(enabled: boolean) {
    request({
      title: enabled ? "UPnP を止める" : "UPnP を使う",
      description: enabled
        ? "機器がポートを自動で開けられなくなります。オンラインゲームやビデオ通話がつながりにくくなることがあります。"
        : "家の中の機器が、必要なポートを自動で開けられるようになります。",
      confirmLabel: enabled ? "止める" : "使う",
      destructive: false,
      send: () => postAppNetworkUpnpWrite({ params: { enable: !enabled } }),
    });
  }

  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="card-title">UPnP (ポートの自動開放)</h2>
          <p className="muted text-sm">
            ゲーム機などが、必要なポートを自分で開けられるようにします。上の「ポート開放」を設定しなくても使えることが多くなります。
          </p>
        </div>
        <LoadView onRetry={reload} state={state}>
          {(enabled) => (
            <EnableSwitch enabled={enabled} label="UPnP" onToggle={() => toggle(enabled)} />
          )}
        </LoadView>
      </div>
      <RefreshStatus autoRefresh={false} onRefresh={reload} states={[state]} />
      <WriteResultMessage result={result} successMessage="設定しました" />
      {dialog}
    </section>
  );
}

function Ddns() {
  const { state, reload } = useLoad(loadDdns);
  return (
    <section className="card space-y-3">
      <div>
        <h2 className="card-title">ダイナミック DNS</h2>
        <p className="muted text-sm">
          回線の IP アドレスが変わっても、同じ名前で家に接続できるようにする TP-Link
          のサービスです。設定は Deco アプリで行います。
        </p>
      </div>
      <LoadView onRetry={reload} state={state}>
        {({ enabled, domain, connected }) =>
          enabled ? (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="muted">名前</dt>
              <dd className="break-all font-mono">{domain ?? "-"}</dd>
              <dt className="muted">状態</dt>
              <dd>
                {connected ? (
                  <span className="badge badge-ok">使えます</span>
                ) : (
                  <span className="badge badge-warn">接続できていません</span>
                )}
              </dd>
            </dl>
          ) : (
            <p className="text-sm">使っていません。</p>
          )
        }
      </LoadView>
    </section>
  );
}

export function PortForwarding() {
  return (
    <div className="space-y-4">
      <PortForwardingRules />
      <Upnp />
      <Ddns />
    </div>
  );
}
