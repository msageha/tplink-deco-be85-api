const IPV4_PATTERN = /^(?:\d{1,3}\.){3}\d{1,3}$/u;
const MAX_OCTET = 255;
const MAC_PATTERN = /^[0-9A-F]{2}(?:[-:][0-9A-F]{2}){5}$/u;

/** 192.168.68.10 のような IPv4 アドレスか */
export function isIpv4(value: string): boolean {
  return IPV4_PATTERN.test(value) && value.split(".").every((octet) => Number(octet) <= MAX_OCTET);
}

/** MAC アドレスを、ルーターの表記 (AA-BB-CC-DD-EE-FF) にする。MAC アドレスとして読めなければ null */
export function normalizeMac(value: string): string | null {
  const upper = value.trim().toUpperCase();
  return MAC_PATTERN.test(upper) ? upper.replaceAll(":", "-") : null;
}
