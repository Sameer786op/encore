import { afterEach, describe, expect, it } from "vitest";
import { homeAddress, phonePage, PhoneShareServer } from "./phone";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const ipv4 = (address: string, internal = false) => ({ address, family: "IPv4" as const, internal, netmask: "255.255.255.0", mac: "00:00:00:00:00:00", cidr: null });

describe("sending a picture to a phone", () => {
  let server: PhoneShareServer | null = null;
  afterEach(() => server?.stop());

  it("finds the home network's address, not WSL's or a VM's", () => {
    expect(
      homeAddress({
        "vEthernet (WSL (Hyper-V firewall))": [ipv4("172.25.160.1")],
        "Loopback Pseudo-Interface 1": [ipv4("127.0.0.1", true)],
        "VirtualBox Host-Only Network": [ipv4("192.168.56.1")],
        "Wi-Fi": [{ ...ipv4("fe80::1"), family: "IPv6" as never }, ipv4("192.168.1.23")],
      }),
    ).toBe("192.168.1.23");
    expect(homeAddress({ Ethernet: [ipv4("10.0.0.7")], Other: [ipv4("172.20.1.4")] })).toBe("10.0.0.7");
    expect(homeAddress({ "vEthernet (Default Switch)": [ipv4("172.30.0.1")], Public: [ipv4("8.8.4.4")] })).toBeNull();
  });

  it("serves the page and the picture at its secret address only, and says when a phone opens it", async () => {
    let opened = 0;
    server = new PhoneShareServer({ opened: () => opened++, address: () => "127.0.0.1" });
    const share = await server.start(PNG, "My November <3");
    expect(share.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[\w-]{16}$/);
    expect(share.expiresAt).toBeGreaterThan(Date.now());

    const page = await fetch(share.url);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain("My November &lt;3");
    expect(opened).toBe(1);
    const src = /<img src="([^"]+)"/.exec(html)![1];
    const picture = await fetch(new URL(src, share.url));
    expect(picture.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await picture.arrayBuffer())).toEqual(PNG);

    const origin = new URL(share.url).origin;
    expect((await fetch(`${origin}/`)).status).toBe(404);
    expect((await fetch(`${origin}/wrong-token/vyse-music.png`)).status).toBe(404);
    expect((await fetch(share.url, { method: "POST" })).status).toBe(405);

    server.stop();
    await expect(fetch(share.url)).rejects.toThrow();
  });

  it("offers one picture at a time", async () => {
    server = new PhoneShareServer({ opened: () => undefined, address: () => "127.0.0.1" });
    const first = await server.start(PNG, "One");
    const second = await server.start(PNG, "Two");
    await expect(fetch(first.url)).rejects.toThrow();
    expect((await fetch(second.url)).status).toBe(200);
  });

  it("says plainly when there's no network", async () => {
    server = new PhoneShareServer({ opened: () => undefined, address: () => null });
    await expect(server.start(PNG, "x")).rejects.toThrow(/network/);
  });

  it("keeps the page free of scripts and outside resources", () => {
    const html = phonePage("Title", "/t/vyse-music.png");
    expect(html).not.toMatch(/<script|https?:\/\//);
  });
});
