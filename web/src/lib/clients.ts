import { type ClientDevice, getClients } from "@/api/generated";

export function loadClients(signal: AbortSignal): Promise<ClientDevice[]> {
  return getClients(undefined, { signal });
}

/** 機器の IP アドレスから、機器の名前を引く */
export function deviceNames(clients: ClientDevice[]): Map<string, string> {
  return new Map(
    clients.flatMap((client) =>
      client.ip && client.name ? [[client.ip, client.name] as const] : [],
    ),
  );
}
