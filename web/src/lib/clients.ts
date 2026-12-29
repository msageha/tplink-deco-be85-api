import { type ClientDevice, getClients } from "@/api/generated";

export function loadClients(signal: AbortSignal): Promise<ClientDevice[]> {
  return getClients(undefined, { signal });
}

/**
 * 機器の IP アドレスから、機器の名前を引く。切れた機器が以前使っていた IP アドレスは別の機器に割り当て直されうるので、
 * 同じ IP アドレスの機器が重なるときは、つながっている機器を見る。その名前が分からなければ、その IP アドレスは含めない。
 * つながっている機器が無ければ、名前の分かる機器を見る。
 */
export function deviceNames(clients: ClientDevice[]): Map<string, string> {
  const names = new Map<string, string>();
  // つながっている機器を後に見て、切れた機器から引いた名前を置き換える (名前が分からなければ消す)。
  const connectedLast = clients.toSorted(
    (a, b) => Number(a.online === true) - Number(b.online === true),
  );
  for (const { ip, name, online } of connectedLast) {
    if (ip && name) {
      names.set(ip, name);
    } else if (ip && online) {
      names.delete(ip);
    }
  }
  return names;
}
