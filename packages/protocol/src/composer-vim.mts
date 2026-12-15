// Vim editing for the prompt, not a terminal or a file editor. The caller owns
// submission, command completion, IME and attachment handling.
export type VimMode = "normal" | "insert" | "replace";
export type Prompt = { text: string; at: number };
type Operator = "d" | "c" | "y";
type Range = { from: number; to: number; lines?: boolean };
type Register = { text: string; lines?: boolean };
type Search = { origin: Prompt; backward: boolean; operator?: Operator };
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const word = /^[\p{L}\p{N}\p{M}_]/u;
const blank = /^\s*$/u;
const countLimit = 999;
const undoLength = 32;
const undoBudget = 700_000;
const clamp = (n: number, end: number) => Math.min(end, Math.max(0, n));

class BufferView {
  readonly boundaries: number[];
  readonly starts: number[];
  readonly text: string;
  constructor(text: string) {
    this.text = text;
    this.boundaries = [
      ...Array.from(graphemes.segment(text), (p) => p.index),
      text.length,
    ];
    this.starts = [0];
    for (const hit of text.matchAll(/\n/g)) this.starts.push(hit.index + 1);
  }
  private index(list: number[], n: number) {
    let low = 0,
      high = list.length;
    while (low + 1 < high) {
      const mid = (low + high) >>> 1;
      if (list[mid] <= n) low = mid;
      else high = mid;
    }
    return low;
  }
  cell(at: number) {
    return this.index(this.boundaries, at);
  }
  line(at: number) {
    return this.index(this.starts, at);
  }
  begin(at: number) {
    return this.starts[this.line(at)];
  }
  end(at: number) {
    return (this.starts[this.line(at) + 1] ?? this.text.length + 1) - 1;
  }
  next(at: number, count = 1) {
    return this.boundaries[
      clamp(this.cell(at) + count, this.boundaries.length - 1)
    ];
  }
  char(at: number) {
    return this.text.slice(at, this.next(at));
  }
  normal(at: number) {
    const start = this.begin(at),
      end = this.end(at);
    return clamp(
      end > start && at >= end
        ? this.next(end, -1)
        : this.boundaries[this.cell(at)],
      this.text.length,
    );
  }
  first(at: number) {
    const begin = this.begin(at),
      end = this.end(at);
    const offset = this.text.slice(begin, end).search(/\S/u);
    return offset < 0 ? begin : begin + offset;
  }
  moveLine(at: number, delta: number, column?: number) {
    const line = this.line(at);
    const dest = this.starts[clamp(line + delta, this.starts.length - 1)];
    return Math.min(
      this.end(dest),
      this.next(dest, column ?? this.cell(at) - this.cell(this.begin(at))),
    );
  }
  private type(index: number) {
    const s = this.text.slice(
      this.boundaries[index],
      this.boundaries[index + 1],
    );
    return blank.test(s) ? 0 : word.test(s) ? 1 : 2;
  }
  word(at: number, count: number, key: string) {
    let i = this.cell(at);
    const end = this.boundaries.length - 1;
    while (count-- > 0) {
      if (key === "b") {
        if (i > 0) --i;
        while (i > 0 && this.type(i) === 0) --i;
        while (i > 0 && this.type(i - 1) === this.type(i)) --i;
      } else if (key === "w") {
        const type = this.type(i);
        while (i < end && type !== 0 && this.type(i) === type) ++i;
        while (i < end && this.type(i) === 0) ++i;
      } else {
        if (i < end) ++i;
        while (i < end && this.type(i) === 0) ++i;
        while (i + 1 < end && this.type(i + 1) === this.type(i)) ++i;
      }
    }
    return this.boundaries[i];
  }
  changeWordEnd(at: number, count: number) {
    const start = this.cell(this.word(at, count - 1, "w"));
    const type = this.type(start);
    let i = start;
    const end = this.boundaries.length - 1;
    while (i < end && this.type(i) === type) i++;
    return this.boundaries[i];
  }
  lineRange(from: number, to: number): Range {
    const start = this.begin(Math.min(from, to));
    const end = this.end(Math.max(from, to));
    return {
      from: start,
      to: end < this.text.length ? end + 1 : end,
      lines: true,
    };
  }
  find(at: number, target: string, n: number, key: string) {
    const backwards = key === key.toUpperCase();
    const advance = backwards ? -1 : 1;
    const min = this.cell(this.begin(at)),
      max = this.cell(this.end(at));
    for (let i = this.cell(at) + advance; i >= min && i < max; i += advance) {
      if (this.char(this.boundaries[i]) === target && --n === 0)
        return this.boundaries[i - (key.toLowerCase() === "t" ? advance : 0)];
    }
  }
  object(at: number, outer: boolean, key: string): Range | undefined {
    const text = this.text;
    if (key === "w") {
      const i = this.cell(at);
      if (i === this.boundaries.length - 1) return;
      let start = i,
        end = i + 1;
      while (start > 0 && this.type(start - 1) === this.type(i)) start--;
      while (
        end < this.boundaries.length - 1 &&
        this.type(end) === this.type(i)
      )
        end++;
      if (outer) {
        const old = end;
        while (end < this.boundaries.length - 1 && this.type(end) === 0) end++;
        if (old === end)
          while (start > 0 && this.type(start - 1) === 0) start--;
      }
      return { from: this.boundaries[start], to: this.boundaries[end] };
    }
    const pair = [
      ["(", ")"],
      ["[", "]"],
      ["{", "}"],
      ["<", ">"],
    ].find((p) => p.includes(key));
    if (pair) {
      const stack: number[] = [];
      let result: Range | undefined;
      for (let i = 0; i < text.length; i++) {
        if (text[i] === pair[0]) stack.push(i);
        else if (text[i] === pair[1] && stack.length) {
          const left = stack.pop()!;
          if (left <= at && i >= at) {
            result = { from: left + (outer ? 0 : 1), to: i + (outer ? 1 : 0) };
            break;
          }
        }
      }
      return result;
    }
    if (key === '"' || key === "'" || key === "`") {
      let left: number | undefined;
      for (let i = this.begin(at), end = this.end(at); i < end; i++) {
        if (text[i] === "\\") {
          i++;
          continue;
        }
        if (text[i] !== key) continue;
        if (left === undefined) left = i;
        else if (left <= at && i >= at)
          return { from: left + (outer ? 0 : 1), to: i + (outer ? 1 : 0) };
        else left = undefined;
      }
    }
  }
}

