# slidev-addon-polls

[![AI License](https://oss.korext.com/api/ai-license-badge/unknown/unknown)](https://oss.korext.com/ai-license)

Simple live polls for [Slidev](https://sli.dev) slides. Easy to set up, works via dev server or as a standalone.

<div align="center">
<video src="https://github.com/user-attachments/assets/05d0b3d9-52b4-4044-99bc-63b8fa6c3e0c"></video>
</div>

No extra server: the poll backend runs inside Slidev's own dev server.

## Quick start

1. Install from GitHub using your favourite package manager, e.g.:

   ```bash
   npm install github:dezhidki/slidev-addon-polls
   ```

2. Add the addon to your deck's headmatter and put a poll on a slide:

   ```md
   ---
   addons:
     - slidev-addon-polls
   ---

   <Poll question="Tabs or spaces?" :options="['Tabs', 'Spaces']" />
   ```

3. Start Slidev with a presenter password: `slidev --remote=your-password`
4. Open the **presenter view** and click **Open voting** under the poll.
5. The audience scans the QR code on the slide, or opens `/vote`.

### A new deck from scratch, with this fork

[This fork](https://github.com/omarkohl/fork-slidev-addon-polls) has features that upstream
does not have yet. A deck is a small npm project with Slidev, a theme and the addon in it:

```bash
mkdir my-deck && cd my-deck
npm init -y
npm install @slidev/cli @slidev/theme-default github:omarkohl/fork-slidev-addon-polls
```

Write the slides in `my-deck/slides.md`. The addon is called `slidev-addon-polls` here too:

```md
---
theme: default
addons:
  - slidev-addon-polls
---

# My talk

<PollQr class="w-60" />

---

# First question

<Poll question="Tabs or spaces?" :options="['Tabs', 'Spaces']" />
```

Start it, and open the `presenter mode` address it prints:

```bash
npx slidev --remote=your-password
```

In a deck you already have, only the addon is missing:
`npm install github:omarkohl/fork-slidev-addon-polls`. Run that again to update it.

#### With a local checkout of the addon

To change the addon and see it in your deck, clone it next to the deck:

```bash
git clone https://github.com/omarkohl/fork-slidev-addon-polls.git
cd fork-slidev-addon-polls && npm install # also builds the voting page
cd ../my-deck && npm install ../fork-slidev-addon-polls # instead of github:…
```

npm links the folder instead of copying it, so the deck uses your edits. Restart `slidev`
after changing the server or `setup/`, and run `npm run build` in the checkout after
changing the voting page (`server/vote.*`).

## Supported poll types

|                                      |                                     |
| ------------------------------------ | ----------------------------------- |
| ![](demo/screenshots/choice.png)     | ![](demo/screenshots/quiz.png)      |
| **Polls**                            | **Quizzes**                         |
| ![](demo/screenshots/word_cloud.png) | ![](demo/screenshots/reactions.gif) |
| **Word clouds**                      | **Reactions**                       |

### Poll

```md
<Poll question="Tabs or spaces?" :options="['Tabs', 'Spaces']" />
```

Required options

- `question` (string): the question to show
- `options` (array): the answer options

Notes:

- You can add more polls to the same slide by simply adding multiple `<Poll/>` elements.
  They (usually) should stack nicely.
- **Keep answers when you move or edit a poll:** give it an `id`, unique in the deck:
  `<Poll id="tabs" question="Tabs or spaces?" … />`. Without one, a poll is known by its
  slide number and question, so inserting a slide before it or rewording its question
  starts it afresh. Either way, changing the number of options does too. Other edits keep
  the answers, counted by position: reordering options moves their votes to other options.
- **Big "join now" QR code:** `<PollQr class="w-60" />` shows only the QR code. Put it on
  an early slide so the back rows can scan it.

#### Set poll ID to keep the answers saved

By default, the poll is identified by slide number, question and option contents.
This means that changing any one of them will reset the poll, which may be annoying if you tend to edit polls live.
To preserve poll answers while allowing to change poll position or contents, give the poll an ID:

```md
<Poll id="my-poll-1" question="Speed of an unladen swallow?" :options="['European?', 'African?']" />
```

#### Hide poll answers until poll end

By default, a non-quiz poll's answers are shown on the slides live during voting.
To show the results after the voting is closed, use `blind` option:

```md
<Poll question="Which talk next?" :options="['Rust', 'Go']" blind />
```

### Quiz

A quiz is just a poll with the correct option specified using the `correct` attribute:

```md
<Poll question="What is 2 + 2?" :options="['3', '4', '5']" :correct="1" />
```

Notes:

- The presenter's view has a separate "Review answer" button that reveals the answer after the poll closes.
- Quizzes are always `blind` by default, i.e. the answers aren't shown until the poll is closed.

### Word cloud

Leaving out the `options` attribute turns the question into a word cloud:

```md
<Poll question="What do you think of me?" />
```

Notes:

- During the vote, the presenter can moderate the answers. Clicking on the answer in presenter view removes it and bans the word.
- The word cloud is `blind` by default to allow the abovementioned moderation.

## Other cool features

### Use `<PollSet />` to chain questions

`<PollSet>` allows to specify multiple polls that are chained together.
The chained polls are shown one at a a time; moving to the next fragment moves to the next poll.

This is mainly useful if you want to fit multiple (e.g. 3+) polls on the same slide and maybe also have
some other content shown at the same time (e.g. a piece of code).

```md
<PollSet :polls="[
  { question: 'First line of output?', options: ['3', '1', 'lift-off'], correct: 2 },
  { question: 'And the last line?', options: ['3', '1', 'lift-off'], correct: 0 },
]" />
```

### QR code

By default, a QR code is shown on all pages that have polls.
It sits in the top right corner, next to the title, with its address beside it. It fills
the empty band above the slide content, so it never overlaps the content and is the same
size on every slide with a one-line title. A long title wraps before reaching it.

On a slide without a title, or with a theme that leaves little room above the content,
the code keeps its full size and the poll makes room for it.

To stay readable at that size, the code uses the lowest error-correction level and an
upper-case scheme and host (QR codes store capitals more densely).

Size one poll's code with the `qrSize` prop:

```md
<Poll question="Tabs or spaces?" :options="['Tabs', 'Spaces']" qr-size="180px" />
```

Or set the defaults for the whole deck in its `style.css`:

| Variable          | Does                                 | Default |
| ----------------- | ------------------------------------ | ------- |
| `--poll-qr-size`  | Its size, capped by the title's band | `140px` |
| `--poll-qr-top`   | Distance from the top                | `12px`  |
| `--poll-qr-right` | Distance from right                  | `32px`  |

If you also want to add a separate QR code (e.g., on the first slide), you can use the `<PollQr />` component:

```md
`<PollQr class="w-60" />`
```

### Reactions

The voting page has a row of emoji. Tapping one floats it up the side of the slide. In
presenter mode, a corner of the slide counts reactions per slide, so "thumbs up if this
made sense" is readable at a glance.

Defaults: on, with 👍 👎 🤔 ❤️, and one reaction per person every 3 seconds. Change them
for the whole deck in the headmatter, or for one slide in its frontmatter:

```yaml
polls:
  reactions: false # turn off
  reactions: ["👏", "🤯", "❓"] # your own set
  reactionCooldown: 1 # seconds between reactions per person (default 3)
```

Notes:

- The server enforces the cooldown per person, not per connection. Reloading or opening
  a second tab does not skip it.
- The server only accepts emoji that the current slide lists.
- A flood of reactions thins out on screen instead of slowing it down.
- People who prefer reduced motion see the counts without the floating.

#### Custom emotes

A reaction can also be an image. Put the files in your deck's `public/` folder and list their paths:

```yaml
polls:
  reactions: ["👍", "emotes/catjam.png", "emotes/party.gif"]
```

Notes:

- Anything ending in `.png`, `.apng`, `.gif`, `.webp`, `.avif`, `.svg`, `.jpg` or `.jpeg` is an image.
  Animated ones (APNG, GIF, WebP) animate.
- Every phone downloads them, so keep each file to tens of kB.
- Full URLs work too, but then every phone fetches from that host, which the venue's wifi may not reach.
- Animated emotes keep playing on the phone's buttons even with reduced motion on.

### Show the slides on phones

Handy in big halls where the back rows can't read the screen. Turn it on in the headmatter:

```yaml
polls:
  showSlides: true
  showDrawings: true # also the presenter's drawings (static builds only)
```

The voting page then shows the slides above the polls, or next to them in landscape.
They follow the presenter: page, clicks and the laser pointer.
The bar between the slides and the polls resizes them, and its button hides them.
The slides start as large as fits with the question visible; a size someone sets is remembered.

Notes:

- On the dev server, Slidev's own sync moves the slides. In a static build, the poll server
  syncs them and only the presenter can move them. This needs `TOKEN`, see
  [Hosting a built deck](#hosting-a-built-deck-slidev-build).
- `showDrawings` needs `showSlides`. On the dev server, Slidev sends the drawings to everyone anyway.
  A page whose drawing grows past 256 kB stops syncing, with a warning in the presenter's console.
- Phones load the whole deck, so a quiz's answer can be read from its JavaScript.
- On the dev server, every phone loads the deck's unbundled modules from your laptop (503 requests,
  15.6 MB for the demo deck). For a big room, use a static build.

## Settings

All settings live under `polls:` in the headmatter:

| Setting                  | Does                                           | Per slide |
| ------------------------ | ---------------------------------------------- | --------- |
| `polls.url`              | Voting page address, see below                 | no        |
| `polls.reactions`        | Which [reactions](#reactions) to show          | yes       |
| `polls.reactionCooldown` | Seconds between one person's reactions         | yes       |
| `polls.deck`             | [Keeps decks apart](#decks-and-runs)           | no        |
| `polls.run`              | [Keeps talks apart](#decks-and-runs)           | no        |
| `polls.dataFile`         | [Keeps answers](#where-answers-are-kept)       | no        |
| `polls.showSlides`       | [Slides on phones](#show-the-slides-on-phones) | no        |
| `polls.showDrawings`     | The presenter's drawings too (static builds)   | no        |

A slide can set its own `reactions` and `reactionCooldown` under `polls:` in its frontmatter.

Before 0.5.0 these were top-level keys (`pollUrl`, `reactions`, `reactionCooldown`). The old names no longer work.

## Running a poll

The controls appear under each poll, in presenter mode only:

- **Open voting / Close voting**: phones can answer only while voting is open, once per
  person. Until voting closes they can change their answer, e.g. after a misclick.
- **Reveal answer** (quiz only): closes voting and marks the right option everywhere.
- **Reset**: starts a new round with no answers. The old round is kept in the poll's
  history (see [Where answers are kept](#where-answers-are-kept)). Click it twice within
  3 seconds, so a misclick is safe.

### Where answers are kept

In the server's memory. They survive slide changes and page reloads. Restarting `slidev`
clears them, unless you name a file to keep them in, relative to the deck:

```yaml
polls:
  dataFile: polls.json
```

The standalone backend takes the file as `DATA_FILE` instead (see
[Hosting a built deck](#hosting-a-built-deck-slidev-build)). Either way, answers survive restarts, and a phone
that answered before one still cannot answer twice. The file is also the results export:
every deck, run and poll, with the rounds that were reset in each poll's `history`. It is
written at most once a second, and on shutdown. Voter ids in it are random ids from the
phones' local storage, nothing personal.

### Decks and runs

Name the deck and the occasion in the headmatter:

```yaml
polls:
  deck: intro-to-git # keeps this deck apart from others on a shared poll server
  run: 2026-09-23-morning # each run keeps its own results
```

- **`polls.deck`** matters when several decks share the standalone backend: each deck is a
  room of its own, and its voting page joins that room. Without it, all decks share one.
- **`polls.run`**: giving the talk again under a new label starts every poll afresh. The
  earlier run's results are kept, and switching back to its label picks them up again.
  With a static build, changing it means building again.

### Fetching the results

```bash
curl -H "Authorization: Bearer your-presenter-password" \
  "http://localhost:3030/polls/results?deck=intro-to-git&run=2026-09-23-morning"
```

Leave out `run` for every run of the deck, and `deck` for a deck without `polls.deck`. In a
browser, `&token=your-presenter-password` works instead of the header. The answer is JSON:
each poll's counts, its answer key, and the rounds that were reset. It never says who
answered what. It needs the presenter password because it shows what the room must not
see yet.

### Who can run polls

On the dev server, Slidev hands the `--remote` password to every browser that opens the deck,
and its sync takes slide changes from anyone. For a big or untrusted room,
[host a built deck](#hosting-a-built-deck-slidev-build).

## Setting the voting page URL

The QR code and address on the slides come from the first of these that applies:

1. `polls.url` in the headmatter. Set this when your public address differs from the one
   you browse, e.g. with `slidev --remote --tunnel`:

   ```yaml
   polls:
     url: https://something.trycloudflare.com/vote
   ```

2. The address you opened the slides at, unless it is `localhost`.
3. The dev server's LAN address.

Phones must be able to reach that address. Some networks block devices
from reaching each other. There, [present through a tunnel](#presenting-from-your-laptop-through-a-tunnel)
or [host the deck on a server](#hosting-a-built-deck-slidev-build).

## Presenting from your laptop through a tunnel

A tunnel gives your local `slidev` a public HTTPS address, so phones on mobile data or a
locked-down wifi can vote. Votes, reactions and the voting page all go through it: the
poll backend runs on the same port as the slides. Anyone with the address can see the
slides, and running the polls takes the `--remote` password, with the limits described in
[Who can run polls](#who-can-run-polls).

### Cloudflare Quick Tunnel

No account needed. Slidev starts it for you:

```bash
slidev slides.md --remote=your-password --tunnel
```

Slidev prints the address as `remote via tunnel`, e.g.
`https://something.trycloudflare.com/`. It changes on every start. Open the presenter
view **at that address** (`…trycloudflare.com/presenter`), not at `localhost`: the QR
code then points there. Or put `https://….trycloudflare.com/vote` in the headmatter as `polls.url`.

### Tailscale Funnel

Needs a Tailscale account with [Funnel](https://tailscale.com/kb/1223/funnel) enabled for
your machine. The address stays the same across talks,
`https://<machine>.<tailnet>.ts.net`.

1. Let Vite answer to that host, in a `vite.config.ts` next to `slides.md`:

   ```ts
   import { defineConfig } from "vite";

   export default defineConfig({
     server: { allowedHosts: [".ts.net"] },
   });
   ```

2. Point the QR code at it, in the headmatter:

   ```yaml
   polls:
     url: https://<machine>.<tailnet>.ts.net/vote
   ```

3. Start Slidev and the funnel, in two terminals:

   ```bash
   slidev slides.md --remote=your-password   # port 3030
   tailscale funnel 3030
   ```

   `tailscale funnel` runs until Ctrl+C. Present from `localhost:3030/presenter` as usual.

## PDF export

The PDF export _should_ generally work via `slidev export`.
The PDF export prints each poll as its question and lettered options only: no bars, QR
code or controls. A `<PollSet>` prints all its questions one under another, or one per
page with `--with-clicks`.

## Hosting a built deck (`slidev build`)

`slidev --remote` is all you need to present from your laptop. Host a built deck with its
own poll server instead when:

- the phones cannot reach your laptop (eduroam and many venue networks block that),
- the deck should stay online at a fixed address, e.g. as course material,
- several lecturers or decks should share one poll server,
- the results should survive restarts and be collected across talks.

**What lives where:**

- **Slides and poll questions:** in the built deck, on any static host (nginx, GitHub
  Pages, …). The questions stay in `slides.md` as `<Poll>`s. The poll server never reads
  the deck: the presenter's browser sends it the questions when the presenter view opens.
  So a new or edited question means building and deploying the deck again.
- **The voting page:** in the built deck too, as `vote/index.html`, with the deck's
  `polls.deck` written into it.
- **Answers and results:** on the poll server, in its `DATA_FILE`.

**1. Build the deck.** Name it, and the occasion, in the headmatter
(see [Decks and runs](#decks-and-runs)):

```yaml
addons:
  - slidev-addon-polls
polls:
  deck: intro-to-git
  run: 2026-09-23-morning
```

```bash
slidev build slides.md
```

**2. Run the poll server.** With Docker, keeping the answers in a volume:

```bash
docker build -t slidev-polls node_modules/slidev-addon-polls
docker run -d --name polls -p 3031:3031 -e TOKEN=your-presenter-password -v polls:/data slidev-polls
```

Or with Node (v22.18+ or v23.6+, which run its TypeScript as it stands, but not inside
`node_modules`, so give it a copy):

```bash
cp -rL node_modules/slidev-addon-polls poll-server
(cd poll-server && npm install --omit=dev --ignore-scripts)
PORT=3031 TOKEN=your-presenter-password DATA_FILE=polls.json \
  node poll-server/server/standalone.ts
```

Without `DATA_FILE`, answers are lost when the server stops. If the file exists but
cannot be read, the server refuses to start rather than overwrite it. Without `TOKEN`,
anyone who opens the presenter view can run the polls, and the
[slides on phones](#show-the-slides-on-phones) do not follow the presenter.

**3. Serve the deck, and proxy `/polls` to the poll server** on the same address, with
WebSocket upgrades. For nginx:

```nginx
server {
  listen 80;
  root /path/to/dist;
  absolute_redirect off; # /vote -> /vote/ keeps the host and port the phone used

  # The poll server: WebSocket at /polls, results at /polls/results.
  location /polls {
    proxy_pass http://localhost:3031;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_read_timeout 1h;
  }

  # The deck is a single-page app: /presenter/3 and the like get index.html.
  location / {
    try_files $uri $uri/ /index.html;
  }
}
```

With `slidev build --base /intro-to-git/`, put the deck and `location /intro-to-git/polls`
under that path instead.

**4. Present from `/presenter?password=your-presenter-password`.** A built deck has no
`--remote` password, so the addon takes it from this address and sends it to the poll
server, which checks it against `TOKEN`. It is never part of the built files. The poll
controls show under each poll. With a wrong or missing password they say the server
rejected it. Slidev's own presenter view is not password-protected in a built deck, so
anyone can open it and read the speaker notes; `slidev build --without-notes` leaves them
out.

**5. Fetch the results** from `/polls/results` (see
[Fetching the results](#fetching-the-results)), or copy the data file off the server:
`docker cp polls:/data/polls.json .`

## Development

```bash
npm install     # also builds the voting page
npm run build   # rebuild dist/vote.html after changing server/vote.*
npm run dev     # demo deck with --remote (builds first)
npm test        # the protocol's parsers, the server and the slide sync
npm run typecheck
npm run lint
```
