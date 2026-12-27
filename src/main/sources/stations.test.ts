import { describe, expect, it } from "vitest";
import { STATION_SLOW, type StationNow } from "@shared/types";
import { pictureSize, setName, stationCover } from "./stationCover";
import { onTheInternet } from "./address";
import { countryName, noteText, stationName, Stations, toStation, withoutNotes } from "./stations";

const ID = "d1a7a38d-cbf2-4203-ba3a-1feb7f84c3ea";
const listed = (over: object = {}) => ({
  stationuuid: ID,
  name: "  Evening   Vinyl ",
  url: "https://radio.example.com/listen.m3u",
  url_resolved: "https://radio.example.com/live",
  homepage: "https://radio.example.com",
  favicon: "https://radio.example.com/logo.png",
  countrycode: "IN",
  codec: "MP3",
  bitrate: 320,
  hls: 0,
  lastcheckok: 1,
  ...over,
});

const bytes = (...parts: (string | number[])[]) => new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...new TextEncoder().encode(p)] : p)));
/** a note as stations send it: its length in sixteens, then its words and nothing up to that length */
const note = (text: string) => {
  const words = bytes(text);
  const length = Math.ceil(words.length / 16);
  return [length, ...words, ...new Array<number>(length * 16 - words.length).fill(0)];
};
const inPieces = (all: Uint8Array, size: number) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < all.length; i += size) controller.enqueue(all.slice(i, i + size));
      controller.close();
    },
  });
async function read(stream: ReadableStream<Uint8Array>): Promise<number[]> {
  const out: number[] = [];
  for await (const piece of stream as unknown as AsyncIterable<Uint8Array>) out.push(...piece);
  return out;
}

describe("a listed station", () => {
  it("becomes a track without a length, with its bitrate", () => {
    const station = toStation(listed())!;
    expect(station).toMatchObject({ kbps: 320, codec: "MP3", country: "India", url: "https://radio.example.com/live" });
    expect(station.track).toMatchObject({ id: `station:${ID}`, source: "station", title: "Evening Vinyl", durationMs: 0, artists: [{ name: "Live radio, India" }], link: "https://radio.example.com" });
    const cover = new URL(station.track.artwork!);
    expect([cover.hostname, cover.searchParams.get("n"), cover.searchParams.get("i")]).toEqual(["cover", "Evening Vinyl", "https://radio.example.com/logo.png"]);
  });

  it("is left out when the player couldn't play it", () => {
    for (const over of [{ codec: "OGG" }, { hls: 1 }, { lastcheckok: 0 }, { name: " # " }, { stationuuid: "x" }, { url: "http://192.168.1.1/live", url_resolved: "" }]) expect(toStation(listed(over))).toBeNull();
  });

  it("has its name written the way people would", () => {
    expect(stationName("90s-tamil-melodies")).toBe("90s Tamil Melodies");
    expect(stationName("# 70s 80s RdMix Network")).toBe("70s 80s RdMix Network");
    expect(stationName("evening vinyl radio")).toBe("Evening Vinyl Radio");
    expect(stationName("West Coast – G-Funk")).toBe("West Coast – G-Funk");
    expect(stationName("dinamo.fm sleep HD")).toBe("dinamo.fm sleep HD");
  });

  it("says nothing about a bitrate that can't be right", () => {
    expect(toStation(listed({ bitrate: 0 }))!.kbps).toBe(0);
    expect(toStation(listed({ bitrate: 128000 }))!.kbps).toBe(0);
  });
});

describe("onTheInternet", () => {
  it("keeps a list from outside away from this computer and the home network", () => {
    for (const good of ["https://a.example.com/x", "http://81.2.69.142:8000/;", "http://[2a01:4f8::1]/live"]) expect(onTheInternet(good)).toBe(true);
    for (const bad of ["http://localhost/x", "http://127.0.0.1/", "http://10.0.0.8/", "http://172.20.1.1/", "http://192.168.0.1/", "http://169.254.1.1/", "http://[::1]/", "http://[fe80::1]/", "http://printer.local/", "file:///c:/x", "ftp://a.example.com/", "nonsense", null]) expect(onTheInternet(bad)).toBe(false);
  });
});

