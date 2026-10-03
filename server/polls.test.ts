/**
 * One run through a poll's life, over a real WebSocket against a real HTTP server.
 *
 *     npm test
 *
 * @author Claude
 * @author Denis Zhidkikh
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { test } from "node:test";
import { WebSocket } from "ws";
import {
  type ClientMessage,
  type PollView,
  parseServerMessage,
  type Role,
  type ServerMessage,
  type SyncMessage,
} from "../protocol.ts";
import { attachPolls } from "./polls.ts";

type StateMessage = Extract<ServerMessage, { type: "state" }>;
type ReactionsMessage = Extract<ServerMessage, { type: "reactions" }>;

/** A connected client that remembers the last message of each kind it was sent. */
interface Peer {
  state?: StateMessage;
  reactions?: ReactionsMessage;
  denied: boolean;
  sync: SyncMessage[];
  /** The close code, once the server has closed the socket. */
  closed: Promise<number>;
  say(msg: ClientMessage): void;
  close(): void;
}

type Hello = Omit<Extract<ClientMessage, { type: "hello" }>, "type" | "role"> & {
  role?: Role;
  /** Goes on the socket address, not in the message. */
  token?: string;
};

async function join(url: string, { token, ...hello }: Hello) {
  const address = new URL(url);
  if (hello.role === "presenter") {
    address.searchParams.set("presenter", "");
    if (token) {
      address.searchParams.set("token", token);
    }
  }
  const socket = new WebSocket(address);
  const peer: Peer = {
    denied: false,
    sync: [],
    closed: new Promise((resolve) => socket.on("close", resolve)),
    say: (msg) => socket.send(JSON.stringify(msg)),
    close: () => socket.terminate(),
  };
  socket.on("message", (raw: Buffer) => {
    const msg = parseServerMessage(raw.toString());
    if (msg?.type === "state") {
      peer.state = msg;
    }
    if (msg?.type === "reactions") {
      peer.reactions = msg;
    }
    if (msg?.type === "sync") {
      peer.sync.push(msg);
    }
    if (msg?.type === "denied") {
      peer.denied = true;
    }
  });
  await new Promise<void>((resolve) => socket.on("open", () => resolve()));
  peer.say({ ...hello, type: "hello", role: hello.role ?? "audience" });
  return peer;
}

/** The state a peer last saw, or a loud failure if it never saw any. */
function seen(peer: Peer): StateMessage {
  assert.ok(peer.state, "peer never received a state message");
  return peer.state;
}

/** The nth poll of that state, or a loud failure if the server left it out. */
function pollAt(peer: Peer, index: number): PollView {
  const poll = seen(peer).polls[index];
  assert.ok(poll, `no poll #${index} in the state this peer was sent`);
  return poll;
}

/** A pause long enough for the server's coalesced broadcast to land. */
const after = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

