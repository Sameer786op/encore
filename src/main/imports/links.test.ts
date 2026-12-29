import { describe, expect, it } from "vitest";
import { appleFromPage, copiedSongs, expandShortLink, findLink, parseLink, readCopiedSongs, spotifyFromEmbed } from "./links";

describe("parseLink", () => {
  it("understands Spotify links and URIs", () => {
    expect(parseLink("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc")).toEqual({ service: "spotify", kind: "playlist", id: "37i9dQZF1DXcBWIGoYBM5M" });
    expect(parseLink("open.spotify.com/intl-de/album/4yP0hdKOZPNshxUOjY0cZj")).toEqual({ service: "spotify", kind: "album", id: "4yP0hdKOZPNshxUOjY0cZj" });
    expect(parseLink("spotify:track:0DiWol3AO6WpXZgp0goxAV")).toEqual({ service: "spotify", kind: "track", id: "0DiWol3AO6WpXZgp0goxAV" });
    expect(parseLink("https://open.spotify.com/artist/4tZwfgrHOc3mvqYlEYSvVi")).toBeNull();
  });

  it("understands Apple Music links", () => {
    expect(parseLink("https://music.apple.com/us/playlist/todays-hits/pl.f4d106fed2bd41149aaacabb233eb5eb")).toMatchObject({ service: "apple", kind: "playlist" });
    expect(parseLink("https://music.apple.com/in/album/after-hours/1499378108?i=1499378617")).toMatchObject({ service: "apple", kind: "album", songId: "1499378617" });
  });

  it("understands YouTube and YouTube Music links", () => {
    expect(parseLink("https://music.youtube.com/playlist?list=PL4fGSI1pDJn6puJdseH2Rt9sMvt9E2M4i")).toEqual({ service: "youtube", kind: "playlist", id: "PL4fGSI1pDJn6puJdseH2Rt9sMvt9E2M4i" });
    expect(parseLink("https://www.youtube.com/watch?v=J7p4bzqLvCw&list=PLabc")).toEqual({ service: "youtube", kind: "playlist", id: "PLabc" });
    expect(parseLink("https://www.youtube.com/watch?v=J7p4bzqLvCw&list=RDJ7p4bzqLvCw")).toEqual({ service: "youtube", kind: "video", id: "J7p4bzqLvCw" });
    expect(parseLink("https://music.youtube.com/browse/MPREb_4U7yfKKFZLv")).toEqual({ service: "youtube", kind: "album", id: "MPREb_4U7yfKKFZLv" });
    expect(parseLink("https://youtu.be/J7p4bzqLvCw")).toEqual({ service: "youtube", kind: "video", id: "J7p4bzqLvCw" });
  });

  it("finds the link in a whole shared message", () => {
    expect(findLink("Check out this playlist on Spotify! https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=1")).toBe("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=1");
    expect(findLink("listen (https://youtu.be/J7p4bzqLvCw).")).toBe("https://youtu.be/J7p4bzqLvCw");
    expect(parseLink("my mix spotify:album:4yP0hdKOZPNshxUOjY0cZj")).toEqual({ service: "spotify", kind: "album", id: "4yP0hdKOZPNshxUOjY0cZj" });
  });

  it("tells mixes and liked songs apart from playlists", () => {
    expect(parseLink("https://music.youtube.com/playlist?list=RDTMAK5uy_kset8DisdE7LSD4TNjEVvrKRTmG7a56sY")).toEqual({ service: "youtube", kind: "mix", id: "RDTMAK5uy_kset8DisdE7LSD4TNjEVvrKRTmG7a56sY" });
    expect(parseLink("https://music.youtube.com/playlist?list=LM")).toEqual({ service: "youtube", kind: "liked", id: "LM" });
    expect(parseLink("https://music.youtube.com/playlist?list=OLAK5uy_l4UqNJCpAF3kNaV37LHdRc_A07MmVdiSU&si=x")).toMatchObject({ kind: "playlist" });
    // a song played from a mix is still the song
    expect(parseLink("https://music.youtube.com/watch?v=J7p4bzqLvCw&list=RDAMVMJ7p4bzqLvCw")).toEqual({ service: "youtube", kind: "video", id: "J7p4bzqLvCw" });
  });

  it("leaves links that aren't Spotify short links alone", async () => {
    expect(await expandShortLink("https://open.spotify.com/album/4yP0hdKOZPNshxUOjY0cZj")).toBe("https://open.spotify.com/album/4yP0hdKOZPNshxUOjY0cZj");
    expect(await expandShortLink("hello")).toBe("hello");
  });

  it("rejects everything else", () => {
    expect(parseLink("hello")).toBeNull();
    expect(parseLink("https://soundcloud.com/someone/sets/mix")).toBeNull();
    expect(parseLink("https://example.com/playlist?list=PL1")).toBeNull();
  });
});