describe("the notes in a station's sound", () => {
  const sound = Array.from({ length: 24 }, (_, i) => i + 1);
  // eight bytes of sound, a note, eight more, an empty note, eight more
  const stream = bytes(sound.slice(0, 8), note("StreamTitle='Asha - Boats';StreamUrl='';"), sound.slice(8, 16), [0], sound.slice(16));

  it("are taken out wherever the pieces are cut", async () => {
    for (const size of [1, 3, 7, 16, 200]) {
      const said: string[] = [];
      expect(await read(withoutNotes(inPieces(stream, size), 8, (n) => said.push(noteText(n))))).toEqual(sound);
      expect(said).toEqual(["Asha - Boats"]);
    }
  });

  it("aren't looked for in a stream without any", async () => {
    expect(await read(withoutNotes(inPieces(stream, 5), 0, () => expect.unreachable()))).toEqual([...stream]);
  });

  it("can hold quotes, and letters written the old Windows way", () => {
    expect(noteText(bytes("StreamTitle='Don't Go';StreamUrl='x';"))).toBe("Don't Go");
    expect(noteText(bytes("StreamTitle='Una M", [0xe1], "s';", [0, 0]))).toBe("Una Más");
    expect(noteText(bytes("StreamUrl='x';"))).toBe("");
  });

  it("end the stream when the station goes quiet", async () => {
    const quiet = new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(bytes([1, 2])) });
    await expect(read(withoutNotes(quiet, 0, () => undefined, 20))).rejects.toThrow(/Nothing came/);
  });
});

describe("Stations", () => {
  /** a directory with these stations and a station that broadcasts at 128 kbps, whatever the directory says */
  function radio(list: object[], live: () => Response = () => new Response(inPieces(bytes(new Array(8).fill(1), note("StreamTitle='Asha - Boats';")), 64), { headers: { "content-type": "audio/mpeg", "icy-br": "128", "icy-metaint": "8" } })) {
    const said: StationNow[] = [];
    const asked: string[] = [];
    const get = (async (input: string | URL) => {
      const url = String(input);
      asked.push(url);
      return url.includes("/json/") ? Response.json(url.includes("/stations/") ? list : {}) : live();
    }) as typeof fetch;
    return { said, asked, stations: new Stations((now) => said.push(now), get, () => Promise.resolve(["de2.api.radio-browser.info", "elsewhere.example.com"])) };
  }

  it("lists a station once, asking the directory's own computers", async () => {
    const { stations, asked } = radio([listed(), listed({ stationuuid: ID.replace("d1", "d2"), name: "Evening Vinyl!" }), listed({ stationuuid: ID.replace("d1", "d3"), name: "Morning" })]);
    expect((await stations.browse("best", null)).map((s) => s.track.title)).toEqual(["Evening Vinyl", "Morning"]);
    expect(asked[0]).toMatch(/^https:\/\/de2\.api\.radio-browser\.info\/json\/stations\/search\?.*bitrateMin=320/);
    await stations.browse("best", null);
    expect(asked).toHaveLength(1);
  });

  it("tunes in to one, and says its song and what it really broadcasts at", async () => {
    const { stations, said } = radio([listed()]);
    const { sound, mimeType } = await stations.open(ID, new AbortController().signal);
    expect(mimeType).toBe("audio/mpeg");
    const reader = sound.getReader();
    expect([...(await reader.read()).value!]).toEqual(new Array(8).fill(1));
    // the note is read with the next piece, which only comes from tuning in again
    await reader.read();
    await reader.cancel();
    expect(said.at(-1)).toMatchObject({ id: ID, song: "Asha - Boats", quality: { codec: "mp3", kbps: 128 } });
    expect(stations.quality(ID)).toMatchObject({ kbps: 128 });
  });

  it("has a station that's pointed at ready, and says nothing about it until it's listened to", async () => {
    const { stations, asked, said } = radio([listed()]);
    await stations.browse("best", null);
    const lives = () => asked.filter((url) => url.endsWith("/live")).length;
    stations.warm(ID);
    stations.warm(ID);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(lives()).toBe(1);
    expect(said).toEqual([]);
    const { sound } = await stations.open(ID, new AbortController().signal);
    expect(lives()).toBe(1);
    expect(said.at(-1)).toMatchObject({ id: ID, quality: { kbps: 128 } });
    await sound.cancel();
    // the one after it is made afresh
    await (await stations.open(ID, new AbortController().signal)).sound.cancel();
    expect(lives()).toBe(2);
  });

  it("comes back by itself when the station breaks off, until it's let go of", async () => {
    let broken = 0;
    let live = 0;
    const { stations } = radio([listed()], () => {
      live++;
      const body = new ReadableStream<Uint8Array>({
        start: (c) => (c.enqueue(new Uint8Array([live])), live < 3 && c.close()),
        cancel: () => void broken++,
      });
      return new Response(body, { headers: { "content-type": "audio/mpeg" } });
    });
    const reader = (await stations.open(ID, new AbortController().signal)).sound.getReader();
    const heard: number[] = [];
    for (let i = 0; i < 3; i++) heard.push((await reader.read()).value![0]);
    expect(heard).toEqual([1, 2, 3]);
    await reader.cancel();
    expect(broken).toBe(1);
    expect(live).toBe(3);
  });

  it("makes a cover while the station's own logo is slow, and has the logo next time", async () => {
    const png = new Uint8Array(40);
    png.set([0x89, 0x50, 0x4e, 0x47]);
    png.set([0, 0, 1, 44, 0, 0, 1, 44], 16);
    const slow = new Stations(() => undefined, (async () => (await new Promise((resolve) => setTimeout(resolve, 1700)), new Response(png))) as typeof fetch);
    const logo = "https://radio.example.com/logo.png";
    expect(await slow.cover(ID, "Evening Vinyl", logo)).toContain("Evening");
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await slow.cover(ID, "Evening Vinyl", logo)).toContain("data:image/png");
    expect(await slow.cover(ID.replace("d1", "d2"), "Morning", "http://192.168.1.1/logo.png")).toContain("Morning");
  });

  it("gives up on one that sends less than it takes to play it, and says so", async () => {
    const drip = (every: number, bytesEach: number) => () => {
      let timer: ReturnType<typeof setInterval>;
      return new Response(new ReadableStream<Uint8Array>({ start: (c) => void (timer = setInterval(() => c.enqueue(new Uint8Array(bytesEach)), every)), cancel: () => clearInterval(timer) }), { headers: { "content-type": "audio/mpeg", "icy-br": "128" } });
    };
    const listen = async (live: () => Response) => {
      const get = (async (input: string | URL) => (String(input).includes("/json/") ? Response.json(String(input).includes("/stations/") ? [listed()] : {}) : live())) as typeof fetch;
      const stations = new Stations(() => undefined, get, () => Promise.resolve([]), 60);
      const reader = (await stations.open(ID, new AbortController().signal)).sound.getReader();
      try {
        for (let i = 0; i < 40; i++) await reader.read();
        await reader.cancel();
        return stations.problemWith(ID);
      } catch {
        return stations.problemWith(ID);
      }
    };
    // 128 kbps are 16 bytes a millisecond
    expect(await listen(drip(10, 20))).toBe(STATION_SLOW);
    expect(await listen(drip(10, 400))).toBeNull();
    // nor on one that answers and then sends nothing at all
    expect(await listen(() => new Response(new ReadableStream<Uint8Array>({ start: (c) => c.close() }), { headers: { "content-type": "audio/mpeg" } }))).toBe(STATION_SLOW);
  });

  it("says why one can't be heard", async () => {
    for (const [status, why] of [[451, /this country/], [404, /on the air/]] as const) {
      const { stations } = radio([listed()], () => new Response(null, { status }));
      await expect(stations.open(ID, new AbortController().signal)).rejects.toThrow();
      expect(stations.problemWith(ID)).toMatch(why);
    }
  });
});

