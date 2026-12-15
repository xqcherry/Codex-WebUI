import { z } from "zod";

export const fileImportKey = z
  .string()
  .regex(
    /^(?:instructions|skill:[a-z0-9][a-z0-9-]{0,63}|(?:command|agent):[a-f0-9]{64})$/,
  );