test("a poll's life: auth, define, one vote each, quiz secrecy, re-define keeps votes, moderation, reactions and their cooldown", async () => {
  const http = createServer();
  attachPolls(http, { token: "secret" });
  await new Promise<void>((resolve) => http.listen(0, () => resolve()));
  const address = http.address();
  assert.ok(address && typeof address === "object");
  const url = `ws://localhost:${address.port}/polls`;

  const settle = () => after(120);
  const poll = (peer: Peer) => pollAt(peer, 0);
  const cloudOf = (peer: Peer) => pollAt(peer, 1);

  const presenter = await join(url, { role: "presenter", token: "secret" });
  const impostor = await join(url, { role: "presenter", token: "nope" });
  const ann = await join(url, { voter: "ann" });
  const bob = await join(url, { voter: "bob" });

  const quiz = { id: "3:2+2?", slide: 3, question: "2+2?", options: ["3", "4"], correct: 1 };
  impostor.say({ type: "define", polls: [{ ...quiz, id: "evil" }] });
  presenter.say({ type: "define", polls: [quiz] });
  ann.say({ type: "vote", id: quiz.id, option: 1 }); // not open yet
  await settle();
  assert.ok(impostor.denied);
  assert.equal(seen(ann).polls.length, 1, "impostor's poll was ignored");
  assert.equal(poll(ann).total, 0, "no votes before opening");
  assert.equal(seen(ann).audience, 2);

  presenter.say({ type: "open", id: quiz.id });
  await settle();
  ann.say({ type: "vote", id: quiz.id, option: 1 });
  ann.say({ type: "vote", id: quiz.id, option: 0 }); // changes her mind…
  ann.say({ type: "vote", id: quiz.id, option: 1 }); // …and back: still one vote
  bob.say({ type: "vote", id: quiz.id, option: 7 }); // out of range
  bob.say({ type: "vote", id: quiz.id, option: 0 });
  presenter.say({ type: "define", polls: [quiz] }); // slide re-mounted
  await settle();
  assert.deepEqual(poll(presenter).votes, [1, 1]);
  assert.equal(poll(presenter).correct, 1);
  assert.equal(poll(ann).total, 2);
  assert.equal(poll(ann).votes, null, "open quiz hides the distribution from the audience");
  assert.equal(poll(ann).correct, null, "and the answer");

  presenter.say({ type: "reveal", id: quiz.id });
  await settle();
  assert.deepEqual(poll(ann).votes, [1, 1]);
  assert.equal(poll(ann).correct, 1);

  // One `define` carries every poll the deck knows, so the cloud arrives beside the quiz.
  const cloud = { id: "4:word?", slide: 4, question: "word?" };
  presenter.say({ type: "define", polls: [quiz, cloud] });
  presenter.say({ type: "open", id: cloud.id });
  await settle();
  assert.equal(seen(presenter).polls.length, 2, "re-defining the quiz did not duplicate it");
  assert.deepEqual(poll(presenter).votes, [1, 1], "nor wipe its votes");
  ann.say({ type: "word", id: cloud.id, text: "  Hello   World " });
  bob.say({ type: "word", id: cloud.id, text: "__proto__" });
  await settle();
  assert.deepEqual(cloudOf(ann).words, [], "the room doesn't see words while voting is open");
  assert.equal(cloudOf(ann).total, 2);
  assert.deepEqual(cloudOf(presenter).words, [
    ["hello world", 1],
    ["__proto__", 1],
  ]);

  // Moderation: removed words stay out, even if someone sends them again.
  const cat = await join(url, { voter: "cat" });
  presenter.say({ type: "remove", id: cloud.id, word: "__proto__" });
  ann.say({ type: "remove", id: cloud.id, word: "hello world" }); // not a presenter
  await settle();
  cat.say({ type: "word", id: cloud.id, text: "__PROTO__" });
  presenter.say({ type: "close", id: cloud.id });
  await settle();
  assert.deepEqual(cloudOf(ann).words, [["hello world", 1]], "closing shows the weeded cloud");
  cat.close();

  // The presenter's screen decides what phones show, and which reactions they may send.
  presenter.say({ type: "slide", slide: 4, ids: [cloud.id], reactions: ["👍", "❤️"] });
  await settle();
  assert.deepEqual(seen(ann).visible, [cloud.id]);
  assert.deepEqual(seen(ann).reactions, ["👍", "❤️"]);

  ann.say({ type: "react", emoji: "❤️" });
  ann.say({ type: "react", emoji: "❤️" }); // too soon after the first
  bob.say({ type: "react", emoji: "❤️" });
  bob.say({ type: "react", emoji: "<script>" }); // not on the slide's list
  await after(300);
  assert.deepEqual(presenter.reactions?.burst, { "❤️": 2 });
  assert.deepEqual(presenter.reactions?.tally, { "❤️": 2 });
  assert.equal(ann.reactions, undefined, "phones got nothing but state: no reaction stream");

  // The cooldown is the deck's to set, and it follows the person, not the connection.
  assert.equal(seen(ann).cooldown, 3000, "three seconds unless the deck says otherwise");
  presenter.say({ type: "slide", slide: 4, ids: [], reactions: ["👍"], cooldown: 0.6 });
  await after(650);
  assert.equal(seen(ann).cooldown, 600);
  ann.say({ type: "react", emoji: "👍" }); // cooled down by now: counts
  const annAgain = await join(url, { voter: "ann" }); // same person, fresh tab
  annAgain.say({ type: "react", emoji: "👍" }); // still cooling: dropped
  await after(300);
  assert.deepEqual(presenter.reactions?.tally, { "❤️": 2, "👍": 1 });
  annAgain.close();

  for (const peer of [presenter, impostor, ann, bob]) {
    peer.close();
  }
  http.close();
});

