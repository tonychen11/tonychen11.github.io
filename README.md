# Tony Chen | The Grand Octave (`tonychen11.github.io`)

Personal website built from scratch with semantic HTML, bespoke CSS, an engraved SVG sheet-music Note Dive stage, and a zero-dependency Web Audio Concert Grand synthesizer. No build step: serve the folder with any static server (for example `python -m http.server`). Opening `index.html` straight from disk works for the piano, but the lists stay empty and requests go to email.

- **Playable Octave (`C` to `C`)**: Press a labeled note to dive into its section, or play freely using laptop keys (`A W S E D F T G Y H U J K`). Hold Space for the sustain pedal.
- **My Fav Pieces**: Hardware-clocked right-hand melodies for *Mia & Sebastian's Theme* (quarter note = 76), *Fly Me to the Moon*, and the chorus of *Just the Way You Are* (F major, 109 BPM).
- **Left hand**: each piece has a soft left-hand accompaniment that is heard but not shown.
- **Explore or Play**: a switch on the piano chooses what the keys do. In Explore a labeled key opens its section; in Play the keys only make music.
- **Learn a tune**: in Play mode, a button walks the visitor through Beethoven's *Ode to Joy* in its original key, D major. The next key glows and waits, with no timer and no wrong answer; at the end the tune is played back in time. The notes are the `ODE_TO_JOY` list in `js/app.js`.
- **Hear the score**: each section plays its engraved opening when it opens, and the notes light up on the sheet as they sound. The button in the section header pauses and resumes, and a paused piece keeps the note it stopped on lit. The key that opens a section stays silent, because the piece begins on that same note. The Sound switch keeps the whole site quiet and is remembered.
- **Keyboard inside a section**: Space plays or pauses, the left and right arrows step through the sections, and a note letter (C D E F G A B) jumps to that section. C names two sections, so pressing it again moves to the other.
- **Sustain** applies to whatever is playing, including the notes still to come in a piece.
- **Deep links**: Every section has its own address (`#overture`, `#stage`, `#repertoire`, `#etudes`, `#roots`, `#encore`, `#rehearsal`, `#coda`). The browser's Back button and Esc return to the piano.
- **Remembered settings**: Theme (Night or Ivory) and mute are saved in the browser.

## The score behind each section

Each section's backdrop is the real opening of a piece that starts on that section's note. Notes light up in red as the piece plays.

| Key | Section | Piece |
| --- | --- | --- |
| C | Overture | J. S. Bach, Prelude in C major, BWV 846 |
| D | Stage | J. Strauss II, The Blue Danube, Op. 314 |
| E | Repertoire | L. van Beethoven, Für Elise, WoO 59 |
| F | Etudes | C. Debussy, Clair de lune |
| G | Roots | W. A. Mozart, Eine kleine Nachtmusik, K. 525 |
| A | Encore | N. Paganini, Caprice No. 24 in A minor |
| B | Rehearsal | W. A. Mozart, Rondo alla turca, K. 331 |
| C | Coda | W. A. Mozart, Sonata in C major, K. 545 |

The notes live as plain text in the `PIECES` table in `js/app.js` and are drawn by a small engraver in the same file, so changing a piece means editing a few strings. Notes were checked against the Mutopia Project and Humdrum editions. The Bach prelude is written as one running line of sixteenths rather than the original three voices.

## Rehearsal list and song requests

Both live in `data/setlist.json`, so updating them is a small edit and a push.

```json
{
  "requestEndpoint": "https://formsubmit.co/ajax/1b492cde06bc4decd3ae92ad44e37309",
  "requestAccessKey": "",
  "requestEmail": "tony.chen.swe@gmail.com",
  "practicing": [
    { "title": "Who's Lovin' You", "composer": "The Jackson 5", "for": "Noah", "started": "2026-12-21", "step": 2 }
  ],
  "requests": [
    { "song": "River Flows in You", "artist": "Yiruma", "from": "Sam", "status": "queued" }
  ]
}
```

