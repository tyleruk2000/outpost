/**
 * Reading a name or an address of this server as a person or a network interface writes it: a host name, an IPv4 or
 * an IPv6 address. The certificates (modules/https/names.ts) and the settings service both read names by this, which
 * is why it is in core/.
 */
import net from "node:net";

export type ServerName = { kind: "dns"; text: string } | { kind: "ip"; text: string; family: 4 | 6; bytes: Buffer };

export function parseIpv4(text: string): Buffer | null {
  const parts = text.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^(0|[1-9]\d{0,2})$/.test(part) || Number(part) > 255)) return null;
  return Buffer.from(parts.map(Number));
}

export function parseIpv6(text: string): Buffer | null {
  if (!net.isIPv6(text)) return null;
  // The last 32 bits may be written as an IPv4 address; rewrite them as two groups.
  let hex = text;
  const lastColon = text.lastIndexOf(":");
  if (text.slice(lastColon + 1).includes(".")) {
    const v4 = parseIpv4(text.slice(lastColon + 1));
    if (!v4) return null;
    hex = `${text.slice(0, lastColon + 1)}${v4.readUInt16BE(0).toString(16)}:${v4.readUInt16BE(2).toString(16)}`;
  }
  const [head = "", tail] = hex.split("::");
  const groups = (part: string) => (part === "" ? [] : part.split(":"));
  const before = groups(head);
  const after = tail === undefined ? [] : groups(tail);
  // "::" stands for however many zero groups make the address eight groups long.
  const fill = tail === undefined ? 0 : 8 - before.length - after.length;
  const all = [...before, ...Array<string>(Math.max(fill, 0)).fill("0"), ...after];
  if (all.length !== 8) return null;
  const bytes = Buffer.alloc(16);
  for (const [index, group] of all.entries()) bytes.writeUInt16BE(Number.parseInt(group, 16), index * 2);
  return bytes;
}

export function formatIpv6(bytes: Buffer): string {
  // The URL parser writes IPv6 addresses in their one canonical short form.
  const groups = Array.from({ length: 8 }, (_, index) => bytes.readUInt16BE(index * 2).toString(16));
  return new URL(`http://[${groups.join(":")}]`).hostname.slice(1, -1);
}

/** Reads one name or address as a person or a network interface writes it. Null when it is neither. */
export function parseName(input: string): ServerName | null {
  let text = input.trim().toLowerCase();
  if (text.startsWith("[") && text.endsWith("]")) text = text.slice(1, -1);
  // A zone ("%en0") says which interface a link-local address is on; it is not part of the address.
  text = text.replace(/%.*$/, "").replace(/\.$/, "");
  if (text === "" || text.length > 253) return null;
  const v4 = parseIpv4(text);
  if (v4) return { kind: "ip", text: Array.from(v4).join("."), family: 4, bytes: v4 };
  if (text.includes(":")) {
    const v6 = parseIpv6(text);
    return v6 ? { kind: "ip", text: formatIpv6(v6), family: 6, bytes: v6 } : null;
  }
  const labels = text.split(".");
  if (labels.some((label) => !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null;
  // Four numbers that are not an address, or a name ending in a number, would be read as an address by a browser.
  if (/^\d+$/.test(labels[labels.length - 1] ?? "")) return null;
  return { kind: "dns", text };
}

/** Splits the "other names" setting into its entries. */
export const splitNames = (text: string): string[] =>
  text
    .split(/[,\s]+/)
    .map((item) => item.trim())
    .filter(Boolean);
