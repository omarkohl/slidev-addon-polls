/**
 * The deck's side of the poll protocol: one WebSocket per browser tab, shared by every
 * `<Poll>` on every slide, plus the reactive state they all render from.
 *
 * Only the presenter's screen commands the server. Every other view — the slide view, the
 * next-slide preview, a second laptop — connects as a `display` and only listens.
 *
 * @author Claude
 * @author Denis Zhidkikh
 */
import { reactive } from "vue";
import configs from "#slidev/configs";
import {
  type ClientMessage,
  label,
  type PollDef,
  type PollSettings,
  type PollView,
  parseServerMessage,
  type Tally,
} from "./protocol.ts";
import { createSlideSync } from "./sync.ts";

/** Milliseconds before a lost or refused connection is tried again. */
const RETRY_MS = 2000;

/** The deck's `polls:` headmatter. */
export const settings: PollSettings = (configs as { polls?: PollSettings }).polls ?? {};

/**
 * Whether this deck is the copy embedded in a phone's voting page: a frame whose parent is
 * that page, marked with `data-slides`. A QR code there would only point at itself.
 */
export const onVotingPage = (() => {
  try {
    return window.parent !== window && "slides" in window.parent.document.documentElement.dataset;
  } catch {
    return false; // a cross-origin parent throws, and is not our page
  }
})();

/**
 * The presenter password, from the first place that has one: the `?password=` of the
 * address Slidev's remote-control link opens (kept for reloads, since Slidev may drop it
 * from the address), then the dev server's `--remote` value.
 */
function presenterToken(): string | undefined {
  // With `routerMode: hash` the query sits inside the hash: `#/presenter/1?password=…`.
  const query = location.hash.includes("?") ? location.hash.split("?")[1] : location.search;
  const fromAddress = new URLSearchParams(query).get("password");
  const remote = typeof configs.remote === "string" ? configs.remote : undefined;
  try {
    if (fromAddress) {
      sessionStorage.setItem("poll-token", fromAddress);
    }
    return sessionStorage.getItem("poll-token") ?? remote;
  } catch {
    // Storage can throw (private mode, blocked cookies); the address still counts.
    return fromAddress ?? remote;
  }
}

const token = presenterToken();

/** A poll this deck declares, and how many copies of it are on screen right now. */
interface MountedPoll {
  def: PollDef;
  onScreen: number;
  /** The definitions of the `<Poll>`s with this id that are mounted right now. */
  live: PollDef[];
}

/** What the deck knows about the poll server. Every component renders from this. */
export interface PollsState {
  /** Whether the poll server has answered this tab. */
  connected: boolean;
  /** Whether it refused this tab as a presenter (wrong `slidev --remote=<password>`). */
  denied: boolean;
  /** Phones connected right now. */
  audience: number;
  /** Where the phones should go to vote; empty until the server names an address. */
  joinUrl: string;
  /** Every poll the server knows, by id. */
  byId: Record<string, PollView>;
  /** Reactions on the presenter's current slide so far, e.g. `{ "👍": 12 }`. */
  tally: Tally;
  /** The latest burst, for the emoji that float up the side of the slide. A fresh object
   * every time, so a watcher fires even when the same emoji arrives twice. */
  burst: Tally;
}

/**
 * The deck's connection to the poll server. There is one of these per tab, exported below
 * as {@link polls}; the components never build their own.
 */
class PollsClient {
  /** Reactive, and the only part of this class the components touch. */
  readonly state: PollsState = reactive<PollsState>({
    connected: false,
    denied: false,
    audience: 0,
    joinUrl: "",
    byId: {},
    tally: {},
    burst: {},
  });

  #socket: WebSocket | undefined;
  /** Every `<Poll>` this deck has set up, by id. Polls are never forgotten, only hidden. */
  #polls = new Map<string, MountedPoll>();
  #presenter = false;
  #slide = 0;
  #reactions: string[] = [];
  #cooldown: number | undefined;
  #announcing = false;
  /** Earliest time another connection attempt may be made, so failures don't spin. */
  #nextAttempt = 0;

  /** Whether this tab is the presenter's. */
  get presenter(): boolean {
    return this.#presenter;
  }

  /**
   * Says one thing to the server, opening the connection first if it is not up. Nothing is
   * queued while it opens: {@link #greet} tells the server everything again anyway.
   */
  send(msg: ClientMessage): void {
    if (this.#socket?.readyState === WebSocket.OPEN) {
      this.#socket.send(JSON.stringify(msg));
    } else {
      this.#connect();
    }
  }

  /** Called by global-bottom.vue whenever the mode, the slide or its reactions change. */
  sync(presenter: boolean, slide: number, reactions: string[], cooldown?: number): void {
    const roleChanged = presenter !== this.#presenter;
    this.#presenter = presenter;
    this.#slide = slide;
    this.#reactions = reactions;
    this.#cooldown = cooldown;
    // A display has nothing to announce, so it greets the server to get itself a socket.
    if (roleChanged && this.#socket) {
      this.#reconnect();
    } else if (!this.#socket) {
      this.#greet();
    } else {
      this.#announce();
    }
  }

