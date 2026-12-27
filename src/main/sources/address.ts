import { isIP } from "node:net";

/** an address on the internet, not one on this computer or the home network, which a list from outside has no business naming */
export function onTheInternet(address: unknown): address is string {
  if (typeof address !== "string" || address.length > 2000) return false;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (isIP(host) === 6) return !/^(?:::1?$|::ffff:|f[cd]|fe[89ab])/.test(host);
  if (isIP(host) === 4) return !/^(?:0|10|127)\.|^192\.168\.|^169\.254\.|^172\.(?:1[6-9]|2\d|3[01])\.|^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host);
  return host.includes(".") && !/\.(?:local|localhost|internal|lan|home|test)$/.test(host);
}
