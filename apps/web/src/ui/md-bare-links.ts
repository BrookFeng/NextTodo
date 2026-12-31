// Links written bare in Markdown (docs/ui.md#其他): web addresses, `www.…` too, and those to other apps, `siyuan://blocks/1`. In place of
// GitHub's web addresses, which go on to the next space, where Chinese has none: `见 https://a.cn/b，下一项` would be one link to its end. Mail
// addresses are GitHub's still. Read as the source is, not in the text after: what looks like Markdown or a web address inside one
// (`things:///add?url=https://…`) is part of it.

/** Of micromark's tokenizer, what is needed here. */
type Code = number | null;
type State = (code: Code) => State | undefined;
type Token = { type: string; _balanced?: boolean; _unlabelled?: true };
interface Effects {
  enter(type: string): void;
  exit(type: string): void;
  consume(code: Code): void;
  check(construct: Construct, ok: State, nok: State): State;
}
interface Construct {
  tokenize(this: { events: [string, Token, unknown][]; previous: Code }, effects: Effects, ok: State, nok: State): State;
  previous?(code: Code): boolean;
  partial?: boolean;
  add?: "after";
}

/** Whether `code` is a character of `set`; line endings and the end of the text are of none. */
const among = (set: RegExp, code: Code) => code !== null && code >= 0 && set.test(String.fromCodePoint(code));

const LETTER = /[a-z]/i;
const WORD = /[a-z0-9]/i;
const SCHEME = /[a-z0-9+.-]/i;
/** What no link has in it: spaces, quotes, and Chinese punctuation. `'` one may: `encodeURIComponent` leaves it. */
const OUTSIDE = /[\s\p{Cc}<>"`“”‘’…—\u3001-\u303f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65]/u;
/** What ends a sentence, or the emphasis a link is in, rather than the link when nothing follows. */
const TRAILING = /[!'*,.:;?_~\]]/;

const ends = (code: Code) => code === null || code < 0 || among(OUTSIDE, code);

/** Whether a bracket before is still open: in `[words](address)` the words are no link of their own. Looked for back to where there was none
 * the last time, for a paragraph of links not to be read over again at each. */
function labelled(events: [string, Token, unknown][]) {
  for (let i = events.length - 1; i >= 0; i--) {
    const t = events[i][1];
    if (t._unlabelled) break;
    if ((t.type === "labelLink" || t.type === "labelImage") && !t._balanced) return true;
  }
  if (events.length) events.at(-1)![1]._unlabelled = true;
  return false;
}

/** Punctuation the link ends before, a bracket closing one before the link too; `open` are those opened in it. */
const trail = (open: number): Construct => ({
  partial: true,
  tokenize(effects, ok, nok) {
    const inside: State = (code) => {
      if (ends(code) || (among(/\)/, code) && !open)) return ok(code);
      if (!among(TRAILING, code)) return nok(code);
      effects.consume(code);
      return inside;
    };
    return (code) => {
      effects.enter("trail");
      effects.consume(code);
      return inside;
    };
  },
});

/** Reads `text`, whatever its case, then goes on to `next`. */
const reads = (effects: Effects, text: string, next: State, nok: State): State => {
  const at =
    (i: number): State =>
    (code) => {
      if (i === text.length) return next(code);
      if (code === null || code < 0 || String.fromCodePoint(code).toLowerCase() !== text[i]) return nok(code);
      effects.consume(code);
      return at(i + 1);
    };
  return at(0);
};

/** Reads a scheme that is `which`, of `most` characters, and its `://`. */
const schemed =
  (which: RegExp, most: number) =>
  (effects: Effects, next: State, nok: State): State => {
    let scheme = "";
    const inside: State = (code) => {
      if (among(SCHEME, code) && scheme.length < most) {
        scheme += String.fromCodePoint(code!);
        effects.consume(code);
        return inside;
      }
      return which.test(scheme) ? reads(effects, "://", next, nok)(code) : nok(code);
    };
    return inside;
  };

/** Links that `head` reads the beginning of, after what `previous` says, going on with one `first`: as a token of GitHub's own, which
 * remark-gfm makes links of. */
const links = (token: "literalAutolinkHttp" | "literalAutolinkWww", previous: (code: Code) => boolean, head: (effects: Effects, next: State, nok: State) => State, first: RegExp): Construct => ({
  previous,
  add: "after",
  tokenize(effects, ok, nok) {
    const { events, previous: before } = this;
    let open = 0;
    // Whether the punctuation being read is known to have more of the link after it: looked for once a run.
    let followed = false;
    // `siyuan://` alone, with words after it, is talked about.
    const begin: State = (code) => (ends(code) || code! > 127 || !among(first, code) || labelled(events) ? nok(code) : inside(code));
    const inside: State = (code) => {
      if (ends(code) || (among(/\)/, code) && !open)) return done(code);
      if (!among(TRAILING, code)) {
        followed = false;
        return take(code);
      }
      return followed ? take(code) : effects.check(trail(open), done, goOn)(code);
    };
    const goOn: State = (code) => {
      followed = true;
      return take(code);
    };
    const take: State = (code) => {
      if (among(/\(/, code)) open++;
      if (among(/\)/, code)) open--;
      effects.consume(code);
      return inside;
    };
    const done: State = (code) => {
      effects.exit(token);
      effects.exit("literalAutolink");
      return ok(code);
    };
    const read = head(effects, begin, nok);
    return (code) => {
      // Tried too where another construct of the same letter may begin.
      if (!previous(before)) return nok(code);
      effects.enter("literalAutolink");
      effects.enter(token);
      return read(code);
    };
  },
});

const web = links("literalAutolinkHttp", (code) => !among(LETTER, code), schemed(/^https?$/i, 5), WORD);
const www = links("literalAutolinkWww", (code) => !among(WORD, code), (effects, next, nok) => reads(effects, "www.", next, nok), WORD);
/** Those to other apps; a single letter is a drive, and a word run into `https` no scheme. */
const app = links("literalAutolinkHttp", (code) => !among(SCHEME, code), schemed(/^(?![a-z0-9]*https?$)[a-z][a-z0-9+.-]+$/i, Infinity), /[^!'*,.:;?_~\])]/);

const at = (letters: string, constructs: Construct[]) => Object.fromEntries([...letters].map((c) => [c.charCodeAt(0), constructs]));
const extension = {
  text: { ...at("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz", [app]), ...at("Hh", [web, app]), ...at("Ww", [www, app]) },
  disable: { null: ["protocolAutolink", "wwwAutolink"] },
};

/** After remark-gfm, whose extensions it adds to: these are tried after its mail addresses. */
export function bareLinks(this: { data(): object }) {
  const data = this.data() as { micromarkExtensions?: unknown[] };
  (data.micromarkExtensions ??= []).push(extension);
}
