// Words highlighted, `==…==`, and underlined, `<u>…</u>`, in Markdown (docs/ui.md#其他), which has neither: as most editors write
// them. `<u>` is the only raw HTML that is read. The `==` are found in the source, for one written `\==` to be none; then what is
// between two is found in the tree, as is what is between tags.

/** Of micromark's tokenizer and what makes its tokens the tree, what is needed here. */
type Code = number | null;
type State = (code: Code) => State | undefined;
interface Effects {
  enter(type: string): void;
  exit(type: string): void;
  consume(code: Code): void;
}

/** Of the syntax tree. */
type Node = { type: string; value?: string; children?: Node[]; data?: { hName: string }; position?: { start: object; end: object } };

const EQUALS = "equals";

/** Two `=`, no more: a longer row of them is a rule, or part of a drawing. */
const equals = {
  previous: (code: Code) => code !== 61,
  tokenize(effects: Effects, ok: State, nok: State): State {
    const last: State = (code) => {
      if (code !== 61) return nok(code);
      effects.consume(code);
      effects.exit(EQUALS);
      return (after) => (after === 61 ? nok : ok)(after);
    };
    return (code) => {
      effects.enter(EQUALS);
      effects.consume(code);
      return last;
    };
  },
};

const fromMarkdown = {
  enter: {
    [EQUALS](this: { enter(node: Node, token: unknown): void }, token: unknown) {
      this.enter({ type: EQUALS, value: "==" }, token);
    },
  },
  exit: {
    [EQUALS](this: { exit(token: unknown): void }, token: unknown) {
      this.exit(token);
    },
  },
};

/** What each mark shows its words in. */
const SHOWN = { "==": "mark", "<u>": "u" };

/** The mark `node` is, one that starts words, ends them, or either. */
function markOf(node: Node): { mark: keyof typeof SHOWN; opens: boolean; closes: boolean } | null {
  if (node.type === EQUALS) return { mark: "==", opens: true, closes: true };
  if (node.type !== "html" || (node.value !== "<u>" && node.value !== "</u>")) return null;
  return { mark: "<u>", opens: node.value === "<u>", closes: node.value === "</u>" };
}

/** Whether words are right beside a mark: `node` is on its `side`, text at the end of which is no space, or something else. */
const words = (node: Node | undefined, side: "before" | "after") =>
  !!node && node.type !== "break" && (node.type !== "text" || (side === "before" ? /\S$/ : /^\S/).test(node.value!));

/** `nodes`, a paragraph's or what is in one of them, with those between two marks in one. */
function marked(nodes: Node[]): Node[] {
  const out: Node[] = [];
  // The marks open, and where each is in `out`, where it stays as it was written with nothing to close it.
  const open: { mark: string; at: number }[] = [];
  nodes.forEach((node, i) => {
    const m = markOf(node);
    const from = m?.closes && words(nodes[i - 1], "before") ? open.findLastIndex((o) => o.mark === m.mark) : -1;
    if (m && from >= 0) {
      const { at } = open[from];
      open.length = from;
      const [first, ...children] = out.splice(at);
      out.push({ type: "marked", data: { hName: SHOWN[m.mark] }, children, position: { start: first.position!.start, end: node.position!.end } });
      return;
    }
    if (m?.opens && words(nodes[i + 1], "after")) open.push({ mark: m.mark, at: out.length });
    out.push(node.type === EQUALS ? { ...node, type: "text" } : node);
  });
  return out;
}

/** After what else reads the source; before line breaks typed are made nodes. */
export function marks(this: { data(): object }) {
  const data = this.data() as { micromarkExtensions?: unknown[]; fromMarkdownExtensions?: unknown[] };
  (data.micromarkExtensions ??= []).push({ text: { 61: equals } });
  (data.fromMarkdownExtensions ??= []).push(fromMarkdown);
  const within = (node: Node) => {
    if (!node.children) return;
    node.children.forEach(within);
    node.children = marked(node.children);
  };
  return (tree: Node) => void within(tree);
}
