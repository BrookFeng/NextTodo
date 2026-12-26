import { describe, expect, test } from "vitest";
import type { Task } from "../api/types/Task";
import { Board } from "./board";
import { emptySnapshot } from "./data";
import { foldable, movesAmong } from "./folds";

const ME = "019a4b2c-0000-7000-8000-0000000000ee";
const [FOLDER, OTHER] = ["00000000-0000-7000-8000-000000000f00", "00000000-0000-7000-8000-000000000f01"];
const id = (name: string) => `00000000-0000-7000-8000-${name.charCodeAt(0).toString().padStart(12, "0")}`;

/** Tasks named by a letter each, in this order by hand: `done` ended, `other` in another folder; and dependencies, "ab" for b after a. */
function board(names: string, deps: string[], { done = "", other = "" } = {}): Board {
  const tasks = [...names].map((name, i): Task => ({
    id: id(name), number: i + 1, folder_id: other.includes(name) ? OTHER : FOLDER, title: name, description: "", done_at: done.includes(name) ? 1 : null, dropped: false,
    start: null, due: null, sort_key: `a${i}`, created_at: 0, updated_at: 0, assignees: [], created_by: ME, updated_by: ME, created_via: null, updated_via: null,
  }));
  const folders = [FOLDER, OTHER].map((f, i) => ({ id: f, parent_id: null, name: `f${i}`, sort_key: `a${i}`, color: null, icon: null, description: "", created_at: 0, updated_at: 0 }));
  return new Board({ ...emptySnapshot(), folders, tasks, dependencies: deps.map(([b, a]) => ({ before: id(b), after: id(a), created_at: 0 })) }, { today: "2026-11-12" }, ME);
}

const listed = (b: Board) => b.order(b.contents(FOLDER), (t) => t.done_at === null);
const titles = (tasks: Task[]) => tasks.map((t) => t.title).join("");
const folds = (b: Board, folded: string[] = []) => foldable(b, listed(b), new Set(folded.map(id))).map(({ next, rest }) => [titles(next), titles(rest)]);

describe("a folder's chains fold up to what comes next", () => {
  test("of a string of steps, the first not done, those done before it folding too", () => {
    expect(folds(board("abcdx", ["ab", "bc", "cd"]))).toEqual([["a", "bcd"]]);
    expect(folds(board("abcd", ["ab", "bc", "cd"], { done: "ab" }))).toEqual([["c", "abd"]]);
  });

  test("of several that lead to one, all that can be done", () => {
    expect(folds(board("abcd", ["ad", "bd", "cd"]))).toEqual([["abc", "d"]]);
  });

  test("one waiting for one listed through a task elsewhere is not next", () => {
    expect(folds(board("abcxd", ["ab", "bx", "xc", "cd"], { other: "x" }))).toEqual([["a", "bcd"]]);
  });

  test("a short chain has nothing worth folding, but stays folded as its steps are done", () => {
    const short = board("abc", ["ab", "bc"]);
    expect(folds(short)).toEqual([]);
    expect(folds(short, ["a"])).toEqual([["a", "bc"]]);
  });

  test("one all done, or with nothing to fold, doesn't fold", () => {
    expect(folds(board("abcde", ["ab", "bc", "cd"], { done: "abcd" }))).toEqual([]);
  });
});

test("with chains folded up, a task moves among the rows left as in the whole list", () => {
  // a (done) → b → c → d, folded up to b, then x and y.
  const b = board("abcdxy", ["ab", "bc", "cd"], { done: "a" });
  const [list, shown] = [listed(b), listed(b).filter((t) => "bxy".includes(t.title))];
  const places = (from: number) => movesAmong(b, list, shown, from).to.map((m) => [m.at, m.rows().map((i) => shown[i].title).join("")]);
  expect(places(1)).toEqual([[0, "xby"], [1, "bxy"], [2, "byx"]]);
  // After a, which is out of sight, it goes with it.
  expect(places(0)).toEqual([[0, "bxy"], [1, "xby"], [2, "xyb"]]);
});