describe("page readers", () => {
  it("reads a Spotify embed page and warns at the 100-song limit", () => {
    const entity = {
      name: "Big playlist",
      trackList: Array.from({ length: 100 }, (_, i) => ({ title: `Song ${i}`, subtitle: "Daft Punk, Pharrell Williams", duration: 200000, uri: `spotify:track:${i}` })),
    };
    const html = `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { state: { data: { entity } } } } })}</script></html>`;
    const contents = spotifyFromEmbed(html, "playlist");
    expect(contents.name).toBe("Big playlist");
    expect(contents.tracks[0]).toEqual({ title: "Song 0", artists: ["Daft Punk", "Pharrell Williams"], album: undefined, durationMs: 200000, externalId: "spotify:track:0" });
    expect(contents.note).toContain("first 100 songs");
  });

  it("says why a Spotify playlist shows nothing, and what to do", () => {
    const page = (pageProps: unknown) => `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps } })}</script>`;
    // what Spotify answered on 2026-12-29 for private and deleted playlists, and for someone's Your Top Songs
    expect(() => spotifyFromEmbed(page({ status: 404, title: "Page not found" }), "playlist")).toThrow(/private.*Make public.*Ctrl\+C/);
    const own = (entity: object) => page({ state: { data: { entity } } });
    expect(() => spotifyFromEmbed(own({ name: "Your Top Songs 2026", uri: "spotify:playlist:37i9dQZEVXgvuLLK4005a0", trackList: [] }), "playlist")).toThrow(/“Your Top Songs 2026” for one listener.*new playlist/);
    expect(() => spotifyFromEmbed(own({ name: "New", uri: "spotify:playlist:3cEYpjA9oz9GiPac4AsH4n", trackList: [] }), "playlist")).toThrow("“New” has no songs in it yet.");
    expect(() => spotifyFromEmbed(page({ status: 404 }), "album")).toThrow(/doesn't have that one/);
    expect(() => spotifyFromEmbed("<html></html>", "playlist")).toThrow(/Try again/);
  });

  it("takes songs copied out of the Spotify app, a link for each", async () => {
    const [a, b, c] = ["4rzfv0JLZfVhOhbSQ8o5jZ", "0VjIjW4GlUZAMYd2vXMi3b", "4cOdK2wGLETKBW3PvgPWqT"];
    const lines = `https://open.spotify.com/track/${a}\nhttps://open.spotify.com/track/${b}?si=1\r\nspotify:track:${c}\nhttps://open.spotify.com/intl-de/track/${a}`;
    expect(copiedSongs(lines)).toEqual([a, b, c]);
    // a field of one line drops the line ends
    expect(copiedSongs(lines.replace(/\s+/g, ""))).toEqual([a, b, c]);
    expect(copiedSongs(`https://open.spotify.com/track/${a}`)).toEqual([]);
    expect(copiedSongs("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M")).toEqual([]);

    const song = (name: string) => `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { state: { data: { entity: { name, artists: [{ name: "X" }] } } } } } })}</script>`;
    let first = true;
    const read = async (url: string) => {
      // the second song's page fails once, the third's isn't there
      if (url.endsWith(b) && first) {
        first = false;
        throw new Error("cut off");
      }
      if (url.endsWith(c)) return "<html></html>";
      return song(url.slice(-22));
    };
    const contents = await readCopiedSongs([a, b, c], read, 0);
    expect(contents.tracks.map((t) => t.title)).toEqual([a, b]);
    expect(contents).toMatchObject({ name: "Songs from Spotify", note: "1 of the 3 songs couldn't be read." });
    await expect(readCopiedSongs([a, b], async () => Promise.reject(new Error("offline")), 0)).rejects.toThrow(/connection/);
  });

  it("reads a Spotify song page, which lists its artists separately", () => {
    const entity = { name: "Blinding Lights", artists: [{ name: "The Weeknd", uri: "spotify:artist:1" }], duration: 200040, uri: "spotify:track:0VjIjW4GlUZAMYd2vXMi3b" };
    const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { state: { data: { entity } } } } })}</script>`;
    expect(spotifyFromEmbed(html, "track").tracks).toEqual([{ title: "Blinding Lights", artists: ["The Weeknd"], durationMs: 200040, externalId: "spotify:track:0VjIjW4GlUZAMYd2vXMi3b" }]);
  });

  it("reads an Apple Music page and notices a cut-off list", () => {
    const sections = [
      { itemKind: "containerDetailHeaderLockup", items: [{ title: "Today's Hits" }] },
      {
        itemKind: "trackLockup",
        items: [{ title: "Housewife", artistName: "Tate McRae", duration: 208810, tertiaryLinks: [{ title: "Housewife - Single" }], contentDescriptor: { identifiers: { storeAdamID: "1" } } }],
      },
      { itemKind: "containerDetailTracklistFooterLockup", items: [{ description: "1,250 songs, 70 hours" }] },
    ];
    const html = `<script type="application/json" id="serialized-server-data">${JSON.stringify({ data: [{ intent: {}, data: { sections } }] })}</script>`;
    const contents = appleFromPage(html, "playlist");
    expect(contents.tracks).toEqual([{ title: "Housewife", artists: ["Tate McRae"], album: "Housewife - Single", durationMs: 208810, externalId: "1" }]);
    expect(contents.note).toContain("1 of 1250");
  });
});
