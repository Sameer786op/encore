import { describe, expect, it } from "vitest";
import type { Track } from "@shared/types";
import { moodById, type MoodId } from "@shared/moods";
import { belongs, describeMood, describePlaylist, groupByMood, inTurns, pickSeeds, titleOf, weave, type MoodSong } from "./moods";
import { seededRandom } from "./taste";

const track = (id: string, artist = `Artist ${id}`, durationMs = 200_000): Track => ({
  id: `youtube:${id}`,
  source: "youtube",
  sourceId: id,
  title: `Song ${id}`,
  artists: [{ name: artist }],
  durationMs,
});
const TAGS: Partial<Record<MoodId, string[]>> = { sad: ["Downbeat"], party: ["Party", "Upbeat"], chill: ["Chill"], warm: ["Romance"], energize: ["Pump-up"] };
const some = (mood: MoodId, count: number, score = 1, ...tags: string[]): MoodSong[] =>
  Array.from({ length: count }, (_, i) => ({ track: track(`${mood}${tags.join("")}${i}`), signs: { tags: [...TAGS[mood]!, ...tags] }, score: score - i / 100 }));

describe("groupByMood", () => {
  it("groups your songs by how they feel, the moods you play most first", () => {
    const groups = groupByMood([...some("chill", 4, 1), ...some("party", 5, 3), ...some("sad", 2, 9)]);
    // two sad songs are too few for a playlist
    expect(groups.map((g) => [g.id, g.songs.length])).toEqual([["party", 5], ["chill", 4]]);
    expect(groups[0].songs[0].track.sourceId).toBe("party0");
  });

  it("names the language when most of them share it, and splits a mood that has two", () => {
    expect(groupByMood([...some("warm", 7, 1, "Hindi"), ...some("warm", 2)]).map((g) => [g.id, titleOf(g), g.songs.length])).toEqual([["warm-hindi", "Hindi romance", 7]]);
    expect(groupByMood([...some("sad", 6, 2, "Hindi"), ...some("sad", 6, 1)]).map(titleOf)).toEqual(["Sad Hindi songs", "Sad songs"]);
    expect(groupByMood([...some("sad", 3, 2, "Hindi"), ...some("sad", 3, 1)]).map(titleOf)).toEqual(["Sad songs"]);
  });

  it("leaves out songs nothing is known about", () => {
    expect(groupByMood(some("chill", 6).map((s) => ({ ...s, signs: null })))).toEqual([]);
  });

  it("knows which new songs belong in it", () => {
    const [hindi] = groupByMood(some("warm", 5, 1, "Hindi"));
    expect(belongs({ tags: ["Romance", "Hindi"] }, hindi)).toBe(true);
    expect(belongs({ tags: ["Romance"] }, hindi)).toBe(false);
    expect(belongs({ tags: ["Party", "Hindi"] }, hindi)).toBe(false);
  });
});

describe("a playlist's songs", () => {
  const radio = (name: string, count = 25) => Array.from({ length: count }, (_, i) => track(`${name}${i}`, `${name} artist ${i % 6}`));

  it("starts the radios from a few of your songs, the same ones all day", () => {
    const songs = some("chill", 12);
    const ids = (day: string) => pickSeeds(songs, seededRandom(day)).map((t) => t.id);
    expect(ids("monday")).toHaveLength(3);
    expect(ids("monday")).toEqual(ids("monday"));
    expect(ids("monday")).not.toEqual(ids("tuesday"));
  });

  it("takes the radios by turns, without repeats, songs you've heard or hour-long mixes", () => {
    const twice = track("a0", "a artist 0");
    const out = inTurns([[track("hour", "DJ", 3_600_000), ...radio("a", 4)], [twice, ...radio("b", 3)]], new Set(["youtube:b1"]));
    expect(out.map((t) => t.sourceId)).toEqual(["a0", "b0", "a1", "a2", "b2", "a3"]);
  });

  it("has one of yours, then a new one, and never an artist twice in a row", () => {
    const yours = Array.from({ length: 10 }, (_, i) => track(`mine${i}`, `Me ${i % 3}`));
    const mix = weave(yours, radio("new"), seededRandom("x"));
    expect(mix).toHaveLength(30);
    expect(mix[0].sourceId).toMatch(/^mine/);
    expect(mix.filter((t) => t.sourceId.startsWith("mine"))).toHaveLength(10);
    expect(new Set(mix.map((t) => t.id)).size).toBe(30);
    for (let i = 1; i < mix.length; i++) expect(mix[i].artists[0].name).not.toBe(mix[i - 1].artists[0].name);
  });

  it("stops short rather than repeat, and has the same artist again when there's nobody else", () => {
    expect(weave([], [track("1", "One"), track("2", "One"), track("1", "One")], seededRandom("z")).map((t) => t.sourceId)).toEqual(["1", "2"]);
    expect(weave([], [], seededRandom("z"))).toEqual([]);
  });
});

describe("what a playlist says about itself", () => {
  it("names two of its songs and counts the rest", () => {
    const film = { ...track("k"), title: 'Kesariya (From "Brahmastra")' };
    expect(describePlaylist([film, track("2"), track("3"), track("4")])).toBe("Kesariya, Song 2 and 2 more");
    expect(describePlaylist([film])).toBe("Kesariya");
  });

  it("doesn't call your songs chill when a mix only started from them", () => {
    const chill = moodById("chill");
    const calm = track("calm");
    expect(describeMood(chill, [track("1"), track("2"), track("3")])).toBe("Chill songs like Song 1 and Song 2");
    expect(describeMood(chill, [track("loud"), calm, track("louder")], (t) => t === calm)).toBe("Chill songs like Song calm");
    expect(describeMood(chill, [track("loud"), track("louder")], () => false)).toBe("Chill music inspired by Song loud and Song louder");
    expect(describeMood(chill, [])).toBe("Chill picks from YouTube Music");
  });
});