export class ComposerVim {
  mode: VimMode = "normal";
  search: Search | undefined;
  private lastSearch?: { query: string; backward: boolean };
  private register?: Register;
  private digits = "";
  private operator?: Operator;
  private multiplier = 1;
  private prefix = "";
  private column?: number;
  private undo: Prompt[] = [];
  private redo: Prompt[] = [];
  private entry?: Prompt;
  private insertFrom?: Prompt;
  private startedBy: string[] = [];
  private lastKeys: string[] = [];
  private repeat?: { keys: string[]; insert?: string };
  private replaying = false;
  private replaceStack: Prompt[] = [];
  private cached?: BufferView;
  private view(text: string) {
    return this.cached?.text === text
      ? this.cached
      : (this.cached = new BufferView(text));
  }
  get pending() {
    return this.digits + (this.operator ?? "") + this.prefix;
  }
  cancel() {
    this.digits = "";
    this.operator = undefined;
    this.prefix = "";
    this.multiplier = 1;
    this.lastKeys = [];
  }
  resetDraft() {
    this.mode = "normal";
    this.search = undefined;
    this.lastSearch = undefined;
    this.entry = undefined;
    this.insertFrom = undefined;
    this.repeat = undefined;
    this.undo = [];
    this.redo = [];
    this.replaceStack = [];
    this.column = undefined;
    this.cancel();
  }
  external() {
    this.cancel();
    this.column = undefined;
    this.search = undefined;
  }
  private push(list: Prompt[], value: Prompt) {
    list.push(value);
    while (
      list.length > 1 &&
      (list.length > undoLength ||
        list.reduce((n, row) => n + row.text.length, 0) > undoBudget)
    )
      list.shift();
  }
  private remember(p: Prompt) {
    if (!this.replaying) {
      this.push(this.undo, p);
      this.redo = [];
    }
  }
  private consume() {
    const n = Math.min(
      countLimit,
      this.multiplier * (Number(this.digits) || 1),
    );
    const op = this.operator,
      keys = [...this.lastKeys];
    this.cancel();
    return { n, op, keys };
  }
  private finish(p: Prompt, next: Prompt, keys: string[]) {
    if (next.text !== p.text) {
      this.remember(p);
      if (!this.replaying && keys.length) this.repeat = { keys };
    }
    return next;
  }
  private enter(
    p: Prompt,
    next: Prompt,
    keys: string[],
    mode: VimMode = "insert",
  ) {
    this.mode = mode;
    this.entry = p;
    this.insertFrom = next;
    this.startedBy = keys;
    this.replaceStack = [];
    return next;
  }
  insert(p: Prompt) {
    this.external();
    return this.enter(p, p, []);
  }
  escape(p: Prompt) {
    this.external();
    if (this.mode !== "normal") {
      if (this.entry && this.entry.text !== p.text) {
        this.remember(this.entry);
        if (!this.replaying && this.startedBy.length && this.insertFrom) {
          const original = this.insertFrom;
          const tail = original.text.slice(original.at);
          if (
            this.mode === "replace" &&
            p.at >= original.at &&
            p.text.startsWith(original.text.slice(0, original.at))
          ) {
            this.repeat = {
              keys: this.startedBy,
              insert: p.text.slice(original.at, p.at),
            };
          } else if (
            p.text.startsWith(original.text.slice(0, original.at)) &&
            p.text.endsWith(tail)
          )
            this.repeat = {
              keys: this.startedBy,
              insert: p.text.slice(original.at, p.text.length - tail.length),
            };
        }
      }
      this.entry = undefined;
      this.insertFrom = undefined;
      this.replaceStack = [];
      this.mode = "normal";
      p = { ...p, at: this.view(p.text).next(p.at, -1) };
    }
    return { ...p, at: this.view(p.text).normal(p.at) };
  }
  replaceInput(p: Prompt, value: string) {
    const v = this.view(p.text);
    const to = value === "\n" ? p.at : Math.min(v.end(p.at), v.next(p.at));
    if (this.replaceStack.length === undoLength) this.replaceStack.shift();
    this.replaceStack.push(p);
    return {
      text: p.text.slice(0, p.at) + value + p.text.slice(to),
      at: p.at + value.length,
    };
  }
  replaceBackspace(p: Prompt) {
    const last = this.replaceStack.at(-1);
    if (last && last.at <= p.at) return this.replaceStack.pop();
  }
  private apply(p: Prompt, range: Range, op: Operator, keys: string[]) {
    let { from, to } = range;
    if (from > to) [from, to] = [to, from];
    if (op === "y" || from !== to || range.lines)
      this.register = {
        text: range.lines
          ? p.text.slice(from, to).replace(/\n$/, "")
          : p.text.slice(from, to),
        lines: range.lines,
      };
    if (op === "y")
      return { ...p, at: range.lines ? this.view(p.text).normal(from) : p.at };
    const lineChange = op === "c" && range.lines;
    const removedTrailing = lineChange && to > from && p.text[to - 1] === "\n";
    const removedPrev =
      op === "d" && range.lines && to === p.text.length && from > 0;
    const at = removedPrev ? from - 1 : from;
    const text =
      p.text.slice(0, at) + (removedTrailing ? "\n" : "") + p.text.slice(to);
    if (op === "c") return this.enter(p, { text, at }, keys);
    return this.finish(p, { text, at: this.view(text).normal(at) }, keys);
  }
  private paste(p: Prompt, before: boolean, n: number, keys: string[]) {
    const r = this.register;
    if (!r) return p;
    const v = this.view(p.text);
    let at = before ? p.at : Math.min(v.end(p.at), v.next(p.at));
    let value = r.text;
    const count = Math.min(
      n,
      Math.floor(200000 / Math.max(1, value.length)) || 1,
    );
    if (r.lines) {
      value = Array(count).fill(value).join("\n");
      if (!p.text) at = 0;
      else if (before) {
        at = v.begin(p.at);
        value += "\n";
      } else if (v.end(p.at) < p.text.length) {
        at = v.end(p.at) + 1;
        value += "\n";
      } else {
        at = p.text.length;
        value = "\n" + value;
      }
    } else value = value.repeat(count);
    const text = p.text.slice(0, at) + value + p.text.slice(at);
    return this.finish(
      p,
      {
        text,
        at: this.view(text).normal(
          at + (r.lines && value.startsWith("\n") ? 1 : 0),
        ),
      },
      keys,
    );
  }
  private match(p: Prompt, query: string, backward: boolean) {
    const text = p.text;
    if (!query || query.length > 1024) return undefined;
    let found = backward
      ? p.at > 0
        ? text.lastIndexOf(query, p.at - 1)
        : -1
      : text.indexOf(query, p.at + 1);
    if (found < 0)
      found = backward ? text.lastIndexOf(query) : text.indexOf(query);
    if (found >= 0) return this.view(text).normal(found);
  }
  submitSearch(query: string) {
    const s = this.search;
    this.search = undefined;
    if (!s) return;
    this.lastSearch = { query, backward: s.backward };
    const at = this.match(s.origin, query, s.backward);
    if (at === undefined) return;
    return s.operator
      ? this.apply(s.origin, { from: s.origin.at, to: at }, s.operator, [])
      : { ...s.origin, at };
  }
  key(key: string, prompt: Prompt): Prompt | null {
    if (this.mode !== "normal") {
      return key === "Escape" ? this.escape(prompt) : null;
    }
    const v = this.view(prompt.text);
    const p = { ...prompt, at: v.normal(prompt.at) };
    if (this.search) return null;
    if (key === "Escape") {
      this.cancel();
      return p;
    }
    if (key === "Enter" && !this.pending) return null;
    if (key === "/" && !p.text && !this.operator && !this.prefix) return null;
    this.lastKeys.push(key);
    if (this.lastKeys.length > 32)
      this.lastKeys.splice(0, this.lastKeys.length - 32);
    if (!this.prefix && /^[0-9]$/.test(key) && (key !== "0" || this.digits)) {
      if (this.digits.length < 3) this.digits += key;
      return p;
    }
    const prefix = this.prefix;
    if (!prefix && !this.operator && /^[dcy]$/.test(key)) {
      this.operator = key as Operator;
      this.multiplier = Number(this.digits) || 1;
      this.digits = "";
      return p;
    }
    if (
      !prefix &&
      (["g", "f", "F", "t", "T", "r"].includes(key) ||
        (!!this.operator && /^[ia]$/.test(key)))
    ) {
      this.prefix = key;
      return p;
    }
    const counted = this.multiplier !== 1 || !!this.digits;
    const { n, op, keys } = this.consume();
    if (!["j", "k", "ArrowDown", "ArrowUp"].includes(key))
      this.column = undefined;
    let dest: number | undefined;
    let inclusive = false,
      lines = false;
    if (prefix === "g") {
      if (key !== "g") return p;
      dest = v.first(v.starts[clamp(n - 1, v.starts.length - 1)]);
      lines = true;
    } else if (prefix === "i" || prefix === "a") {
      const range = v.object(p.at, prefix === "a", key);
      return range && op ? this.apply(p, range, op, keys) : p;
    } else if (prefix === "r") {
      const value = key === "Enter" ? "\n" : key;
      if (
        op ||
        Array.from(graphemes.segment(value)).length !== 1 ||
        p.at >= v.end(p.at)
      )
        return p;
      return this.finish(
        p,
        {
          text: p.text.slice(0, p.at) + value + p.text.slice(v.next(p.at)),
          at: p.at + (value === "\n" ? 1 : 0),
        },
        keys,
      );
    } else if (prefix) {
      if (Array.from(graphemes.segment(key)).length !== 1) return p;
      dest = v.find(p.at, key, n, prefix);
      inclusive = prefix === prefix.toLowerCase();
    } else if (op && key === op) {
      return this.apply(
        p,
        v.lineRange(p.at, v.moveLine(p.at, n - 1)),
        op,
        keys,
      );
    } else {
      switch (key) {
        case "h":
        case "ArrowLeft":
          dest = Math.max(v.begin(p.at), v.next(p.at, -n));
          break;
        case "l":
        case "ArrowRight":
          dest = Math.min(v.end(p.at), v.next(p.at, n));
          break;
        case "j":
        case "ArrowDown":
        case "k":
        case "ArrowUp":
          this.column ??= v.cell(p.at) - v.cell(v.begin(p.at));
          dest = v.moveLine(
            p.at,
            key === "j" || key === "ArrowDown" ? n : -n,
            this.column,
          );
          lines = true;
          break;
        case "w":
        case "b":
        case "e":
          dest = v.word(p.at, n, key);
          inclusive = key === "e";
          break;
        case "0":
        case "Home":
          dest = v.begin(p.at);
          break;
        case "^":
          dest = v.first(p.at);
          break;
        case "$":
        case "End":
          dest = v.end(v.moveLine(p.at, n - 1));
          break;
        case "G":
          dest = v.first(
            v.starts[
              counted ? clamp(n - 1, v.starts.length - 1) : v.starts.length - 1
            ],
          );
          lines = true;
          break;
        case "/":
        case "?":
          this.search = { origin: p, backward: key === "?", operator: op };
          return p;
        case "n":
        case "N":
          if (this.lastSearch)
            dest = this.match(
              p,
              this.lastSearch.query,
              key === "n"
                ? this.lastSearch.backward
                : !this.lastSearch.backward,
            );
          break;
        default:
          break;
      }
    }
    if (dest !== undefined) {
      if (!op) return { ...p, at: v.normal(dest) };
      let from = Math.min(p.at, dest),
        to = Math.max(p.at, dest);
      if (inclusive) to = Math.min(v.end(to), v.next(to));
      if (op === "c" && key === "w" && !blank.test(v.char(p.at)))
        to = Math.min(to, v.changeWordEnd(p.at, n));
      if (key === "w" && v.line(to) > v.line(p.at) && v.begin(to) === to)
        to = v.end(v.moveLine(to, -1, 0));
      return this.apply(
        p,
        lines ? v.lineRange(from, to) : { from, to },
        op,
        keys,
      );
    }
    if (op || prefix) return p;

    switch (key) {
      case "i":
      case "Insert":
        return this.enter(p, p, keys);
      case "a":
        return this.enter(
          p,
          { ...p, at: Math.min(v.end(p.at), v.next(p.at)) },
          keys,
        );
      case "I":
        return this.enter(p, { ...p, at: v.first(p.at) }, keys);
      case "A":
        return this.enter(p, { ...p, at: v.end(p.at) }, keys);
      case "R":
        return this.enter(p, p, keys, "replace");
      case "o":
      case "O": {
        const end = v.end(p.at);
        const to =
          key === "O" ? v.begin(p.at) : end < p.text.length ? end + 1 : end;
        const at = key === "o" && end === p.text.length ? to + 1 : to;
        return this.enter(
          p,
          { text: p.text.slice(0, to) + "\n" + p.text.slice(to), at },
          keys,
        );
      }
      case "x":
      case "Delete":
      case "s":
        return this.apply(
          p,
          { from: p.at, to: Math.min(v.end(p.at), v.next(p.at, n)) },
          key === "s" ? "c" : "d",
          keys,
        );
      case "X":
      case "Backspace":
        return this.apply(
          p,
          { from: Math.max(v.begin(p.at), v.next(p.at, -n)), to: p.at },
          "d",
          keys,
        );
      case "D":
      case "C":
        return this.apply(
          p,
          { from: p.at, to: v.end(v.moveLine(p.at, n - 1)) },
          key === "C" ? "c" : "d",
          keys,
        );
      case "Y":
      case "S":
        return this.apply(
          p,
          v.lineRange(p.at, v.moveLine(p.at, n - 1)),
          key === "S" ? "c" : "y",
          keys,
        );
      case "p":
      case "P":
        return this.paste(p, key === "P", n, keys);
      case "u":
      case "Ctrl-r": {
        const from = key === "u" ? this.undo : this.redo;
        const to = key === "u" ? this.redo : this.undo;
        let result = p;
        for (let i = 0; i < n && from.length; i++) {
          this.push(to, result);
          result = from.pop()!;
        }
        return result;
      }
      case ".": {
        if (!this.repeat || this.replaying) return p;
        const record = this.repeat;
        let target = p;
        this.replaying = true;
        try {
          for (let i = 0; i < Math.min(n, 100); i++) {
            for (const cmd of record.keys)
              target = this.key(cmd, target) ?? target;
            if (this.mode !== "normal") {
              const inserted = record.insert ?? "";
              if ((this.mode as VimMode) === "replace") {
                for (const { segment } of graphemes.segment(inserted))
                  target = this.replaceInput(target, segment);
              } else {
                target = {
                  text:
                    target.text.slice(0, target.at) +
                    inserted +
                    target.text.slice(target.at),
                  at: target.at + inserted.length,
                };
              }
              target = this.escape(target);
            }
          }
        } finally {
          this.replaying = false;
        }
        if (target.text !== p.text) this.remember(p);
        this.repeat = record;
        return target;
      }
      default:
        return p;
    }
  }
}