/** A poll server on a free port, and the address its sockets connect to. */
async function serve(options: Parameters<typeof attachPolls>[1] = {}) {
  const http = createServer();
  const polls = attachPolls(http, options);
  await new Promise<void>((resolve) => http.listen(0, () => resolve()));
  const address = http.address();
  assert.ok(address && typeof address === "object");
  return { http, polls, url: `ws://localhost:${address.port}/polls` };
}

test("an edited poll keeps its votes, unless its options change in number", async () => {
  const { http, url } = await serve();
  const presenter = await join(url, { role: "presenter" });
  const ann = await join(url, { voter: "ann" });

  const poll = { id: "tabs", slide: 2, question: "Tabs or spcaes?", options: ["Tabs", "Spcaes"] };
  presenter.say({ type: "define", polls: [poll] });
  presenter.say({ type: "open", id: poll.id });
  await after(120);
  ann.say({ type: "vote", id: poll.id, option: 1 });
  await after(120);

  const fixed = { ...poll, slide: 3, question: "Tabs or spaces?", options: ["Tabs", "Spaces"] };
  presenter.say({ type: "define", polls: [fixed] });
  await after(120);
  assert.deepEqual(pollAt(ann, 0).votes, [0, 1], "a typo fix keeps the votes");
  assert.equal(pollAt(ann, 0).question, "Tabs or spaces?");
  assert.equal(pollAt(ann, 0).slide, 3);

  presenter.say({ type: "define", polls: [{ ...fixed, options: ["Tabs", "Spaces", "Both"] }] });
  await after(120);
  assert.deepEqual(pollAt(ann, 0).votes, [0, 0, 0], "a third option starts afresh");
  assert.equal(pollAt(ann, 0).total, 0);
  assert.equal(pollAt(ann, 0).state, "idle");

  presenter.close();
  ann.close();
  http.close();
});

test("a blind poll hides its distribution from the room until voting closes", async () => {
  const { http, url } = await serve();
  const presenter = await join(url, { role: "presenter" });
  const ann = await join(url, { voter: "ann" });

  const poll = { id: "next", slide: 1, question: "Next?", options: ["Rust", "Go"], blind: true };
  presenter.say({ type: "define", polls: [poll] });
  presenter.say({ type: "open", id: poll.id });
  await after(120);
  ann.say({ type: "vote", id: poll.id, option: 0 });
  await after(120);
  assert.equal(pollAt(ann, 0).votes, null);
  assert.equal(pollAt(ann, 0).blind, true);
  assert.equal(pollAt(ann, 0).total, 1);
  assert.deepEqual(pollAt(presenter, 0).votes, [1, 0]);

  presenter.say({ type: "close", id: poll.id });
  await after(120);
  assert.deepEqual(pollAt(ann, 0).votes, [1, 0]);

  presenter.close();
  ann.close();
  http.close();
});

