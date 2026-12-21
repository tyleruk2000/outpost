/** Linux `/proc/net/route`: the default route (destination 00000000), its gateway in little-endian hexadecimal. */
export function parseProcRoute(output: string): string[] {
  const gateways: string[] = [];
  for (const line of output.split("\n").slice(1)) {
    const [, destination, gateway] = line.trim().split(/\s+/);
    if (destination !== "00000000" || !gateway || !/^[0-9A-Fa-f]{8}$/.test(gateway) || gateway === "00000000") continue;
    const value = Number.parseInt(gateway, 16);
    gateways.push([0, 8, 16, 24].map((shift) => (value >>> shift) & 255).join("."));
  }
  return [...new Set(gateways)];
}