describe("a station's cover", () => {
  it("is its name when there's no good logo", () => {
    const svg = stationCover('Rock & "Roll" <1>', null);
    expect(svg).toContain("&#38;");
    expect(svg).not.toContain("<1>");
    expect(svg).toMatch(/^<svg [^>]*width="512"/);
  });

  it("sets long names smaller, and cuts what can't fit", () => {
    expect(setName("Jazz FM").size).toBeGreaterThan(setName("The Evening Vinyl Collection of Old Songs").size);
    for (const name of ["A", "Pneumonoultramicroscopicsilico Radio", "one two three four five six seven eight nine ten eleven twelve"]) {
      const { lines } = setName(name);
      expect(lines.length).toBeLessThanOrEqual(6);
      expect(Math.max(...lines.map((l) => l.length))).toBeLessThanOrEqual(18);
    }
  });

  it("knows a picture's size from its first bytes", () => {
    const png = new Uint8Array(40);
    png.set([0x89, 0x50, 0x4e, 0x47]);
    png.set([0, 0, 1, 44, 0, 0, 0, 200], 16);
    expect(pictureSize(png)).toEqual({ type: "png", width: 300, height: 200 });
    expect(stationCover("x", png)).toContain("data:image/png;base64,");
    png.set([0, 0, 0, 16, 0, 0, 0, 16], 16);
    expect(stationCover("x", png)).not.toContain("data:image");
    expect(pictureSize(new Uint8Array(64))).toBeNull();
  });
});

it("names countries", () => {
  expect(countryName("IN")).toBe("India");
  expect(countryName("in")).toBeUndefined();
  expect(countryName("ZZ1")).toBeUndefined();
});