test("an answer can change while voting is open, also after moderation, but not after closing", async () => {
  const { http, url } = await serve();
  const presenter = await join(url, { role: "presenter" });
  const ann = await join(url, { voter: "ann" });
  const bob = await join(url, { voter: "bob" });
  const words = (peer: Peer) => pollAt(peer, 1).words;

  const choice = { id: "c", slide: 1, question: "Which?", options: ["a", "b"] };
  const cloud = { id: "w", slide: 1, question: "Word?" };
  presenter.say({ type: "define", polls: [choice, cloud] });
  presenter.say({ type: "open", id: choice.id });
  presenter.say({ type: "open", id: cloud.id });
  await after(120);

  ann.say({ type: "vote", id: choice.id, option: 0 });
  ann.say({ type: "vote", id: choice.id, option: 1 });
  ann.say({ type: "word", id: cloud.id, text: "teh" });
  ann.say({ type: "word", id: cloud.id, text: "the" });
  bob.say({ type: "word", id: cloud.id, text: "the" });
  await after(120);
  assert.deepEqual(pollAt(presenter, 0).votes, [0, 1]);
  assert.equal(pollAt(presenter, 0).total, 1);
  assert.deepEqual(words(presenter), [["the", 2]]);

  bob.say({ type: "word", id: cloud.id, text: "rude" });
  await after(120);
  presenter.say({ type: "remove", id: cloud.id, word: "rude" });
  await after(120);
  bob.say({ type: "word", id: cloud.id, text: "rude" }); // removed: stays out
  await after(120);
  assert.deepEqual(words(presenter), [["the", 1]]);
  bob.say({ type: "word", id: cloud.id, text: "nice" }); // a second try
  presenter.say({ type: "close", id: choice.id });
  await after(120);
  ann.say({ type: "vote", id: choice.id, option: 0 }); // closed
  await after(120);
  assert.deepEqual(words(presenter), [
    ["the", 1],
    ["nice", 1],
  ]);
  assert.equal(pollAt(presenter, 1).total, 2);
  assert.deepEqual(pollAt(presenter, 0).votes, [0, 1]);

  for (const peer of [presenter, ann, bob]) {
    peer.close();
  }
  http.close();
});

test("presenters prove themselves on the socket address, and only they may send big messages", async () => {
  const { http, url } = await serve({ token: "secret" });
  const presenter = await join(url, { role: "presenter", token: "secret" });
  const wrong = await join(url, { role: "presenter", token: "nope" });
  const missing = await join(url, { role: "presenter" });
  const screen = await join(url, { role: "display" });
  screen.say({ type: "hello", role: "presenter" }); // a plain socket asking to present
  await after(120);
  assert.equal(presenter.denied, false);
  assert.ok(wrong.denied && missing.denied && screen.denied);

  const define = (n: number) => ({
    type: "define" as const,
    polls: Array.from({ length: n }, (_, i) => ({
      id: `p${i}`,
      slide: 1,
      question: "q".repeat(2000),
    })),
  });
  presenter.say(define(50)); // about 100 kB
  const phone = await join(url, { voter: "ann" });
  phone.say(define(9)); // about 18 kB
  assert.equal(await phone.closed, 1009);
  wrong.say(define(9)); // a wrong token gets a phone's cap
  assert.equal(await wrong.closed, 1009);
  await after(120);
  assert.equal(seen(presenter).polls.length, 50, "the presenter's 100 kB message went through");
  for (const peer of [presenter, wrong, missing, screen, phone]) {
    peer.close();
  }
  http.close();
});

test("without a server token, a socket opened as presenter may present", async () => {
  const { http, url } = await serve();
  const presenter = await join(url, { role: "presenter" });
  await after(120);
  assert.equal(presenter.denied, false);
  presenter.close();
  http.close();
});

test("without a server token, nobody's slide state reaches the screens, not even late ones", async () => {
  const { http, url } = await serve();
  const presenter = await join(url, { role: "presenter" });
  const screen = await join(url, { role: "display" });
  presenter.say({ type: "sync", channel: "shared", data: { page: 4 } });
  presenter.say({ type: "sync", channel: "drawings", data: { "4": "<image/>" } });
  await after(120);
  assert.equal(screen.sync.length, 0);

  const late = await join(url, { role: "display" });
  await after(120);
  assert.equal(late.sync.length, 0);
  for (const peer of [presenter, screen, late]) {
    peer.close();
  }
  http.close();
});

