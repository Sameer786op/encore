import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";
import type { PhoneShare } from "@shared/types";

// Sends a picture to a phone on the same Wi-Fi, for posting to Instagram from there (Instagram doesn't let
// apps post for personal accounts). For ten minutes at most, while the share card is open, this PC answers
// at one hard-to-guess address on the home network with a small page holding the picture. Nothing goes
// through the internet, and nothing else is served.

const LIFETIME_MS = 10 * 60_000;
const FILE = "vyse-music.png";

/** adapters that aren't the home network: WSL's and VMs' virtual switches, VPNs, Bluetooth */
const NOT_HOME = /vethernet|wsl|hyper-v|virtualbox|vmware|docker|loopback|tailscale|zerotier|wireguard|vpn|bluetooth/i;

/** this PC's address on the home network: a private IPv4 address of a real adapter, 192.168.x.x first */
export function homeAddress(interfaces: ReturnType<typeof networkInterfaces> = networkInterfaces()): string | null {
  const found: { address: string; rank: number }[] = [];
  for (const [name, list] of Object.entries(interfaces)) {
    if (!list || NOT_HOME.test(name)) continue;
    for (const info of list) {
      if (info.family !== "IPv4" || info.internal) continue;
      const rank = info.address.startsWith("192.168.") ? 0 : info.address.startsWith("10.") ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(info.address) ? 2 : -1;
      if (rank >= 0) found.push({ address: info.address, rank });
    }
  }
  found.sort((a, b) => a.rank - b.rank);
  return found[0]?.address ?? null;
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** the phone's page: the picture, and how to put it on Instagram */
export function phonePage(title: string, picture: string): string {
  const name = escapeHtml(title);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="dark"><title>${name}</title>
<style>
  body { margin: 0; background: #0d0806; color: #f6efe9; font: 16px/1.45 -apple-system, system-ui, "Segoe UI", Roboto, sans-serif; }
  main { max-width: 480px; margin: 0 auto; padding: max(20px, env(safe-area-inset-top)) 20px 32px; }
  h1 { font-size: 21px; margin: 4px 0 14px; letter-spacing: -0.01em; }
  img { display: block; width: 100%; height: auto; border-radius: 22px; box-shadow: 0 18px 50px -20px #000; -webkit-touch-callout: default; }
  ol { margin: 18px 0 0; padding-left: 22px; color: #e7dcd3; }
  li { margin: 6px 0; }
  a.save { display: block; margin-top: 18px; padding: 14px; border-radius: 999px; background: #f6efe9; color: #120a07; text-align: center; font-weight: 700; text-decoration: none; }
  p { color: #b8aaa0; font-size: 13.5px; margin-top: 16px; }
</style></head>
<body><main>
  <h1>${name}</h1>
  <img src="${picture}" alt="${name}">
  <a class="save" href="${picture}" download="${FILE}">Save picture</a>
  <ol>
    <li>Press and hold the picture, then tap <b>Save to Photos</b> (or <b>Share</b>).</li>
    <li>In Instagram, add to <b>Your story</b> and pick it from your photos.</li>
  </ol>
  <p>Sent from Vyse Music on your computer. This page closes when you close the share card there.</p>
</main></body></html>`;
}

export class PhoneShareServer {
  private server: Server | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly options: {
      /** a phone opened the page */
      opened: () => void;
      /** where to listen; the home network's address unless a test says otherwise */
      address?: () => string | null;
    },
  ) {}

  async start(png: Uint8Array, title: string): Promise<PhoneShare> {
    this.stop();
    const address = (this.options.address ?? homeAddress)();
    if (!address) throw new Error("This computer isn't on a network your phone can reach. Connect it to your Wi-Fi first.");
    const token = randomBytes(12).toString("base64url");
    const picture = `/${token}/${FILE}`;
    const page = phonePage(title, picture);
    const body = Buffer.from(png);
    const server = createServer((req, res) => {
      const path = (req.url ?? "").split("?")[0];
      const head = { "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" };
      if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405, head).end();
      } else if (path === `/${token}`) {
        res.writeHead(200, { ...head, "content-type": "text/html; charset=utf-8", "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'" });
        res.end(req.method === "GET" ? page : undefined);
        if (req.method === "GET") this.options.opened();
      } else if (path === picture) {
        res.writeHead(200, { ...head, "content-type": "image/png", "content-length": body.length, "content-disposition": `inline; filename="${FILE}"` });
        res.end(req.method === "GET" ? body : undefined);
      } else {
        res.writeHead(404, { ...head, "content-type": "text/plain; charset=utf-8" }).end("Nothing here.");
      }
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, address, () => {
        server.off("error", reject);
        resolve();
      });
    });
    this.server = server;
    this.timer = setTimeout(() => this.stop(), LIFETIME_MS);
    const { port } = server.address() as AddressInfo;
    return { url: `http://${address}:${port}/${token}`, expiresAt: Date.now() + LIFETIME_MS };
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.server) return;
    this.server.close();
    this.server.closeAllConnections();
    this.server = null;
  }
}