- `practicing`: what shows under **B · Rehearsal**. `step` is how far along the piece is: 1 Learning the notes, 2 Hands together, 3 Up to tempo, 4 Ready to record. `started` (YYYY-MM-DD) drives the day count. `for` names who it is being learned for. All three are optional, as is a `link` (https only) that makes the title clickable. Without `step`, a free-text `stage` shows as a tag instead.
- `requests`: what shows under **C · Coda**. `status` is `queued`, `learning` or `played`; add a `link` to the video once it is played.

To publish a request without editing the file by hand:

```
python tools/add_request.py "Baby" "Justin Bieber" --from "Sam"
```

Run it again with `--status learning`, or `--played https://...` to mark it played and link the video. Then commit and push `data/setlist.json`.

### How approval works

Nothing a visitor types is ever displayed. The form only sends the request to you. A request becomes public when you add it to `requests` in `data/setlist.json` yourself, so anything inappropriate simply never gets added.

Requests are sent through [FormSubmit](https://formsubmit.co), which is free and needs no account. `requestEndpoint` is `https://formsubmit.co/ajax/` followed by the private ID FormSubmit emailed after activation, so the inbox address is not in the form's link. (The same address is still public as the contact email under Encore and as the fallback in `requestEmail`.)

- **Activation:** FormSubmit confirms each new site by email. After going live, send one test request from the live site and click the link if a new confirmation arrives.
- **Slow replies:** FormSubmit delivers reliably but can take up to a minute to confirm. The form thanks the visitor after six seconds and lets the request finish in the background.
- **Safety net:** if the service rejects a request straight away, or `requestEndpoint` is left empty, the form opens the visitor's email app with the request filled in, addressed to `requestEmail`. If a rejection arrives after the visitor has been thanked, the form puts the request back and asks them to send it again.
- **Email (optional):** a visitor can leave an email address to be sent the finished video. It arrives with the request (replying to the notification writes back to them) and is never put in `data/setlist.json` or shown on the site.
- **One a day:** each browser can send one request every 24 hours. This is a courtesy limit that stops casual repeat-sending; it is not security. The real safeguards are the approval step, a hidden bot-trap field, and FormSubmit's own spam filtering.
- **Switching service:** any service that accepts an ordinary form POST works. Put its URL in `requestEndpoint`; if it needs a key in the request (Web3Forms does), put that in `requestAccessKey`.

## Link preview image

`assets/og-image.jpg` is a picture of the landing page, so it shows the name and the song buttons. Rebuild it whenever those change:

```
python tools/make_og_image.py
```

## Visit counts

Visits are counted with [GoatCounter](https://www.goatcounter.com/) (site code `tonychen`), which uses no cookies and stores nothing personal. The script tag is at the end of `index.html`. Each page load counts as one visit, and opening a section is recorded as an event named `section-<name>`. Visits to a local copy are not counted.

Adding `?stats` to the address (https://tonychen11.github.io/?stats) shows the total and the per-section counts in a corner of the page. Loading the page that way is not counted as a visit. The counts are hidden, not secret: anyone who knows the address can see them.

## Where it lives

The site is served by GitHub Pages from the `main` branch of this repository at https://tonychen11.github.io/. Pushing to `main` publishes it. The previous portfolio is archived at https://tonychen11.github.io/portfolio-2019/.

## License

The code in this repository (the HTML, CSS and JavaScript, including the sheet-music engraver and the piano synthesizer, and the scripts in `tools/`) is released under the [MIT License](LICENSE).

The license covers the code only. It does not cover:

- **Personal content:** the text about me, my resume (`assets/Tony_Chen_Resume.pdf`), the photographs and artwork in `assets/images/`, and the link-preview image. All rights reserved.
- **Other people's music:** the melodies and harmonies of *Mia & Sebastian's Theme*, *Fly Me to the Moon* and *Just the Way You Are* belong to their composers and publishers. They appear here as short excerpts and are not mine to license.

The classical excerpts engraved behind each section are in the public domain.

The icons are [Phosphor Icons](https://phosphoricons.com) (MIT License), copied into the sprite at the top of `index.html`.
