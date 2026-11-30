# Fermata

Your piano library: a single-page app (`Fermata.html`) for MusicXML, MIDI, PDF and image scores.

## Running it locally

Use a local web server. Opening `Fermata.html` straight from the folder (a `file://` address)
can't load the piano sound, and some browsers also block saved data there.

From this folder:

```sh
python3 -m http.server 8000
```

On Windows without WSL, use `py -m http.server 8000` (or `python -m http.server 8000`).

Then open <http://localhost:8000/Fermata.html> in Firefox.

To try it on your iPhone, make sure the phone is on the same Wi-Fi, then run
`py -m http.server 8000 --bind 0.0.0.0` from Windows (not WSL) and open
`http://<your PC's IP address>:8000/Fermata.html` in Safari. Windows may ask you to allow Python
through the firewall.

Some features only work on a secure page (`https://`, or `http://localhost` on the same computer).
On the iPhone over plain `http://<IP>` they're quietly unavailable:

- keeping the screen awake while a score is open (the screen will dim and lock as usual)
- asking Safari to keep the library's storage

Check those on the published site, or through an `https` tunnel.

### What's different from the published site

- **Library:** the local copy has no cloud library, so it uses this browser's own storage. It's
  a separate test library: your published library isn't shown or changed. Use Export/Import to
  move scores between them.
- **Piano sound:** loaded from `samples/piano-*.json`: the medium touch (`piano-mf.json`) first,
  then the soft and hard touches and the key-release noises in the background. Until the published
  site has these files, it keeps playing its older single set.
- **Internet:** still needed for the music libraries Fermata loads from CDNs (PDF, MusicXML
  rendering, zip and so on).

## Tests

Browser tests run Fermata in headless Firefox (Playwright) against a local server. They need
Node.js and Python 3.

```sh
cd tests
npm install
npm test          # installs Playwright's Firefox the first time, then runs every *.test.js
```

Run one file with `node --test wake-lock.test.js`, or watch the browser with `HEADED=1 npm test`.

On WSL or Linux, Firefox may say the host is missing dependencies. Either run
`sudo npx playwright install-deps firefox`, or run the tests from Windows instead.

## Credits

Piano samples: Salamander Grand Piano by Alexander Holm, licensed under
[CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). The files in `samples/` are made from the
original recordings (soft, medium and hard touch, mixed to mono, shortened and encoded as MP3).

### Rebuilding the piano samples

Download the original FLAC files from
[sfzinstruments/SalamanderGrandPiano](https://github.com/sfzinstruments/SalamanderGrandPiano)
(`Samples/<note>v4.flac`, `v10` and `v15` for the 30 notes A0, C1, D#1 … C8, plus `rel1`, `rel10`,
`rel19` … `rel82`, `rel88`), install [ffmpeg](https://ffmpeg.org), then:

```sh
node tools/build-piano-samples.js <folder with the FLAC files> [path to ffmpeg]
```
