# Vyse Music

<img src="resources/icon.png" alt="" width="96" align="right">

Vyse Music used to be called Encore. Updating keeps everything you had.

A free, ad-free music player for Windows, with an app for Android phones beside it. Search the whole YouTube Music catalog, play anything, listen to songs from Audius at 320 kbps and to live radio, connect Spotify, YouTube Music or Apple Music to keep your playlists here and up to date, bring in your history, and play the music files on your computer. Everything stays on your own machine. No server, no tracking, and no account needed.

## Download

**[Download Vyse Music for Windows](https://github.com/Sameer786op/encore/releases/latest)** and open `Vyse-Music-Setup-<version>.exe` from the list of files. It installs in a few seconds, needs no admin rights, opens straight away, and adds Vyse Music to the Start menu and the desktop.

The first time, Windows may say "Windows protected your PC", because Vyse Music isn't signed with a paid certificate. Click **More info**, then **Run anyway**.

Vyse Music keeps itself up to date: it checks every time you open it and every hour after, new versions download in the background, and they go in the next time it starts. **Settings → General** shows your version and can check right away. To remove it, use **Settings → Apps** in Windows; your library stays in `%APPDATA%\Vyse Music` (or `%APPDATA%\Encore` if you had it before the rename) in case you come back.

### On an Android phone

**[Download Vyse Music for Android](https://github.com/Sameer786op/encore/releases/download/v1.0.2/Vyse-Music-1.0.2.apk)** on the phone (Android 8 or newer) and open the file. Android asks once whether your browser may install apps: allow it and go back. Play Protect may add that it doesn't know the app, because it isn't in the Play Store.

<img src="docs/screenshots/android.jpg" alt="Vyse Music on Android: Home and the player over the lake of lava, and Home in the light theme" width="100%">

It has the same look as on Windows, lava lake included, made for a phone: five places along the bottom, and a player that opens out of the bar and goes away with a pull. It has search, playlists, liked songs, your listening, your songs by mood, playlists it makes for you every day, synced lyrics, the equalizer, Spatial Audio, 8D and speed, songs from Audius, live radio, playlist links and data exports. It has crossfade, the edge light round the lyrics, notifications for new releases, and scrobbling to Last.fm and ListenBrainz. It plays the music files on your phone too, FLAC, WAV, AIFF and Apple Lossless with nothing left out, and it can keep your YouTube Music playlists up to date. Jam, Spotify and Apple Music accounts and the monthly story are on Windows only.

With a YouTube Music Premium account connected, songs play at about 256 kbps, with the screen off too. Without one, YouTube's own player takes the place of the cover when YouTube doesn't hand a song over, and such a song plays only while Vyse Music is on the screen. Songs from Audius, radio stations and your own files always play with the screen off.

The Android app looks for a new version once a day and shows it in Settings, under General. The browser downloads it, and it goes in over the old one and keeps everything you have. Copies from before 1.0.1 don't look: get the APK from the [releases](https://github.com/Sameer786op/encore/releases).

## What works today

This is the Windows app; what the Android app has is above.


- **Search** songs, albums, artists, videos and playlists, with tabs for each. As you type, suggestions show searches and songs, artists, albums and playlists you can open right away. A misspelling gets **Did you mean…** (or is corrected for you), and when nothing holds the words you typed, **related searches** come first; when there are no results at all, they're offered instead. A song that's only an upload is found among the videos and moved up with the songs. **Show more** keeps going past the first page. A search is asked again after 10 minutes so new uploads turn up, and **Refresh** asks right away. Remember only a line? Type it, and **From the lyrics** finds the song: the line shows big with the words you typed lit up, and playing it starts just before that line.
- **Playback** that starts in about a second, with seeking anywhere in the song. Songs stream in the best format YouTube Music offers: Opus at about 130–160 kbps and 48 kHz, or about 256 kbps when the YouTube Music account you connect has Premium. The number beside a song's length is what it really plays at, read from the sound itself; press it for what that means, and to keep YouTube Music's songs at about 128 kbps when you'd rather use less data. Volume, shuffle, repeat (all / one), and a song that won't load is skipped with a message. Some days YouTube won't hand whole songs to other apps for someone without Premium: Vyse Music says so, and it's often fine again after half an hour or the next time it's opened.
- **Songs from Audius, at 320 kbps**: [Audius](https://audius.co) is where artists put up their own music, electronic, hip-hop, phonk and remixes above all, for anyone to stream (its [Open Music License](https://openaudiofoundation.org/open-music-license.pdf) lets any music player play it for free). A search shows what it has under YouTube Music's results and on a tab of its own, and its page has what's popular by genre. Its songs do everything others do: like them, queue them, put them in playlists, start a radio from them, play them in a Jam. A small 320 marks them in lists.
- **Live radio**: stations from around the world, from [Radio Browser](https://www.radio-browser.info)'s free directory, by country and kind, with what each one broadcasts at on its cover: most are 128 kbps, and **320 kbps** is a kind of its own. When a station says which song is on, the player shows it, and a press on it (or **Find this song**) looks it up, so you can play it whole and keep it. The heart keeps a station; it never lands among your songs or in your history. The equalizer, levelling, Spatial Audio and 8D work on radio too. A station that breaks off is tuned in to again before you'd hear it.
- **Queue**: play now, play next, add to queue, drag to reorder, remove, clear. When the queue runs out, **Autoplay** keeps going with similar songs. **Start radio** works from any song.
- **Library**: liked songs, playlists (create, rename, delete, add, remove, drag to reorder), and recently played (a song counts after 30 seconds).
- **Album and artist pages**, plus a home page built from your own listening (see Phase 4) followed by what's new on YouTube Music: new releases, trending songs, new music videos, and charts and playlists you can open, play or save. It refreshes every 10 minutes while it's on screen, and **Check for new songs** at the bottom asks YouTube Music right away and looks for new releases from your artists. Artist pages are fetched again after 10 minutes, so a new single shows up without a restart. Songs never have to be added by hand: everything comes straight from YouTube Music when you look.
- **Windows integration**: media keys and the Windows media overlay, native window buttons with snap layouts, and a taskbar icon. **Start with Windows** (Settings → General) opens Vyse Music in the system tray when you sign in, with your last song waiting; nothing plays until you press play. Waiting there, it doesn't build its window until you open it or press play, and a window closed to the tray while music plays puts its page away and gives the memory back, so Vyse Music stays light in the background.
- **It remembers**: the queue, the current song and its position, and the volume all survive a restart. If music was playing when you closed it, it carries on from the same spot when you open it again (Settings → General → Continue where you left off).

### Bring your music in (Phase 2)

The first time Vyse Music opens, it asks one thing: **Continue with Google**, or skip. It's Google's ordinary sign-in, in your own browser: pick your account and you're in. Your name and picture then sit at the end of the strip along the top; if you skipped, **Sign in** is there instead. Google shares your name, email address and picture, and they stay on this computer. (A copy you build yourself needs a Google app of its own for this; see *Release a new version*.)

Your music comes in four ways:

- **Connected accounts** (Settings → Accounts): connect Spotify, YouTube Music or Apple Music and every playlist you have there shows up in Vyse Music, kept up to date. Songs you add or remove there change here too, on opening Vyse Music and every 15 minutes while it's open (or straight away with Sync now). Liked songs come over as their own playlist, like *Liked on Spotify*, and the artists you follow there are followed here, so their new releases show up. Any playlist can be switched off. Synced playlists change only where they come from; *Make a copy* gives you one of your own to change. Spotify signs in through its official sign-in in your own browser: Spotify's page opens, you sign in there if it asks and click Agree, and Vyse Music connects by itself. YouTube Music connects the way a TV does: point your phone's camera at the QR code Vyse Music shows (or open the same page in this computer's browser), press Continue and pick your account, with no code to type. If YouTube stops a song after its start, as it often does for listeners without YouTube Premium, the song goes on by itself in YouTube's own player, which stands in the window while it plays. It's free and can show ads, it plays only while it's on screen, and the equalizer, Spatial Audio, speed and crossfade can't reach it. With an account that has Premium connected, songs play in Vyse Music's player instead. Apple Music signs in on its own page in a window from Vyse Music. Your password only ever goes to them. Nothing is ever changed on your account. Songs still play free from YouTube Music, with no Premium needed. If the YouTube Music account you connect has Premium, songs stream at Premium's 256 kbps through it (Opus, or AAC when that's all there is), and the sound panel says *Premium*; if that stream ever fails, the song plays at the usual quality instead. Nothing changes until you connect an account.
  - Spotify only lets an app like Vyse Music read Spotify accounts added by email in its developer dashboard, 5 at most, and only while the app's owner has Spotify Premium (its rules since February 2026). So Spotify connects through a Spotify app of your own, if you have Premium: Settings shows how under *Have Spotify Premium? Connect through your own Spotify app*. Without one, the Spotify card in Settings leads to the Import page instead, where a playlist link or your Spotify data export brings your playlists over. Spotify only lists the songs of playlists you made or collaborate on; for playlists you follow, the first 100 songs come over.
  - Google and Apple don't offer this to apps like Vyse Music, so it reads with the same sign-in their own TV app and web player use. A change on their side can stop a connection working until Vyse Music is updated.
- **Playlist and album links** from Spotify (public ones, up to 100 songs: all Spotify shares without an account), Apple Music and YouTube / YouTube Music (whole playlists, exact songs).
- **Songs pasted from Spotify**: for a private playlist, one Spotify made for you, or one of more than 100 songs, open it in the Spotify app on a computer, press Ctrl+A and Ctrl+C, and paste where the playlist link goes. Up to 1000 songs at a time, no account needed.
- **Your data exports**, which every service gives you for free:
  - Spotify, from *spotify.com/account/privacy*: the full streaming history (extended or last year), your liked songs and all your playlists.
  - Google Takeout, from *takeout.google.com*: YouTube Music history (JSON or the default HTML) and playlists.
  - Apple, from *privacy.apple.com*: daily play history or play activity, loved songs, your library and playlists. The zips inside the zip are read for you.
  - CSV files from Exportify, TuneMyMusic, Soundiiz and similar tools, which also covers services Vyse Music can't read directly, like SoundCloud.
- **Music files on your computer**: FLAC, Apple Lossless, WAV and AIFF up to 24-bit and 192 kHz, and MP3, AAC/M4A, Ogg and Opus, with their tags and cover art. The player says **Lossless** or **Hi-res** beside the song's length, and tells you when Windows is set to play at less than the file has. Folders are watched, so new files appear on their own.

Songs from Spotify, Apple Music and CSVs are matched to YouTube Music by title, artists and length. Live versions, remixes, sped-up edits and radio edits count as different songs. Confident matches go straight through; doubtful ones wait on a **review screen** where you can accept, pick another version, search for the right one, or leave a song out. Nothing is added until you press the button. Matches are remembered, so importing the same songs again is instant.

Imported history is saved straight away and powers **Your listening**: total plays and time, plays by year, your top songs and artists across every service and Vyse Music itself, and a one-click playlist of your top 50.

**Highlights and Wrap.** On the 1st of each month, Vyse Music tells the month that just ended as a story over the whole window: how long you listened, your song and artist of the month, your top songs, the hours you listen at, the month's mood and the songs that were new to you. On 31 December it tells your whole year, your **Wrap**: the same story bigger, with your top 10, the year month by month, your longest run of days and the first song of the year. Each one is made once, kept as it was, announced with a notification and a card on Home, and lined up on Your listening (Settings → Notifications turns the notifications off). If the computer is off that day, it's made the next time Vyse Music opens. Click or press → to go on, Space to hold it, Esc to close.

Every story ends on a **picture to share**, sized for an Instagram story (1080×1920). Instagram only lets business accounts post from other apps, so **Share** shows a QR code: scan it with your phone on the same Wi-Fi and the picture opens there, straight from your computer (nothing goes through the internet, and the page closes with the share card), ready to save and post. Copy and Save work too.

### Look and sound (Phase 3)

- **Full-screen player** (click the cover, or press F): the song that's playing stands over the lava lake (see Design below) with its lyrics beside it. The player stays where it is, and **Queue** brings the artist and what's up next in on the right. The dots at the top have **Karaoke**, **Edge light** and **Song details**, which adds how often you play the song to the end, the live bass, its loudness and the stream's quality.
- **Synced lyrics** (press L): lines light up word by word as they're sung, the view follows the song, long instrumental breaks show animated dots, and clicking a line jumps there. Per-song timing can be nudged if lyrics run early or late. Lyrics come timed from YouTube Music itself first (LyricFind or Musixmatch, timed for that very recording), then from LRCLIB, a free and open lyrics library. A **slowed or sped-up edit** gets the original song's timed lyrics, every line stretched to the edit's length. Instrumentals say so. Words that come without times scroll along with the song, and **Fix timing** lets you tap Space as each line starts: those times are kept for the song and win over everything found (**Undo mine** goes back). Local files use a matching `.lrc` file or lyrics inside their tags. Songs whose lyrics were looked up by an older version are looked up again once.
- **Karaoke** (press K, or the Karaoke pill next to Edge light in the full-screen player): the voice is taken out of the song, or left in quietly as a **Guide**, and the words fill the middle of the screen, each line lighting up as it's sung, with dots counting you in before the first line and through long breaks. The bass stays at full strength. A mono recording has no voice to separate, and Vyse Music says so.
- **Edge light**: while the full-screen player shows lyrics, a neon line of light runs round the window. Its colours travel round the edge, it swells with the bass and flashes on the beat, and it dims while paused. Settings → Lyrics has the colours (six presets, rainbow, the cover's colours, or two of your own), speed, glow and the pulse, with a live preview.
- **Equalizer**: 10 bands, a preamp and 11 presets, with a live response curve. A look-ahead peak limiter keeps boosts from clipping: it sees a peak 5 ms before it plays and turns down only that moment, smoothly, and leaves everything under the ceiling bit for bit as it was.
- **Crossfade** from 1 to 12 seconds, or **gapless** playback when it's off: the next song is buffered ahead of time and starts the moment the last one ends. Albums play through without fading unless you ask. **Smart transitions** (on by default) listens to how each song really ends: the crossfade starts as it fades out or goes quiet instead of a set time before the end, and with crossfade off the silence at the end is skipped.
- **Song Moments**: while a song plays, press B (or the sparkle next to its name) where the best part starts and again where it ends, from 5 seconds to a minute. The seek bar lights the moment up, the song's menu can jump straight to it, and the **Moments** page plays them all back to back as a mix, each one fading into the next. Seek outside a moment and the song simply plays on.
- **Volume levelling**: every song plays at about the same loudness, using YouTube's loudness data or ReplayGain tags in your files. Songs from Audius are measured, and a radio station's level is learned in its first seconds and remembered.
- **Spatial Audio and 8D** (the Speed & sound panel, or Settings → Sound), for headphones. **Spatial Audio** plays the song as if from a pair of speakers in a room instead of inside your head: each ear also hears the other side a moment later and darker, with a small room around it. **8D** sends the voice and lead slowly round your head, once every 16, 10 or 6 seconds, while the rest of the mix stays put: the far ear hears it a fraction of a millisecond later, quieter and darker, and from behind it's a little softer. **Both** turns the two on together: the voice goes round your head inside the room of speakers. Each one keeps the song's own tone and loudness (within about half a decibel, and never louder), leaves the bass where the song put it, and works with Pure sound on.
- **Pure sound** (Settings → Sound, or the Speed & sound panel): songs play exactly as they come, with the equalizer, levelling, speed and reverb stepped aside (Spatial Audio and 8D stay on if you've chosen them). Their settings wait and come back when you turn it off. Songs already stream at the best quality YouTube Music offers you (Opus at about 130 to 160 kbps and 48 kHz, or about 256 kbps with a connected Premium account), and your own files play at their full quality.
- **Mini player**: a small always-on-top window with the cover, controls and progress. Drag it anywhere; it remembers where. It can open on its own when you minimise Vyse Music.
- **Discord status**: "Listening to" with the song, artist, cover, a progress bar and a "Listen on YouTube Music" button. Discord needs an application for this: create one called "Vyse Music" at [discord.com/developers/applications](https://discord.com/developers/applications), copy its Application ID into Settings → Accounts, and switch it on.

### Your feed (Phase 4)

- **A home page made from your history**: playlists by mood, new releases from your artists, songs you have on repeat, your top artists, and forgotten favourites you used to play a lot. It uses everything you've listened to: imported history from Spotify, YouTube Music and Apple Music, plus what you play in Vyse Music, with recent listening counting most and liked songs counting extra.
- **Playlists made for you**: every day your songs are grouped by mood, worked out from the songs themselves (YouTube Music's tags, and how many sad, loving or dancing words they have), and each mood you play becomes a playlist: half yours, half songs you haven't played that feel the same. One is all new songs. Those that suit the time of day come first, and **Keep** in the Library saves one among your own.
- **Songs by mood** (in the Library): your liked songs, playlists and what you play, sorted by how each song feels. New ones join by themselves.
- **Mood mixes**: pick a mood on Home (Chill, Energize, Focus, Warm, Feel good, Party, Workout, Sad or Sleep) and press **Start mix**. The mix weaves your own top songs that suit the mood, going by the moods YouTube Music tags each song with, with YouTube Music's radio tuned to that mood and started from your songs. It plays right away and opens as a page with **New mix** for a different one and **Save** to keep it. Before you've played anything, it uses YouTube Music's own playlists for the mood.
- **New-release alerts**: Vyse Music watches the artists you listen to most, plus any you **Follow** on their artist page, and sends a Windows notification when one puts out a new album or single. Clicking it opens the release. The first look at an artist only notes what's already out, so you aren't flooded. Checks run when you open Vyse Music and every hour while it's open; turn alerts off in Settings → Notifications.
- **Scrobbling to Last.fm and ListenBrainz**: a song counts once you've heard half of it or four minutes (songs under 30 seconds never count), and both services also see what's playing now. Plays wait in a queue on your computer when you're offline and are sent later. Your keys and tokens are encrypted with your Windows account.
  - **ListenBrainz**: copy your user token from [listenbrainz.org/settings](https://listenbrainz.org/settings/) into Settings → Accounts.
  - **Last.fm**: Last.fm needs its own free API account for Vyse Music. Create one at [last.fm/api/account/create](https://www.last.fm/api/account/create) (any name and description will do), paste the API key and shared secret into Settings → Accounts, then approve Vyse Music in the browser page that opens.

### Listen together: Jam

- **Jam** (the people button in the player): start a Jam and send friends its code, like `K7QM-P3XR-9TWD`. They paste it into their Jam panel (a whole message with the code in it works too) and hear the same song at the same moment, each on their own computer. Friends need Vyse Music too.
- **Everyone can change what plays**, as in Spotify: anyone in the Jam can play, pause, skip, seek, and arrange or remove songs in the queue, for everyone. The host can switch off **Let others change what's playing**; then guests can only add songs, and a guest's pause only pauses it for them. Shuffle, repeat and radio are always the host's.
- **Songs people add take turns.** Add to queue in a Jam puts a song after the ones added before it, ahead of the rest of the queue, and the queue shows who added each one.
- **The host can remove someone**, or switch off **Let new people join** to lock the Jam; people already in it can still come back if they drop out. A Jam holds up to 32 people.
- **Discord** shows "in a Jam" after the artist, without anyone's name or the code.
- **No sound is sent.** Everyone plays the songs from YouTube Music and Audius themselves; only the queue and the timing go between computers. A song file on the host's computer plays for guests when the same song is on YouTube Music. Live radio can't be shared.
- **No account and no server of ours.** You connect straight to each other where your networks allow it, so people in a Jam can see each other's IP address. Many home and mobile connections (and some office or school Wi-Fi) don't allow direct connections. Then the Jam's messages go through public Nostr relays instead, encrypted with the code, and it still works.

### Design: the shore of a lava lake

<p>
  <img src="docs/screenshots/home.jpg" alt="Home: the playing song standing in clear water over a lake of lava, with rows of covers under it" width="49%">
  <img src="docs/screenshots/home-light.jpg" alt="Home in the light theme" width="49%">
  <img src="docs/screenshots/now-playing.jpg" alt="The full-screen player: the cover over the lava, and what's up next beside it" width="49%">
  <img src="docs/screenshots/artists.jpg" alt="Further down Home: songs on repeat, and your top artists" width="49%">
  <img src="docs/screenshots/library.jpg" alt="Your library, with your listening and your files in it" width="49%">
  <img src="docs/screenshots/listening-light.jpg" alt="Your listening in the light theme" width="49%">
</p>

- **Five places by name**: Home, Search, Library, Recently played and Settings, with a drop of lava that runs to the one you pick and throws up a little water as it lands. The rest of what's yours is in the **Library**: playlists, albums and artists, and also **Your listening**, **Moments**, **Local files** and **Bring in your music**.
- **What's playing stands over a lake of lava** at the top of Home, held in clear water that bends the edge of its cover, and mirrored in the lava's skin, with its name, **Play** and **Lyrics** beside it. The lake runs hot round the cover's foot and cracks open where it glows. The music moves it: the bass lifts the surface, and a kick sends out rings and throws up drops of lava and water.
- **Lava and water mean something.** Lava is what's live or the main thing to press; everything you can reach for beside it is clear water. When Vyse Music opens, the logo is a blob of lava that floods the window and runs away into the player, and its play shape becomes the play button.
- **Under it, plain rows** slide up over the lake: what you played last, your mixes and moods, your playlists, new releases, your top artists, and what's new and popular. Every cover has its name under it.
- **The player** along the bottom has the song, previous, play and next, the line it runs along, **Lyrics**, **Queue** and the volume. The dots at its end have the rest by name, with how each one stands: shuffle, repeat, sound, listening with friends, the mini player and marking a song's best part.
- **The seek bar is liquid too.** What you've heard of a song is a wave of lava that runs while it plays and lies flat when it's paused; point at it and the song's loudness rises out of it.
- **Lava in any colour.** It's red-hot on dark stone, and bright coral by day in the light theme. **Settings → Appearance** turns it blue, green, silver or any colour you pick, and the stone round it follows; it also puts the artwork or your own wallpaper behind the lake, and sets how see-through the glass is.
- **For slower computers**, **Settings → Appearance → Lava lake** has a **Lighter** lake and **Off**, which stands what's playing on plain ground. Without a graphics card that can draw it, Vyse Music does that by itself. The lake stands still when nothing plays and lets go of its memory in the tray.
- **Type.** Titles and big numbers are set in Sora and everything else in Manrope; both come with the app.

Every number on screen is real: it comes from your history, the music as it plays or the stream itself. Vyse Music also follows your Windows settings. With transparency effects off, the glass turns nearly solid. With animations off, the lake stays still. Text keeps at least 4.5:1 contrast in both themes, accent-coloured text included, and the large titles at least 3:1.

### Keyboard

| Keys | Action |
| --- | --- |
| Space | Play / pause |
| Ctrl + → / ← | Next / previous song |
| → / ← | Seek 5 seconds |
| Ctrl + ↑ / ↓ | Volume |
| M | Mute |
| Ctrl + S / Ctrl + R | Shuffle / repeat |
| Q | Show or hide the queue |
| Ctrl + K | Search |
| Ctrl + N | New playlist |
| F | Full-screen player |
| L | Lyrics |
| K | Karaoke |
| B | Mark the best part of a song (press where it starts, then where it ends) |
| F11 | Make the window full screen |
| Ctrl + , | Settings |
| Alt + ← / → | Back / forward |

## Run it

You need Node.js 20 or newer.

```bash
npm install
npm run dev
```

Other scripts:

| Script | What it does |
| --- | --- |
| `npm run build` | Build the app into `out/` |
| `npm start` | Run the built app |
| `npm test` | Unit tests: queue rules, library, song matching, export and link readers, imports, local files |
| `npm run smoke` | End-to-end test of playback against the real catalog (run `npm run build` first) |
| `npm run smoke:imports` | End-to-end test of links, an export, the review screen, Your listening and local files |
| `npm run smoke:player` | End-to-end test of lyrics, the audio graph, equalizer, Spatial Audio and 8D, crossfade, gapless playback, levelling and the mini player |
| `npm run smoke:feed` | End-to-end test of the home feed and its playlists, following an artist and a release alert, and scrobbling (against stand-ins for Last.fm and ListenBrainz on your computer) |
| `npm run typecheck` | TypeScript checks |
| `npm run dist:win` | Build the Windows installer into `release/` |
| `npm run release` | Build the installer and publish it as a GitHub release (see below) |
| `npm run dist:store` | Build the Microsoft Store package into `release/` (see [store/README.md](store/README.md)) |
| `npm run probe` | Check which YouTube clients serve full audio from this machine |
| `npm run icons` | Make every icon from the white and black logo pictures (`resources/logo-white.webp`, `logo-black.webp`): the desktop icons, the logo in the app, the Microsoft Store logos in `build/appx` and the iPhone icons in `ios/Resources` |

If Electron or the installer tools download slowly from GitHub, set `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` and `ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/`. Downloads are still checked against their published checksums.

## Release a new version

Installed copies look for new versions on this repository's GitHub releases every time they're opened and every hour after.

1. Raise the version, which commits and tags it: `npm version patch` (or `minor` / `major`).
2. Run `npm run release`. It builds the installer, pushes the code and the tag, and publishes a release with `Vyse-Music-Setup-<version>.exe`, its `.blockmap` and `latest.yml`. Those three files are what the updater reads, so keep them on every release.

It needs the [GitHub CLI](https://cli.github.com), signed in with `gh auth login`.

A copy can come with a Spotify app built in, so its users can connect Spotify without making their own. Its owner needs Spotify Premium. Its Client ID is built in from a `.env.local` file next to `package.json`, which is never committed:

```
MAIN_VITE_SPOTIFY_CLIENT_ID=<the app's Client ID>
```

The app is made at [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard) with Web API ticked and `http://127.0.0.1/callback` as its Redirect URI; everyone who connects is added under User Management. `npm run release` warns when the file is missing; releases built without it connect Spotify only through each person's own Spotify app.

**Continue with Google** needs a Google app in the same file:

```
MAIN_VITE_GOOGLE_CLIENT_ID=<the client ID>
MAIN_VITE_GOOGLE_CLIENT_SECRET=<the client secret>
```

It's made at [console.cloud.google.com](https://console.cloud.google.com/auth/clients) as an OAuth client of the type *Desktop app*, with the sign-in published for everyone, which takes a home page and a privacy policy: [docs/](docs/), served by GitHub Pages (`node scripts/make-privacy-page.mjs` after a change to PRIVACY.md). It asks only for a person's name, email address and picture, so it works for everyone without a review by Google; Google's page names Vyse Music only once Google has checked the app's home page and privacy policy. A release built without it has no sign-in.

### Microsoft Store

Copies from the Microsoft Store are signed by Microsoft, so Windows and browsers don't warn about them, and the Store updates them instead of GitHub. After raising the version, run `npm run dist:store` and upload `release/Vyse-Music-Store-<version>.appx` as a new submission in Partner Center. [store/README.md](store/README.md) has the one-time setup and the listing text.

## How it works

```
src/
  main/        Electron main process (Node)
    youtube/   catalog (search, albums, artists, playlists, home, radio) and stream resolution
    sources/   the free sources beside YouTube Music: songs on Audius, and radio stations
    library/   likes, playlists and plays
    matching/  decides whether a song from another service is the same song on YouTube Music
    imports/   playlist links, data export readers (exports/), import jobs and the review flow
    history/   imported listening history and the numbers behind Your listening
    local/     music folders: scanning, tags, cover art, watching for changes
    lyrics/    LRC parsing and the lyrics lookup (local file, LRCLIB, YouTube Music)
    discord/   a small Discord RPC client and the "Listening to" activity
    mini/      the floating mini player window
    feed/      your taste profile, daily and mood mixes, the release watcher and the home feed
    accounts/  connected Spotify, YouTube Music and Apple Music accounts: sign-ins, readers and the sync
    scrobble/  Last.fm and ListenBrainz clients and the offline scrobble queue
    updates/   finds, downloads and installs new versions from GitHub releases
    db.ts      the SQLite file and its migrations
    media-protocol.ts   serves audio and cover art to the UI as encore-media://
  preload/     the small, typed bridge the UI uses (window.encore)
  renderer/    the React UI
    player/    two-deck audio engine, transitions, queue rules, player state, Windows media controls
    audio/     equalizer bands, presets and the response curve
    sea/       the lava lake (WebGL2) at the top of Home and in the full-screen player, and how it follows the music
    visuals/   cover colour extraction, the lava and water of the buttons, and the edge light
    lyrics/    the synced lyrics view
    stations/  the radio stations you keep, and what the one that's on is playing
    mini/      the mini player's page
    feed/      the home feed, kept in sync with the main process
    pages/     Home, Search, Album, Artist, Made for you, Library, Liked Songs, Playlist, History,
               Import, Import review, Your listening, Local files, Audius, Live radio
  shared/      types shared by both sides
android/       the Android app: Kotlin, Jetpack Compose and Media3
  core/        queue, library, listening, lyrics, matching and import rules, the sound (equalizer, Spatial
               Audio, 8D, levelling) and how the lava lake moves, in plain Kotlin with tests
  youtube/     the catalog, streams, lyrics and accounts on YouTube Music
  sources/     Audius and radio stations
  app/         the screens, the lake (OpenGL ES 3), the lava of the buttons (AGSL, Android 13 and newer;
               older phones get plain ones), playback and the notification
```

To build it: JDK 21, the Android SDK, then `gradlew :app:assembleDebug` in `android/`.

- **Catalog**: [youtubei.js](https://github.com/LuanRT/YouTube.js) talks to YouTube Music's own API from the main process.
- **Audio**: when a song plays, the main process finds its audio stream, checks that the whole file is reachable, and forwards it to the player through a private `encore-media://` address, fetching it from YouTube 4 MB at a time. The UI never sees YouTube URLs and seeking works. With a connected Premium account, the main process first asks for the song the way YouTube's TV app does, which offers Premium's 256 kbps formats; those only come over SABR, YouTube's newer streaming protocol, which [googlevideo](https://github.com/LuanRT/googlevideo) speaks (`youtube/premium.ts`). That song is fetched into memory as it plays, the way a browser buffers it, and only the last few songs are kept. Songs are never stored on a server or on disk.
- **Audius and radio**: Audius's API (no key needed) says which computers of its network have a song; the main process takes whichever answers first and reads the song from it a piece at a time, playing from the first piece while the next is on its way. Its covers are found the same way, so one that goes away is no loss. A radio station is one connection that goes on for as long as it's listened to: the notes about its songs that come mixed in with the sound are taken out on the way (`sources/stations.ts`), its real bitrate is read off the first frames, and it's let go of the moment you pause.
- **Sound**: two `<audio>` decks feed one Web Audio graph (levelling and fade per deck, then preamp, 10 EQ bands, speed, Spatial Audio or 8D (crossfeed, or each ear's delay, level and shading driven by oscillators on the audio thread), reverb, a look-ahead limiter on the audio thread (an AudioWorklet), an analyser for the visuals, and the volume; Pure sound routes round everything but spatial sound and the limiter, which then only catches true overs). One deck plays while the other gets the next song ready, which is what makes gapless playback and crossfades possible.
- **Library**: one SQLite file in your user folder (`%APPDATA%\encore\library.db`), with cover art from your music files next to it. Nothing leaves your computer.
- **Connected accounts**: Spotify uses its official sign-in (OAuth with PKCE) in the person's own browser (`accounts/spotifyAuth.ts`). Spotify's page sends the browser back to a page Vyse Music serves on `127.0.0.1` for that one sign-in, the one-time code is swapped for a sign-in that's kept encrypted and renewed by itself, and there's no app secret to keep. Apple Music signs in inside its own window with its own browser storage (`persist:account-apple`), which Vyse Music never reads the password from; a hidden window opens Apple's web app now and then, so its sign-in stays fresh the way a browser tab's would, and Vyse Music reads with the token that web app uses. YouTube Music uses Google's "sign in on a TV" flow in the person's own browser instead (`accounts/google.ts`); YouTube takes that sign-in only from its TV app, so the library is read the way the TV app reads it, and its songs are YouTube videos already, with nothing to match. Playlists are mirrored into the library and matched like imports, so later syncs only look up new songs; a sync that can't reach a service, or YouTube Music, changes nothing.
- **Imports**: exports are read on your computer and only song names are used for matching. Sensitive fields in exports (like the IP addresses in Spotify's extended history) are never stored. Import jobs live in the database, so a half-matched import carries on after a restart.
- **Local files**: the UI can only play files Vyse Music indexed from folders you chose; it never gets to ask for arbitrary paths.
- **Feed**: built once a day in the main process from the plays in the database. Artist names are matched to YouTube Music artists once and remembered, so later builds are quick. The only thing asked of YouTube Music is what any search would ask: artist pages and similar songs.
- **Scrobbling**: Vyse Music talks to Last.fm and ListenBrainz directly from your computer with your own keys. Nothing goes through a server of ours, because there isn't one.
- **Jam**: computers in a Jam find each other through public Nostr relays and then talk directly over WebRTC ([Trystero](https://github.com/dmotz/trystero), `jam/store.ts`), with the code as the password, so the relays only ever see encrypted messages. Between two strict ("symmetric") NATs a direct connection never opens, and there's no TURN server to fall back on, so `jam/link.ts` sends those players' messages through four big Nostr relays instead: squeezed, sealed with AES-GCM under a key made slowly from the code (PBKDF2), under a topic that's a hash of it. Each message carries a count, so the copies from each relay are dropped and late ones put back in order. A player that hasn't connected directly within 6 seconds is talked to that way; one not heard from for 15 seconds has gone. The host's computer keeps time: guests measure how far their clock is from the host's, then nudge the playback speed by up to 3% to stay in step, or seek when they're more than 0.6 seconds out. A guest's presses are sent to the host's computer, which carries them out as if they were its own; the guest shows its own pause, play or seek straight away instead of waiting for the round trip. The host only sends to the people it let in. Everything that arrives from another computer is checked and rebuilt before it's used (`jam/protocol.ts`), and only YouTube Music songs can be added.
- **Security**: the UI runs sandboxed with context isolation, only our own window can call the main process, every call is validated, and YouTube's player code runs in an isolated VM context.

## Roadmap

1. **It plays**: search, playback, queue, library. *(done)*
2. **Bring your music**: playlist links, data exports with a review screen, Your listening, local music files. *(done)*
3. **Make it beautiful**: synced lyrics, a full-screen player, equalizer, crossfade, gapless playback, volume levelling, a mini player, Discord status. *(done)*
4. **Your feed**: a home page built from your history, playlists by mood, new-release alerts, Last.fm and ListenBrainz scrobbling. *(done)*
5. **Listen together**: Jam with friends, each on their own computer, with Spotify's host settings. *(two of three parts done)*

## A note on YouTube

Vyse Music plays audio directly from YouTube Music without ads, the way apps like FreeTube do. That goes against YouTube's terms of service, and YouTube can change things in ways that break playback until the app is updated. Vyse Music never re-hosts or redistributes songs.

## License

[MIT](LICENSE). Use it, change it and share it; just keep the copyright notice.
