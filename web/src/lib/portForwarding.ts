import type { ClientDevice } from "@/api/generated";
import { isIpv4 } from "@/lib/address";
import { decodeBase64Text, encodeBase64Text } from "@/lib/base64";
import { isRecord } from "@/lib/record";

const MAX_PORT = 65_535;
// ルーターが受け付ける名前の長さ (Deco アプリと同じ上限)。
const MAX_NAME_LENGTH = 32;
const PORT_PATTERN = /^(?<first>\d{1,5})(?:-(?<last>\d{1,5}))?$/u;

function text(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  return typeof value === "number" ? String(value) : "";
}

function toRule(entry: unknown): PortForwardingRule | null {
  if (!isRecord(entry)) {
    return null;
  }
  return {
    id: text(entry["port_forwarding_id"]),
    name: decodeBase64Text(text(entry["service_name"])),
    protocol: text(entry["protocol"]),
    externalPort: text(entry["external_port"]),
    internalIp: text(entry["internal_ip"]),
    internalPort: text(entry["internal_port"]),
  };
}

/** 1 つのポート (8080) か、ポートの範囲 (8000-8010) の幅。読めなければ null */
function portSpan(value: string): { first: number; last: number } | null {
  const match = PORT_PATTERN.exec(value.trim());
  if (match?.groups === undefined) {
    return null;
  }
  const first = Number(match.groups["first"]);
  const last = match.groups["last"] === undefined ? first : Number(match.groups["last"]);
  return first >= 1 && last <= MAX_PORT && first <= last ? { first, last } : null;
}

/** ポート開放のプロトコル。ルーターへは小文字で送る */
export type Protocol = "all" | "tcp" | "udp";

/** ルーターに登録されたポート開放の 1 件 */
export interface PortForwardingRule {
  /** ルーターが付ける番号。削除するときにこれで指す */
  id: string;
  name: string;
  protocol: string;
  /** インターネット側のポート。1 つ (8080) か範囲 (8000-8010) */
  externalPort: string;
  internalIp: string;
  internalPort: string;
}

export interface PortForwardingList {
  rules: PortForwardingRule[];
  /** 登録できる件数の上限。ルーターが返さなければ null */
  maxCount: number | null;
}

/** 入力された新しいポート開放 */
export interface PortForwardingInput {
  name: string;
  protocol: Protocol;
  externalPort: string;
  internalIp: string;
  /** 空ならインターネット側と同じポート */
  internalPort: string;
}

/** `nat/vs/getlist` の応答を読む */
export function parsePortForwardingList(result: unknown): PortForwardingList {
  if (!isRecord(result)) {
    throw new Error("port forwarding list is not an object");
  }
  const list = result["port_forwarding_list"];
  const max = result["port_forwarding_list_max_count"];
  return {
    rules: Array.isArray(list)
      ? list.flatMap((entry: unknown) => {
          const rule = toRule(entry);
          return rule === null ? [] : [rule];
        })
      : [],
    maxCount: typeof max === "number" ? max : null,
  };
}

/** 入力の誤り。欄の名前 (PortForwardingInput の key) ごとに、直し方の文を返す */
export function validatePortForwarding(
  input: PortForwardingInput,
): Partial<Record<keyof PortForwardingInput, string>> {
  const errors: Partial<Record<keyof PortForwardingInput, string>> = {};
  const name = input.name.trim();
  if (name === "" || [...name].length > MAX_NAME_LENGTH) {
    errors.name = `1〜${MAX_NAME_LENGTH} 文字で入れてください`;
  }
  const external = portSpan(input.externalPort);
  if (external === null) {
    errors.externalPort = `1〜${MAX_PORT} のポートか、8000-8010 のような範囲を入れてください`;
  }
  if (!isIpv4(input.internalIp.trim())) {
    errors.internalIp = "192.168.68.10 のような IPv4 アドレスを入れてください";
  }
  if (input.internalPort.trim() !== "") {
    const internal = portSpan(input.internalPort);
    if (internal === null) {
      errors.internalPort = `1〜${MAX_PORT} のポートか、範囲を入れてください`;
    } else if (
      external !== null &&
      internal.last - internal.first !== external.last - external.first
    ) {
      errors.internalPort = "インターネット側と同じ数のポートにしてください";
    }
  }
  return errors;
}

/**
 * `nat/vs/add` に送る params。名前は base64 で送る。service_type は自分で決めたポート (custom) にする。
 * プロトコルと service_type は小文字で送る (BE85 は小文字で受け付け、一覧も小文字で返す)。
 */
export function portForwardingParams(input: PortForwardingInput): Record<string, unknown> {
  const externalPort = input.externalPort.trim();
  const internalPort = input.internalPort.trim();
  return {
    service_type: "custom",
    service_name: encodeBase64Text(input.name.trim()),
    protocol: input.protocol,
    external_port: externalPort,
    internal_ip: input.internalIp.trim(),
    internal_port: internalPort === "" ? externalPort : internalPort,
  };
}

/** 機器の IP アドレスから、機器の名前を引く */
export function deviceNames(clients: ClientDevice[]): Map<string, string> {
  return new Map(
    clients.flatMap((client) =>
      client.ip && client.name ? [[client.ip, client.name] as const] : [],
    ),
  );
}

export const PROTOCOL_LABELS: Record<Protocol, string> = {
  all: "TCP と UDP",
  tcp: "TCP",
  udp: "UDP",
};

/** ルーターが返すプロトコル (大文字・小文字のどちらもある) を、追加のフォームと同じ表記にする */
export function protocolLabel(value: string): string {
  const key = value.toLowerCase();
  return key === "all" || key === "tcp" || key === "udp" ? PROTOCOL_LABELS[key] : value;
}
