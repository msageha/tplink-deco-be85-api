import { type ClientDevice, getClients } from "@/api/generated";

export function loadClients(signal: AbortSignal): Promise<ClientDevice[]> {
  return getClients(undefined, { signal });
}

/**
 * 機器の IP アドレスから、機器の名前を引く。切れた機器が以前使っていた IP アドレスは別の機器に割り当て直されうるので、
 * 同じ IP アドレスの機器が重なるときは、つながっている機器を見る。その名前が分からなければ、その IP アドレスは含めない。
 */
export function deviceNames(clients: ClientDevice[]): Map<string, string> {
  const owners = new Map<string, ClientDevice>();
  for (const client of clients) {
    if (client.ip && (client.online === true || !owners.has(client.ip))) {
      owners.set(client.ip, client);
    }
  }
  return new Map([...owners].flatMap(([ip, { name }]) => (name ? [[ip, name] as const] : [])));
}
