import { post } from "../api.ts";
import { encodeFiles } from "../attachments";
import type { Source, Snapshot, SideDraft, Options } from "./session.ts";

export const transport = {
  encode: encodeFiles,
  read(source: Source, cursor?: string): Promise<Snapshot> {
    return post(
      "side",
      { ...source, op: "read", cursor },
      AbortSignal.timeout(30000),
    );
  },
  send(
    source: Source,
    key: string,
    payload: SideDraft & Options,
    files: Awaited<ReturnType<typeof encodeFiles>>,
  ): Promise<Snapshot> {
    const { text, model, effort } = payload;
    return post(
      "side",
      { ...source, op: "send", key, text, files, model, effort },
      AbortSignal.timeout(120000),
    );
  },
  control(source: Source, op: "stop" | "discard"): Promise<Snapshot> {
    return post("side", { ...source, op }, AbortSignal.timeout(30000));
  },
};
