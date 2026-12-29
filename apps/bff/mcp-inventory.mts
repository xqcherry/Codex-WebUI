import { createIssue } from "../../packages/protocol/src/issues.mts";
import { z } from "zod";
import { Problem, type connectNative } from "./native.mts";

export const inventoryRequest = z.strictObject({
  detail: z.enum(["summary", "verbose"]),
  threadId: z.string().uuid().optional(),
  cursor: z.string().max(4096).optional(),
});
const catalogLimit = 500;

const text = (s: unknown, max = 300) =>
  typeof s === "string" ? s.slice(0, max) : undefined;
const unavailable = new Set([
  "disabled",
  "notStarted",
  "starting",
  "cancelled",
  "authenticationRequired",
  "failed",
]);
const entries = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? Object.entries(value)
    : [];
const fields = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
function catalog(values: unknown, kind: "resource" | "template") {
  return (Array.isArray(values) ? values : [])
    .slice(0, catalogLimit)
    .flatMap((value) => {
      const v = fields(value);
      const name = text(v.name);
      if (!name) return [];
      const locator = text(kind === "resource" ? v.uri : v.uriTemplate, 1024);
      // Opaque URIs can contain userinfo, query credentials or embedded data.
      // Discovery is a catalog, not a raw config or resource download.
      const scheme = locator?.match(/^([a-z][a-z0-9+.-]*):/i)?.[1];
      return [{ name, scheme, description: text(v.description, 800) }];
    });
}

export async function inventory(
  native: Awaited<ReturnType<typeof connectNative>>,
  request: z.infer<typeof inventoryRequest>,
) {
  const result = await native.call(
    "mcpServerStatus/list",
    {
      detail: request.detail === "verbose" ? "full" : "toolsAndAuthOnly",
      threadId: request.threadId,
      cursor: request.cursor,
      limit: 24,
    },
    30000,
  );
  if (
    !Array.isArray(result?.data) ||
    result.data.length > 24 ||
    (result.nextCursor !== null &&
      (typeof result.nextCursor !== "string" ||
        !result.nextCursor ||
        result.nextCursor === request.cursor ||
        result.nextCursor.length > 4096))
  )
    throw new Problem("integration.mcpList");
  const verbose = request.detail === "verbose";
  return {
    nextCursor: result.nextCursor as string | null,
    items: result.data.flatMap((value: unknown) => {
      const v = fields(value);
      const name = text(v.name);
      if (!name) return [];
      const tools = entries(v.tools);
      const runtime = text(v.runtimeStatus);
      const status =
        runtime && unavailable.has(runtime)
          ? runtime
          : v.authStatus === "notLoggedIn"
            ? "authenticationRequired"
            : v.toolsError
              ? "failed"
              : runtime === "connected" ||
                  text(fields(v.serverInfo).name) ||
                  tools.length > 0
                ? "connected"
                : "unknown";
      return [
        {
          name,
          status,
          ...(status === "failed" || status === "authenticationRequired"
            ? {
                issue: createIssue(
                  status === "failed"
                    ? "integration.mcpUnavailable"
                    : "integration.mcpAuth",
                ),
              }
            : {}),
          toolCount: tools.length,
          ...(verbose && {
            tools: tools.slice(0, catalogLimit).map(([name, tool]) => ({
              name: name.slice(0, 300),
              description: text(fields(tool).description, 800),
            })),
            resources: catalog(v.resources, "resource"),
            templates: catalog(v.resourceTemplates, "template"),
            truncated:
              tools.length > catalogLimit ||
              [v.resources, v.resourceTemplates].some(
                (value) => Array.isArray(value) && value.length > catalogLimit,
              ),
          }),
        },
      ];
    }),
  };
}
