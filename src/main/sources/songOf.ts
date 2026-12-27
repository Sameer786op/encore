// The song a radio station says is on. Stations send whatever their player has for a name: file names with the bitrate and the
// website it came from, track numbers, everything in capitals, adverts. This makes a name out of it that reads like one.

const ENTITIES: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };

const unescape = (text: string) =>
  text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi, (whole, name: string) => {
    if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? whole;
    const code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 31 && code < 0x110000 ? String.fromCodePoint(code) : " ";
  });

/** "(Ghantalele.com)", "www.hitfm.ua", "Pagalworld.org" */
const SITE = /[([]?\b(?:https?:\/\/)?(?:www\.)?[\p{L}\d][\p{L}\d-]*\.(?:com|net|org|info|in|co|me|fm|blog|top|site|online|xyz|biz|tv|pk|ua|ru|to|cc|ws|mobi|live|club)\b(?:\/\S*)?[)\]]?/giu;
const FILE = /\.(?:mp3|m4a|aac|wav|flac|ogg|wma)\b/gi;
const BITRATE = /[([]?\b(?:48|64|96|128|160|190|192|256|320)\s?k(?:bps|b\/s)?\b[)\]]?/gi;
const ADVERT = /\b(?:spot ?block|advert(?:isement)?s?|commercial break|ad ?break|station id|jingle|unknown|untitled)\b/i;

const fold = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const hasWords = (text: string) => /[\p{L}]{2}/u.test(text);

/** "JAB BHI KOI KANGANA" as "Jab Bhi Koi Kangana"; short ones may be names, and stay */
function calm(text: string): string {
  const letters = text.replace(/[^\p{Lu}\p{Ll}]/gu, "");
  if (letters.length < 9 || letters.replace(/[^\p{Lu}]/gu, "").length < letters.length * 0.9) return text;
  return text.toLowerCase().replace(/(^|[^\p{L}\p{N}'’])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase());
}

/** the song's name out of what station `station` sent, or null when it isn't one */
export function songOf(sent: string, station = ""): string | null {
  let text = unescape(sent).replace(/[\u0000-\u001f\u007f\ufffd]+/g, " ").trim();
  // American stations send a whole record: … - text="Animal" song_spot="M" …
  const record = /^(.*?)-?\s*text="([^"]*)"/.exec(text);
  if (record) text = [record[1].trim().replace(/-$/, "").trim(), record[2]].filter(Boolean).join(" - ");
  if (!/\s/.test(text) && /\+/.test(text)) text = text.replace(/\+/g, " ");
  if (!/\s/.test(text) || /_\S*_/.test(text)) text = text.replace(/_/g, " ");
  if (ADVERT.test(text)) return null;
  text = text
    .replace(FILE, " ")
    .replace(SITE, " ")
    .replace(BITRATE, " ")
    // the bitrate a file was saved at, left at the end of its name, and copies' numbers
    .replace(/[\s_-](?:128|192|320)(?=\s*(?:$|[([-]))/g, " ")
    .replace(/[([](?:new|copy|official|\d{1,2})[)\]]/gi, " ")
    .replace(/[([]\s*[)\]]/g, " ")
    .replace(/_/g, " ")
    // "041 Dheere Dheere", "03 - Yellow"
    .replace(/^\s*(?:0\d{1,2}[\s.)-]+|\d{1,3}\s*[.)-]\s+)(?=\D)/, "")
    .replace(/\s+/g, " ");
  const mine = fold(station);
  const seen = new Set<string>();
  const parts = text
    .split(/\s+[-–—|]+(?:\s+[-–—|]+)*\s+|\s+[-–—|]+\s*$|^\s*[-–—|]+\s+/)
    .map((part) => part.replace(/^[\s\-–—|,;:.]+|[\s\-–—|,;:]+$/g, ""))
    .filter((part) => {
      const key = fold(part);
      // the station's own name, and the same words twice, say nothing about the song
      if (!key || seen.has(key) || (mine && (key === mine || (key.length > 5 && mine.includes(key))))) return false;
      seen.add(key);
      return true;
    });
  const song = parts.map(calm).join(" - ");
  return hasWords(song) ? song.slice(0, 160) : null;
}