  /**
   * Called by each `<Poll>` as it is set up; only a presenter's definitions are sent on.
   * Returns the function to call when it is unmounted.
   */
  define(def: PollDef): () => void {
    let mounted = this.#polls.get(def.id);
    if (mounted) {
      mounted.def = def;
    } else {
      mounted = { def, onScreen: 0, live: [] };
      this.#polls.set(def.id, mounted);
    }
    // Two polls may share an id to share their answers, but not with different questions:
    // each would redefine the other, and a change in the number of options wipes the votes.
    const content = (d: PollDef) => JSON.stringify([d.question, d.options, d.correct]);
    const other = mounted.live.find((d) => content(d) !== content(def));
    if (other) {
      console.warn(
        `[slidev-addon-polls] Two different polls share the id "${def.id}" (slides ${other.slide} and ${def.slide}). Give each its own id.`,
      );
    }
    const live = mounted.live;
    live.push(def);
    this.#announce();
    return () => live.splice(live.indexOf(def), 1);
  }

  /**
   * A poll has come on screen, so the phones should show it. Returns the function to call
   * when it leaves again (slide unmounted, or a `<PollSet>` moved on to its next question).
   */
  show(id: string): () => void {
    const mounted = this.#polls.get(id);
    if (!mounted) {
      return () => {};
    }
    mounted.onScreen++;
    this.#announce();
    return () => {
      mounted.onScreen--;
      this.#announce();
    };
  }

  #connect(): void {
    const now = Date.now();
    if (this.#socket && this.#socket.readyState !== WebSocket.CLOSED) {
      return;
    }
    if (now < this.#nextAttempt) {
      return;
    }
    this.#nextAttempt = now + RETRY_MS;
    const url = new URL(`${import.meta.env.BASE_URL}polls`, location.href.replace(/^http/, "ws"));
    if (this.#presenter) {
      url.searchParams.set("presenter", "");
      if (token) {
        url.searchParams.set("token", token);
      }
    }
    const socket = new WebSocket(url);
    this.#socket = socket;
    socket.onopen = () => this.#greet();
    socket.onmessage = (event: MessageEvent<string>) => this.#receive(event.data);
    socket.onclose = () => {
      this.state.connected = false;
      setTimeout(() => this.#connect(), RETRY_MS);
    };
  }

  /** The server decides who may present when the socket opens, so a new role needs a new socket. */
  #reconnect(): void {
    if (this.#socket) {
      this.#socket.onclose = null;
      this.#socket.close();
    }
    this.#socket = undefined;
    this.#nextAttempt = 0;
    this.state.denied = false;
    this.#connect();
  }

  /** First thing said on a new socket: who we are, then what our screen shows. */
  #greet(): void {
    this.send({
      type: "hello",
      role: this.#presenter ? "presenter" : "display",
      deck: label(settings.deck),
      run: label(settings.run),
    });
    if (this.#presenter) {
      slideSync?.resend();
    }
    this.#announce();
  }

  /**
   * Tells the phones what this screen shows: the polls the deck declares, which of them are
   * on the presenter's current slide, and the reactions that slide accepts. Queued, so a
   * slide mounting three polls says it once.
   */
  #announce(): void {
    if (this.#announcing || !this.#presenter) {
      return;
    }
    this.#announcing = true;
    queueMicrotask(() => {
      this.#announcing = false;
      const mounted = [...this.#polls.values()];
      const onThisSlide = (poll: MountedPoll) =>
        poll.onScreen > 0 && poll.def.slide === this.#slide;
      this.send({ type: "define", polls: mounted.map((poll) => poll.def) });
      this.send({
        type: "slide",
        slide: this.#slide,
        ids: mounted.filter(onThisSlide).map((poll) => poll.def.id),
        reactions: this.#reactions,
        cooldown: this.#cooldown,
      });
    });
  }

  #receive(data: string): void {
    const msg = parseServerMessage(data);
    if (!msg) {
      return;
    }
    if (msg.type === "denied") {
      this.state.denied = true;
      return;
    }
    if (msg.type === "sync") {
      slideSync?.receive(msg);
      return;
    }
    if (msg.type === "reactions") {
      this.state.tally = msg.tally;
      this.state.burst = msg.burst;
      return;
    }
    this.state.connected = true;
    this.state.audience = msg.audience;
    this.state.joinUrl = msg.joinUrl ?? "";
    this.state.tally = msg.tally;
    this.state.byId = Object.fromEntries(msg.polls.map((poll) => [poll.id, poll]));
  }
}

/** This tab's connection to the poll server. */
export const polls = new PollsClient();

/**
 * Mirrors the presenter's page, clicks and pointer to the other screens. Only in a static
 * build, where Slidev's own sync cannot cross devices; global-bottom.vue registers it.
 */
export const slideSync =
  !__SLIDEV_HAS_SERVER__ && settings.showSlides
    ? createSlideSync({
        send: (msg) => polls.send(msg),
        isPresenter: () => polls.presenter,
        drawings: settings.showDrawings === true,
      })
    : undefined;
