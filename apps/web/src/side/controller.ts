import {AppError,normalizeIssue,type AppIssue} from "../issue.ts";
const sideError = (cause:unknown) => normalizeIssue(cause) ?? new AppError("operation.internal").issue;
import { prependPage, savedReceipt, savedHead } from "./saved-history.ts";
import { SideBusy, transportLost } from "../api.ts";
import { SubmissionStore } from "../submission/store.ts";
import type { Submission } from "../submission/types.ts";
import {
  empty,
  blank,
  hasContent,
  type Source,
  type Snapshot,
  type Options,
  type SideDraft,
} from "./session.ts";
import type { transport } from "./transport";

type Payload = SideDraft & Options;
type Row = Submission<Payload>;
type View = {
  snapshot: Snapshot;
  draft: SideDraft;
  error: AppIssue | undefined;
  loaded: boolean;
  controlling: boolean;
  paging: boolean;
  recovery?: SideDraft;
};
const initial: View = {
  snapshot: empty,
  draft: blank,
  error: undefined,
  loaded: false,
  controlling: false,
  paging: false,
};

export class SideController {
  readonly source: Source;
  readonly owner: string;
  readonly store = new SubmissionStore<Payload>();
  private api: typeof transport;
  private view = initial;
  private listeners = new Set<() => void>();
  private version = 0;
  private pageVersion = 0;
  private cursors = new Set<string>();
  private timer?: ReturnType<typeof setTimeout>;
  private disposed = false;

  constructor(source: Source, api: typeof transport) {
    this.source = source;
    this.owner = source.savedId ? "saved:" + source.savedId : source.parentId;
    this.api = api;
  }
  getSnapshot = () => this.view;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  patch(change: Partial<View>) {
    this.view = { ...this.view, ...change };
    this.listeners.forEach((fn) => fn());
  }
  get pending() {
    return this.store.list(this.owner)[0] as Row | undefined;
  }
  get dirty() {
    return !!(
      this.pending ||
      hasContent(this.view.draft) ||
      this.view.recovery ||
      this.view.controlling
    );
  }
  private invalidate() {
    clearTimeout(this.timer);
    return ++this.version;
  }
  dispose() {
    this.disposed = true;
    this.pageVersion++;
    this.invalidate();
    this.store.clear();
    this.view = initial;
  }

  // The app can outlive the CLI account or a native generation. Keep user
  // edits, but never dispatch an old wait into a replacement session.
  disconnect() {
    this.pageVersion++;
    this.invalidate();
    this.cursors.clear();
    const row = this.pending;
    const { draft, recovery } = this.view;
    let interrupted: SideDraft | undefined;
    if (row?.phase === "queued" || row?.phase === "preparing") {
      interrupted = { text: row.payload.text, files: row.payload.files };
      this.store.remove(this.store.advance(row, { phase: "cancelled" })!);
    } else if (row?.phase === "submitting") {
      this.store.advance(row, { phase: "uncertain", error: "提交结果待核对" });
    }
    this.patch({ ...initial, draft, recovery: interrupted ?? recovery });
  }

  get mounted() {
    return this.listeners.size > 0;
  }
  private schedule() {
    clearTimeout(this.timer);
    if (this.disposed) return;
    const waiting = this.pending?.phase === "queued";
    if (waiting || (this.listeners.size && this.view.snapshot.busy))
      this.timer = setTimeout(() => void this.read(), 650);
  }

  async previous() {
    const cursor = this.view.snapshot.cursor;
    if (
      !this.source.savedId ||
      !cursor ||
      this.disposed ||
      this.view.paging ||
      this.view.controlling
    )
      return;
    const version = ++this.pageVersion;
    this.patch({ paging: true, error: undefined });
    try {
      const page = await this.api.read(this.source, cursor);
      if (version !== this.pageVersion || this.view.snapshot.cursor !== cursor)
        return;
      if (
        page.cursor &&
        (cursor === page.cursor || this.cursors.has(page.cursor))
      )
        throw new AppError("thread.sideCursorRepeated");
      this.cursors.add(cursor);
      this.patch({ snapshot: prependPage(this.view.snapshot, page) });
    } catch (e) {
      if (version === this.pageVersion)
        this.patch({ error: sideError(e) });
    } finally {
      if (version === this.pageVersion) this.patch({ paging: false });
    }
  }