test("the presenter's slide state reaches every screen and only screens, also late ones", async () => {
  const { http, url } = await serve({ token: "secret" });
  const presenter = await join(url, { role: "presenter", token: "secret" });
  const screen = await join(url, { role: "display" });
  const phone = await join(url, { voter: "ann" });
  screen.say({ type: "sync", channel: "shared", data: { page: 9 } }); // not the presenter
  phone.say({ type: "sync", channel: "shared", data: { page: 9 } });
  presenter.say({ type: "sync", channel: "shared", data: { page: 3, clicks: 1, cursor: null } });
  presenter.say({ type: "sync", channel: "drawings", data: { "3": "<a/>", "4": "<b/>" } });
  presenter.say({ type: "sync", channel: "drawings", data: { "4": "" } });
  const big = "x".repeat(100 * 1024);
  presenter.say({ type: "sync", channel: "drawings", data: { "5": big } });
  await after(120);
  assert.equal(screen.sync.length, 4);
  assert.deepEqual(screen.sync[0]?.data, { page: 3, clicks: 1, cursor: null });
  assert.equal(phone.sync.length, 0, "phones don't get slide state");
  assert.equal(presenter.sync.length, 0);

  const late = await join(url, { role: "display" });
  await after(120);
  const byChannel = Object.fromEntries(late.sync.map((m) => [m.channel, m.data]));
  assert.deepEqual(byChannel.shared, { page: 3, clicks: 1, cursor: null });
  assert.deepEqual(byChannel.drawings, { "3": "<a/>", "4": "", "5": big });
  for (const peer of [presenter, screen, phone, late]) {
    peer.close();
  }
  http.close();
});

test("a new presenter tab wipes the old tab's drawings from the screens, also from late ones", async () => {
  const { http, url } = await serve({ token: "secret" });
  const presenter = await join(url, { role: "presenter", token: "secret" });
  const screen = await join(url, { role: "display" });
  presenter.say({ type: "sync", channel: "drawings", data: { "3": "<a/>", "4": "<b/>" } });
  await after(120);
  const reloaded = await join(url, { role: "presenter", token: "secret" });
  await after(120);
  assert.equal(screen.sync.length, 2);
  assert.deepEqual(screen.sync[1]?.data, { "3": "", "4": "" });

  const late = await join(url, { role: "display" });
  await after(120);
  assert.deepEqual(
    late.sync,
    [{ type: "sync", channel: "drawings", data: { "3": "", "4": "" } }],
    "a screen that joins later, or was offline during the wipe, drops its stale strokes",
  );
  for (const peer of [presenter, screen, reloaded, late]) {
    peer.close();
  }
  http.close();
});

test("decks sharing a server keep apart, and each run of a deck keeps its own results", async () => {
  const { http, url } = await serve();
  const poll = { id: "q", slide: 1, question: "Same id in both decks?", options: ["y", "n"] };
  const give = async (deck: string, run: string, option: number) => {
    const presenter = await join(url, { role: "presenter", deck, run });
    const phone = await join(url, { voter: `${deck}-${run}`, deck });
    presenter.say({ type: "define", polls: [poll] });
    presenter.say({ type: "slide", slide: 1, ids: [poll.id], reactions: [] });
    presenter.say({ type: "open", id: poll.id });
    await after(120);
    phone.say({ type: "vote", id: poll.id, option });
    await after(120);
    return { presenter, phone };
  };

  const a = await give("a", "monday", 0);
  const b = await give("b", "monday", 1);
  assert.deepEqual(pollAt(a.phone, 0).votes, [1, 0], "deck b's vote stayed in deck b");
  assert.deepEqual(pollAt(b.phone, 0).votes, [0, 1]);
  assert.equal(seen(a.phone).audience, 1);

  const again = await give("a", "tuesday", 1);
  assert.deepEqual(pollAt(again.phone, 0).votes, [0, 1], "a new run starts empty");
  assert.deepEqual(pollAt(a.phone, 0).votes, [0, 1], "and the room follows it");

  const back = await join(url, { role: "presenter", deck: "a", run: "monday" });
  await after(120);
  assert.deepEqual(pollAt(back, 0).votes, [1, 0], "monday's results are still there");

  for (const peer of [a, b, again].flatMap((it) => [it.presenter, it.phone]).concat(back)) {
    peer.close();
  }
  http.close();
});

