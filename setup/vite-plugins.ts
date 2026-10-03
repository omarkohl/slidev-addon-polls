/**
 * Puts the poll backend on Slidev's own dev server: same port, same tunnel, and the
 * presenter password is whatever was passed to `slidev --remote=<password>`. Also serves
 * the voting page, and ships it with `slidev build`.
 *
 * @author Claude
 * @author Denis Zhidkikh
 */
import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import type { ResolvedSlidevOptions } from "@slidev/types";
import type { Plugin } from "vite";
import { label, type PollSettings } from "../protocol.ts";
import { attachPolls } from "../server/polls.ts";

const votePage = new URL("../dist/vote.html", import.meta.url);
const DECK_META = '<meta name="poll-deck" content="">';

const escapeHtml = (text: string) =>
  text.replace(/[&<>"]/g, (c) => `&${{ "&": "amp", "<": "lt", ">": "gt", '"': "quot" }[c]};`);

/** The deck's `polls:` headmatter. */
const settingsOf = (options: ResolvedSlidevOptions) =>
  (options.data.config as { polls?: PollSettings }).polls;

/**
 * Read afresh every time, so rebuilding the page shows up without restarting Slidev.
 * The deck's `polls.deck` is put in, so the phones join this deck's room. A deck that sets
 * `polls.showSlides` gets its aspect ratio on `<html>`, which tells the page to embed the
 * slides.
 */
function votePageHtml(options: ResolvedSlidevOptions): string {
  let html: string;
  try {
    html = readFileSync(votePage, "utf8");
  } catch {
    throw new Error("slidev-addon-polls: dist/vote.html is missing — run `npm run build`");
  }
  const settings = settingsOf(options);
  const deck = label(settings?.deck);
  if (deck !== undefined) {
    // A function, so a `$` in the name is not read as a replacement pattern.
    html = html.replace(DECK_META, () => `<meta name="poll-deck" content="${escapeHtml(deck)}">`);
  }
  if (!settings?.showSlides) {
    return html;
  }
  return html.replace("<html", `<html data-slides="${options.data.config.aspectRatio}"`);
}

/** Whether a request's path names `file`, or the temporary file it is written through. */
function asksFor(url: string | undefined, file: string): boolean {
  const name = basename(file).toLowerCase();
  let path: string;
  try {
    path = decodeURIComponent(url?.split("?")[0] ?? "").toLowerCase();
  } catch {
    return false; // malformed: Vite refuses it too
  }
  return path.split(/[\\/]/).some((part) => part === name || part === `${name}.tmp`);
}

export default (options: ResolvedSlidevOptions): Plugin => ({
  name: "slidev-addon-polls",

  configureServer(server) {
    if (!server.httpServer) {
      return;
    }
    const dataFile = label(settingsOf(options)?.dataFile);
    const polls = attachPolls(server.httpServer, {
      token: options.remote || undefined,
      joinUrl: () => {
        const lan = server.resolvedUrls?.network[0];
        return lan && `${lan}vote`;
      },
      dataFile: dataFile && resolve(options.userRoot, dataFile),
    });
    // Slidev quits with `process.exit()` (q, Ctrl+C) and restarts on config changes by
    // closing this server: write the last second's answers either way.
    const flush = () => polls.flush();
    process.on("exit", flush);
    server.httpServer.on("close", () => {
      flush();
      process.off("exit", flush);
    });
    server.middlewares.use((req, res, next) => {
      // Vite serves every file next to the deck, and this one holds answer keys and voter ids.
      if (dataFile && asksFor(req.url, dataFile)) {
        res.writeHead(403).end();
        return;
      }
      if (polls.serveResults(req, res)) {
        return;
      }
      if (!/\/vote\/?$/.test(req.url?.split("?")[0] ?? "")) {
        return next();
      }
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(votePageHtml(options));
    });
  },

  // `slidev build`: ship the voting page too. As vote/index.html, so that every static
  // host serves it at /vote.
  generateBundle() {
    this.emitFile({ type: "asset", fileName: "vote/index.html", source: votePageHtml(options) });
  },
});
