// The local event channel sends a comment even when there is no model output.
export const heartbeatMs = 15_000;

export const connection = {
  "connection.asset": "unavailable",
  "connection.invalidResponse": "protocol",
  "connection.limited": "limited",
  "connection.lost": "unavailable",
  "connection.offline": "unavailable",
  "connection.sync": "unavailable",
  "connection.timeout": "timeout",
  "connection.unavailable": "unavailable",
  "connection.workspace": "unavailable",
} as const;
