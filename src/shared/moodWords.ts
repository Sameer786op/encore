// Words that give a song's mood away, for telling a sad ballad from a love song: YouTube Music tags both the same way,
// Hindi ones above all. Only how often they come is counted; a song's lyrics are never kept for this.
//
// They're matched on words made plain by `plainWord`: lower case, no accents or nuktas, doubled letters once ("pyaar" and
// "pyar" are one word). A * stands for any ending. The Android and iPhone apps have the same lists
// (scripts/make-mood-words.mjs writes them).

export type WordKind = "sad" | "love" | "party" | "fight";

const LISTS: Record<WordKind, string> = {
  sad: `
    dard dardon tanha tanhai* judai* juda bichad* bichd* bichar* bewafa* ansu* anjhu* hanju* rona rota roti rote roya royi roye rula* tuta tute tuti tut gham gum
    alvida* alwida* bhula* bhul bhule bhuli khoya khona khoyi khoye adhur* saza akela akele akeli zakhm* jakhm* chod* ruswa* dhokha tadap* tarap* fana bikhar* udas* khamosh* fasla* dur duri duriyan
    lonely alone cry crying cried cries tear tears goodbye gone broken broke hurt hurts hurting pain lost lose losing lonelines* mis mising sory die dying empty apart leave leaving left numb regret sorow
    दर्द* तन्हा* जुदा* बिछड* बेवफा* आसू* आंसू* आँसू* रोना रोता रोती रोया रोई रुला* टूट* गम अलविदा भुला* भूल* खोया खोना खोई अधूर* सजा अकेल* जख्म* मौत छोड* तडप* धोखा उदास* खामोश* फासल* दूर*
    ਦਰਦ* ਹੰਝੂ* ਰੋਂ* ਰੋਣ* ਜੁਦਾ* ਇਕੱਲ* ਟੁੱਟ* ਬੇਵਫ*
    கண்ணீர்* வலி* தனிமை* பிரிவு* కన్నీ* బాధ* ఒంటరి* কষ্ট* কান্না* একা* কাঁদ*
    llorar* lloro lagrim* triste* soledad adios dolor* sin
    눈물* 이별* 외로* 슬픈* 슬퍼* 아파* 울어* 안녕`,
  love: `
    ishq* ishk* pyar* piyar* piar* mohabat* muhabat* sanam* janeman* humsafar* hamsafar* ashiq* diwan* dewan* chand chandni sathiya mahiya mahi soniye soniya sohni* sohna* heriye ranjhan* ranjha bahon nazar* nigah* ankhein ankhon ankhiyan jan jana janam janat* dhadkan*
    love loving loved lover heart kis kises kising darling baby forever beautiful perfect adore mary valentine honey
    इश्क* प्यार* मोहब्बत* मुहब्बत* सनम* हमसफर* आशिक* दीवान* चाद चांद चाँद चादनी माही जान जाना बाहो बाहों नजर* निगाह* आखे आखो आँखें आंखें आँखों आंखों जन्नत* धडकन*
    ਇਸ਼ਕ* ਇਸਕ* ਪਿਆਰ* ਮੁਹੱਬਤ* ਸੋਹਣ* ਮਾਹੀ ਅੱਖ*
    காதல்* அன்பே உயிரே* கண்ணே ప్రేమ* ভালোবাস* ভালবাস* প্রেম*
    amor* corazon beso* besar quiero querida
    사랑* 그대*`,
  party: `
    party dance dancing dancin dancer dj club flor tonight botle botles drink drinks daru sharab* nach nacha nachna nacho nachde nachdi nachle thumka thumke thumak* dhol chul beat beats bas jhum* masti celebrate disco shake grove hands jump
    नाच* ठुमक* झूम* मस्ती ढोल शराब दारू पार्टी डीजे
    ਨੱਚ* ਭੰਗੜਾ ਢੋਲ ਗਿੱਧਾ
    ஆட்டம்* ஆடு* డాన్స్* নাচ*
    baila* bailar* fiesta perreo
    파티* 춤*`,
  fight: `
    fight fighting fighter rise strong stronger power win winer wining champion* survive* survivor tiger fire king waror hustle beast money gang gun guns jet jetna jetenge zinda himat junon tufan* sher jung ladna dhakad aag dum kick punch enemy victory unstopable soldier
    जीत* जिदा जिंदा हिम्मत* जुनून तूफान* शेर जंग आग लड* दम
    ਜਿੱਤ* ਸ਼ੇਰ ਜੰਗ
    வெற்றி* విజయ*`,
};

export interface WordCounts {
  /** all the words of the song */
  all: number;
  sad: number;
  love: number;
  party: number;
  fight: number;
}

/** lower case, no accents or nuktas, and letters said twice written once */
export function plainWord(word: string): string {
  return word
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f\u093c\u0a3c\u200c\u200d']/g, "")
    .normalize("NFC")
    .replace(/([a-z])\1+/g, "$1");
}

interface WordList {
  whole: Set<string>;
  starts: string[];
}

const PLAIN = Object.fromEntries(
  Object.entries(LISTS).map(([kind, text]) => {
    const list: WordList = { whole: new Set(), starts: [] };
    for (const entry of text.split(/\s+/).filter(Boolean)) {
      const word = plainWord(entry.replace("*", ""));
      if (entry.endsWith("*")) list.starts.push(word);
      else list.whole.add(word);
    }
    return [kind, list];
  }),
) as Record<WordKind, WordList>;

const isOne = (list: WordList, word: string) => list.whole.has(word) || list.starts.some((s) => word.startsWith(s));

/** the same word over and over says it once, more or less */
const MOST_OF_ONE = 5;

export function countWords(lyrics: string): WordCounts {
  const times = new Map<string, number>();
  let all = 0;
  for (const raw of lyrics.match(/[\p{L}\p{M}']+/gu) ?? []) {
    const word = plainWord(raw);
    if (!word) continue;
    all++;
    times.set(word, (times.get(word) ?? 0) + 1);
  }
  const counts: WordCounts = { all, sad: 0, love: 0, party: 0, fight: 0 };
  for (const [word, n] of times) for (const kind of ["sad", "love", "party", "fight"] as const) if (isOne(PLAIN[kind], word)) counts[kind] += Math.min(n, MOST_OF_ONE);
  return counts;
}
