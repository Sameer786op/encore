import { describe, expect, it } from "vitest";
import { searchFor } from "@shared/sources";
import { songOf } from "./songOf";

describe("songOf", () => {
  it("leaves a good name as it is", () => {
    expect(songOf("Asha Rao - Paper Boats")).toBe("Asha Rao - Paper Boats");
    expect(songOf('Asha Rao, R.D. Mehta - Paper Boats (From "The Long Monsoon")')).toBe('Asha Rao, R.D. Mehta - Paper Boats (From "The Long Monsoon")');
    expect(songOf("Isolate.exe - Crystals (Sped Up) ")).toBe("Isolate.exe - Crystals (Sped Up)");
    expect(songOf("काग़ज़ की नाव - आशा")).toBe("काग़ज़ की नाव - आशा");
  });

  it("takes websites, file names and bitrates out", () => {
    expect(songOf("Paper Boats Paper_320(Some-Songs.com)_(new)")).toBe("Paper Boats Paper");
    expect(songOf("Asha Rao -  (SONGSITE.COM) - Paper Boats -  (SONGSITE.COM)")).toBe("Asha Rao - Paper Boats");
    expect(songOf("Asha - songworld.org - Boats - songworld.org")).toBe("Asha - Boats");
    expect(songOf("Paper boats on water - Paper boats on water.mp3")).toBe("Paper boats on water");
    expect(songOf("someconverter.com - Opening Theme (320 kbps)")).toBe("Opening Theme");
  });

  it("reads file names, web spelling and entities", () => {
    expect(songOf("Paper_Boats_-_Full_Audio")).toBe("Paper Boats - Full Audio");
    expect(songOf("Asha+Rao+-+Paper+Boats")).toBe("Asha Rao - Paper Boats");
    expect(songOf("Asha &amp; Ravi - Don&#39;t Go")).toBe("Asha & Ravi - Don't Go");
    expect(songOf("041 PAPER BOATS - THE LONG MONSOON - ORANGE MUSIC")).toBe("Paper Boats - The Long Monsoon - Orange Music");
  });

  it("calms capitals, except in short names", () => {
    expect(songOf("PAPER BOATS - ASHA DON'T GO")).toBe("Paper Boats - Asha Don't Go");
    expect(songOf("NTSB - Lawan")).toBe("NTSB - Lawan");
  });

  it("leaves out the station's own name and anything said twice", () => {
    expect(songOf("Paper Boats by Asha - Evening Vinyl", "Evening Vinyl HD")).toBe("Paper Boats by Asha");
    expect(songOf("Radio 105", "Radio 105 Network")).toBeNull();
    expect(songOf("light songs - light songs")).toBe("light songs");
    expect(songOf("Boats - --- Asha Rao")).toBe("Boats - Asha Rao");
  });

  it("finds the song in a record, and skips adverts, numbers and nothing", () => {
    expect(songOf('Asha Rao - text="Boats" song_spot="M" MediaBaseId="3246270"')).toBe("Asha Rao - Boats");
    expect(songOf(' - text="Spot Block End" amgTrackId="9876543" length="00:00:00"')).toBeNull();
    expect(songOf("2290 - 2290")).toBeNull();
    expect(songOf("www.somewhere.blog")).toBeNull();
    expect(songOf("")).toBeNull();
  });
});

describe("searchFor", () => {
  it("keeps the words that find the song", () => {
    expect(searchFor('Asha Rao, Ravi - Paper Boats (From "The Long Monsoon")')).toBe("Asha Rao, Ravi Paper Boats");
    expect(searchFor("Asha - Boats (feat. Ravi) [Remix]")).toBe("Asha Boats [Remix]");
  });
});