test("the presenter's slide state stays in its own deck", async () => {
  const { http, url } = await serve({ token: "secret" });
  const presenter = await join(url, { role: "presenter", token: "secret", deck: "a" });
  const screen = await join(url, { role: "display", deck: "a" });
  const other = await join(url, { role: "display", deck: "b" });
  presenter.say({ type: "sync", channel: "shared", data: { page: 2 } });
  await after(120);
  const late = await join(url, { role: "display", deck: "b" });
  await after(120);
  assert.equal(screen.sync.length, 1);
  assert.equal(other.sync.length + late.sync.length, 0);
  for (const peer of [presenter, screen, other, late]) {
    peer.close();
  }
  http.close();
});

test("a data file carries answers across a restart, and a reset archives them", async () => {
  const dataFile = joinPath(mkdtempSync(joinPath(tmpdir(), "polls-")), "polls.json");
  const poll = { id: "q", slide: 1, question: "Which?", options: ["a", "b"] };

  const first = await serve({ dataFile });
  const presenter = await join(first.url, { role: "presenter", deck: "d", run: "r" });
  const ann = await join(first.url, { voter: "ann", deck: "d" });
  presenter.say({ type: "define", polls: [poll] });
  presenter.say({ type: "open", id: poll.id });
  await after(120);
  ann.say({ type: "vote", id: poll.id, option: 0 });
  await after(120);
  const round = pollAt(ann, 0).round;
  first.polls.flush();
  presenter.close();
  ann.close();
  first.http.close();

  const second = await serve({ dataFile });
  const back = await join(second.url, { role: "presenter", deck: "d", run: "r" });
  const annAgain = await join(second.url, { voter: "ann", deck: "d" });
  await after(120);
  assert.equal(pollAt(back, 0).round, round, "the round survives, so phones stay in step");
  assert.equal(pollAt(back, 0).state, "open");
  annAgain.say({ type: "vote", id: poll.id, option: 1 });
  await after(120);
  assert.deepEqual(pollAt(back, 0).votes, [0, 1], "ann changed her answer, not voted twice");

  back.say({ type: "reset", id: poll.id });
  await after(120);
  second.polls.flush();
  const saved = JSON.parse(readFileSync(dataFile, "utf8"));
  const [[deck, { run, runs }]] = saved.decks;
  assert.equal(deck, "d");
  assert.equal(run, "r");
  const [savedPoll] = runs[0][1].polls;
  assert.deepEqual(savedPoll.votes, [0, 0]);
  assert.deepEqual(savedPoll.history, [
    {
      round,
      question: "Which?",
      options: ["a", "b"],
      correct: null,
      total: 1,
      votes: [0, 1],
      words: [],
    },
  ]);
  back.close();
  annAgain.close();
  second.http.close();

  writeFileSync(dataFile, '{"version": 1, "decks": "oops"}');
  assert.throws(() => attachPolls(createServer(), { dataFile }), /not a poll results file/);
});

test("a data file that cannot be written does not stop the server, and is written once it can be", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const dir = joinPath(mkdtempSync(joinPath(tmpdir(), "polls-")), "missing");
  const dataFile = joinPath(dir, "polls.json");
  const { http, url, polls } = await serve({ dataFile });
  const presenter = await join(url, { role: "presenter", deck: "d" });
  await after(120);
  polls.flush();
  assert.equal(logged.mock.callCount(), 1, "said once, not on every try");

  mkdirSync(dir);
  polls.flush();
  assert.equal(JSON.parse(readFileSync(dataFile, "utf8")).decks[0][0], "d");
  presenter.close();
  http.close();
});
