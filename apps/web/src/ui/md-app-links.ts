// Links to other apps written bare in Markdown, `siyuan://blocks/1`, as GitHub's has web addresses
// (docs/ui.md#其他). Read as the source is, not in the text after: what looks like Markdown or a web address
// inside one (`things:///add?url=https://…`) is part of it.

/** Of micromark's tokenizer, what is needed here. */
type Code = number | null;
type State = (code: Code) => State | undefined;
type Token = { type: string; _balanced?: boolean };
interface Effects {
  enter(type: string): void;
  exit(type: string): void;
  consume(code: Code): void;
  check(construct: Construct, ok: State, nok: State): State;
}
interface Construct {
  tokenize(this: { events: [string, Token, unknown][] }, effects: Effects, ok: State, nok: State): State;
  previous?(code: Code): boolean;
  partial?: boolean;
}

/** Whether `code` is a character of `set`; line endings and the end of the text are of none. */
const among = (set: RegExp, code: Code) => code !== null && code >= 0 && set.test(String.fromCodePoint(code));

const SCHEME = /[a-z0-9+.-]/i;
/** Web addresses are GitHub's to find; a single letter is a drive. */
const APP = /^(?!https?$)[a-z][a-z0-9+.-]+$/i;
/** What no link has in it: spaces, quotes, and Chinese punctuation. `'` one may: `encodeURIComponent` leaves it. */
const OUTSIDE = /[\s\p{Cc}<>"`“”‘’…—\u3001-\u303f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65]/u;
/** What ends a sentence, or the emphasis a link is in, rather than the link when nothing follows. */
const TRAILING = /[!'*,.:;?_~\]]/;

const ends = (code: Code) => code === null || code < 0 || among(OUTSIDE, code);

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

const appLink: Construct = {
  previous: (code) => !among(SCHEME, code),
  tokenize(effects, ok, nok) {
    const { events } = this;
    let scheme = "";
    let open = 0;
    // Whether the punctuation being read is known to have more of the link after it: looked for once a run.
    let followed = false;
    const start: State = (code) => {
      // The tokens of GitHub's own, which remark-gfm makes links of.
      effects.enter("literalAutolink");
      effects.enter("literalAutolinkHttp");
      return inScheme(code);
    };
    const inScheme: State = (code) => {
      if (among(SCHEME, code)) {
        scheme += String.fromCodePoint(code!);
        effects.consume(code);
        return inScheme;
      }
      if (!among(/:/, code) || !APP.test(scheme)) return nok(code);
      effects.consume(code);
      return slash(() => slash(() => first));
    };
    const slash =
      (next: () => State): State =>
      (code) => {
        if (!among(/\//, code)) return nok(code);
        effects.consume(code);
        return next();
      };
    // `siyuan://` alone, with words after it, is talked about.
    const first: State = (code) => (ends(code) || code! > 127 || among(/\)/, code) || among(TRAILING, code) || labelled() ? nok(code) : inside(code));
    // In `[words](address)` the words are no link of their own.
    const labelled = () => events.some(([, t]) => (t.type === "labelLink" || t.type === "labelImage") && !t._balanced);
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
      effects.exit("literalAutolinkHttp");
      effects.exit("literalAutolink");
      return ok(code);
    };
    return start;
  },
};

const LETTERS = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"];
const extension = { text: Object.fromEntries(LETTERS.map((c) => [c.charCodeAt(0), appLink])) };

/** After remark-gfm, whose extensions it adds to: the last added is tried first. */
export function appLinks(this: { data(): object }) {
  const data = this.data() as { micromarkExtensions?: unknown[] };
  (data.micromarkExtensions ??= []).push(extension);
}