  async read() {
    const row = this.pending;
    if (
      this.disposed ||
      this.view.controlling ||
      row?.phase === "preparing" ||
      row?.phase === "submitting"
    )
      return;
    const version = this.invalidate();
    try {
      const head = await this.api.read(this.source);
      if (version !== this.version) return;
      const snapshot = this.source.savedId
        ? savedHead(this.view.snapshot, head, this.cursors.size > 0)
        : head;
      if (snapshot === head) this.cursors.clear();
      this.patch({ snapshot, loaded: true, error: undefined });
      if (row && snapshot.turns.some((t) => t.key === row.clientId)) {
        this.confirm(row);
      } else if (row?.phase === "queued" && !snapshot.busy) {
        return this.dispatch(row);
      }
      this.schedule();
    } catch (error) {
      if (version === this.version)
        this.patch({ loaded: false, error: sideError(error) });
    }
  }
  private confirm(row: Row) {
    const done = this.store.advance(row, { phase: "reconciled" });
    if (done) this.store.remove(done);
  }
  submit(draft: SideDraft, options: Options) {
    if (
      this.disposed ||
      this.pending ||
      this.view.controlling ||
      this.view.recovery ||
      !draft.text.trim()
    )
      return false;
    this.invalidate();
    const row = this.store.create(this.owner, "side", {
      ...(this.source.savedId ? {} : options),
      text: draft.text,
      files: draft.files?.slice(),
    });
    this.patch({ draft: blank, error: undefined });
    if (this.view.snapshot.busy) {
      this.store.advance(row, { phase: "queued" });
      void this.read();
    } else void this.dispatch(row);
    return true;
  }
  private async dispatch(row: Row) {
    const preparing = this.store.advance(row, { phase: "preparing" });
    if (!preparing) return;
    const version = this.invalidate();
    let active = preparing;
    try {
      const files = await this.api.encode(row.payload.files);
      if (version !== this.version) return;
      active = this.store.advance(preparing, { phase: "submitting" })!;
      const snapshot = await this.api.send(
        this.source,
        row.clientId,
        row.payload,
        files,
      );
      if (version !== this.version) return;
      if (!snapshot.turns.some((t) => t.key === row.clientId))
        throw new TypeError("提交结果待核对");
      const accepted = this.store.advance(active, { phase: "accepted" })!;
      if (this.source.savedId) {
        this.patch({
          snapshot: savedReceipt(this.view.snapshot, snapshot, row.clientId),
          loaded: true,
        });
        // The saved CLI history may trail the receipt. Keep the echo until
        // the very same key is present, even across panel switches.
        void this.read();
      } else {
        this.patch({ snapshot, loaded: true });
        this.confirm(accepted);
        this.schedule();
      }
    } catch (error) {
      if (version !== this.version) return;
      if (error instanceof SideBusy) {
        this.store.advance(active, { phase: "queued" });
        void this.read();
        return;
      }
      const issue = sideError(error);
      const message = issue.code;
      if (active.phase === "submitting" && transportLost(error)) {
        this.store.advance(active, { phase: "uncertain", error: message });
        void this.read();
        return;
      }
      const failed = this.store.advance(active, {
        phase: active.phase === "preparing" ? "failed" : "rejected",
        error: message,
      });
      if (failed) this.store.remove(failed);
      const draft = { text: row.payload.text, files: row.payload.files };
      this.patch({
        error: issue,
        ...(hasContent(this.view.draft) ? { recovery: draft } : { draft }),
      });
    }
  }
  cancel() {
    const row = this.pending;
    if (this.view.controlling || row?.phase !== "queued") return;
    this.invalidate();
    this.store.remove(this.store.advance(row, { phase: "cancelled" })!);
    void this.read();
  }
  acknowledge() {
    const row = this.pending;
    if (row?.phase !== "uncertain" || !this.view.loaded) return;
    this.confirm(row);
    // History has been checked by the user. Offer manual recovery, never replay.
    this.patch({
      recovery: { text: row.payload.text, files: row.payload.files },
    });
  }
  async control(op: "stop" | "discard") {
    if (
      this.view.controlling ||
      this.disposed ||
      (op === "stop" && !this.view.snapshot.canStop) ||
      (this.pending && (op === "discard" || this.pending.phase !== "queued"))
    )
      return false;
    const version = this.invalidate();
    this.patch({ controlling: true, error: undefined });
    try {
      const snapshot = await this.api.control(this.source, op);
      if (version !== this.version) return false;
      if (op === "discard") {
        this.pageVersion++;
        this.cursors.clear();
        this.patch({ ...initial, loaded: true, recovery: undefined });
      } else
        this.patch({
          snapshot: this.source.savedId
            ? savedHead(this.view.snapshot, snapshot, this.cursors.size > 0)
            : snapshot,
          loaded: true,
        });
      return true;
    } catch (error) {
      if (version === this.version)
        this.patch({ error: sideError(error) });
      return false;
    } finally {
      if (version === this.version) {
        this.patch({ controlling: false });
        this.schedule();
      }
    }
  }
}

export class SideSessions {
  private sessions = new Map<string, SideController>();
  private api: typeof transport;
  constructor(api: typeof transport) {
    this.api = api;
  }
  get(source: Source) {
    const key = source.savedId ? "saved:" + source.savedId : source.parentId;
    const previous = this.sessions.get(key);
    if (
      previous &&
      previous.source.parentId === source.parentId &&
      previous.source.cwd === source.cwd
    )
      return previous;
    previous?.dispose();
    // Bound idle history retention without ever evicting a draft or a POST.
    if (this.sessions.size >= 20) {
      for (const idle of this.sessions.values()) {
        if (!idle.mounted && !idle.dirty) {
          this.forget(idle);
          if (this.sessions.size < 20) break;
        }
      }
    }
    const session = new SideController(source, this.api);
    this.sessions.set(key, session);
    return session;
  }
  disconnect() {
    for (const session of this.sessions.values()) {
      session.disconnect();
      if (!session.dirty && !session.mounted) this.forget(session);
    }
  }
  forget(session: SideController) {
    if (this.sessions.get(session.owner) !== session) return;
    session.dispose();
    this.sessions.delete(session.owner);
  }
  dirty(id: string) {
    return !!(
      this.sessions.get(id)?.dirty || this.sessions.get("saved:" + id)?.dirty
    );
  }
  dispose() {
    this.sessions.forEach((s) => s.dispose());
    this.sessions.clear();
  }
}
