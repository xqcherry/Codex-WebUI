import { z } from "zod";
export const hookImportKey = z.string().regex(/^hook:[A-Z][a-zA-Z]{1,32}$/);

export const fileImportKey = z
  .string()
  .regex(
    /^(?:instructions|skill:[a-z0-9][a-z0-9-]{0,63}|(?:command|agent):[a-f0-9]{64})$/,
  );
