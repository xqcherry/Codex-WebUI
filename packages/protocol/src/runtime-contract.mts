// Inspect only the default (non-experimental) protocol. New methods confer no rights.
export const required = {
  ClientRequest: [
    "initialize",
    "thread/loaded/list",
    "thread/list",
    "thread/read",
    "thread/turns/list",
    "thread/start",
    "thread/resume",
    "thread/fork",
    "thread/unsubscribe",
    "thread/name/set",
    "thread/archive",
    "thread/unarchive",
    "turn/start",
    "turn/steer",
    "turn/interrupt",
    "account/read",
    "model/list",
  ],
  ServerRequest: [
    "item/commandExecution/requestApproval",
    "item/fileChange/requestApproval",
    "item/permissions/requestApproval",
    "item/tool/requestUserInput",
  ],
  ServerNotification: [
    "turn/started",
    "turn/completed",
    "item/started",
    "item/completed",
    "item/agentMessage/delta",
    "serverRequest/resolved",
  ],
};
export const fields: Record<string, string[]> = {
  ThreadListParams: [
    "sourceKinds",
    "modelProviders",
    "currentAccountOnly",
    "archived",
    "sortDirection",
    "sortKey",
    "limit",
    "cursor",
  ],
  ThreadReadParams: ["threadId"],
  ThreadTurnsListParams: [
    "threadId",
    "itemsView",
    "sortDirection",
    "cursor",
    "limit",
  ],
  ThreadStartParams: ["threadSource", "ephemeral", "cwd", "approvalsReviewer"],
  ThreadResumeParams: ["threadId", "cwd", "approvalsReviewer", "excludeTurns"],
  ThreadForkParams: [
    "threadId",
    "threadSource",
    "ephemeral",
    "cwd",
    "approvalsReviewer",
  ],
  TurnStartParams: ["threadId", "input"],
  TurnSteerParams: ["threadId", "input", "expectedTurnId"],
  TurnInterruptParams: ["threadId", "turnId"],
};
for (const name of [
  "ThreadStartResponse",
  "ThreadResumeResponse",
  "ThreadForkResponse",
])
  fields[name] = ["thread", "sandbox", "approvalPolicy", "approvalsReviewer"];

export const identityFields = [
  "id",
  "path",
  "cwd",
  "source",
  "originator",
  "threadSource",
  "ephemeral",
  "parentThreadId",
  "forkedFromId",
];

// These names come from our contract, never from a failed payload.
export const publicSchemaKeys = new Set([
  ...Object.values(required).flat(),
  ...Object.entries(fields).flatMap(([name, keys]) =>
    keys.map((k) => name + "." + k),
  ),
  ...identityFields,
]);
