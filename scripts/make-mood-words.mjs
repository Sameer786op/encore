// Writes the phones' copy of the telling words in src/shared/moodWords.ts, and the songs their mood rules are checked
// against. Run it after changing the words or src/shared/moodOf.ts: node scripts/make-mood-words.mjs
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { build } from "esbuild";

const source = readFileSync("src/shared/moodWords.ts", "utf8").replace(/\r\n/g, "\n");
const lists = source.slice(source.indexOf("const LISTS"), source.indexOf("export interface WordCounts"));
const words = [...lists.matchAll(/^ {2}(\w+): `([^`]*)`/gm)].map(([, kind, text]) => [kind, text.split(/\s+/).filter(Boolean)]);
if (words.length !== 4) throw new Error("The lists in moodWords.ts read differently now");

/** lines of about `width` characters */
const lines = (list, width = 140) =>
  list.reduce((out, word) => {
    const last = out.at(-1);
    if (last && last.length + word.length < width) out[out.length - 1] = `${last} ${word}`;
    else out.push(word);
    return out;
  }, []);

const write = (path, text) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  console.log(path);
};

const NOTE = "Made by scripts/make-mood-words.mjs from src/shared/moodWords.ts, which says what they're for: change them there.";
write(
  "android/core/src/main/kotlin/app/encore/player/core/MoodWordLists.kt",
  `package app.encore.player.core\n\n// ${NOTE}\n\n${words.map(([kind, list]) => `internal const val WORDS_${kind.toUpperCase()} = """\n${lines(list).map((l) => `    ${l}`).join("\n")}\n"""`).join("\n\n")}\n`,
);
if (existsSync("ios/Sources/VyseCore"))
  write("ios/Sources/VyseCore/MoodWordLists.swift", `// ${NOTE}\n\n${words.map(([kind, list]) => `let ${kind}Words = """\n${lines(list).map((l) => `    ${l}`).join("\n")}\n    """`).join("\n\n")}\n`);

// ---- the songs both phones are checked against: what the desktop says of each ----
const bundled = await build({ stdin: { contents: 'export * from "./src/shared/moodOf"; export * from "./src/shared/moodWords";', resolveDir: process.cwd(), loader: "ts" }, bundle: true, format: "esm", write: false });
const { countWords, fitsMood, flavourOf, moodScores, moodsOfSong } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);
const songs = JSON.parse(readFileSync("src/shared/fixtures/songSigns.json", "utf8"));
const LINES = ["mez par tanhaai aur thoda dard", "मेज़ पर तन्हाई और थोड़ा दर्द", "ਮੇਜ਼ ਤੇ ਦਰਦ", "மேசையில் காதல்", "la mesa quiere bailar", "the table is lonely, dancing by the lamp", "Pyaar pyar PYAAR ज़ख़्म जख्म", "dance ".repeat(9)];
const checked = JSON.stringify({
  songs: songs.map(({ tags, words }) => ({ tags, words, moods: moodsOfSong({ tags, words }), flavour: flavourOf(tags), fits: Object.keys(moodScores({ tags, words })).filter((m) => fitsMood({ tags, words }, m)) })),
  lines: LINES.map((text) => ({ text, counts: countWords(text) })),
});
write("android/core/src/test/resources/moods.json", checked);
if (existsSync("ios/Tests")) write("ios/Tests/VyseCoreTests/Fixtures/moods.json", checked);
