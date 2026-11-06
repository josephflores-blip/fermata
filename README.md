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

### What's different from the published site

- **Library:** the local copy has no cloud library, so it uses this browser's own storage. It's
  a separate test library: your published library isn't shown or changed. Use Export/Import to
  move scores between them.
- **Piano sound:** loaded from `samples/salamander-piano.json` (the published site uses its own
  copy of the same file).
- **Internet:** still needed for the music libraries Fermata loads from CDNs (PDF, MusicXML
  rendering, zip and so on).

## Credits

Piano samples: Salamander Grand Piano by Alexander Holm, licensed under
[CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
