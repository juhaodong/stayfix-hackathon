import { BadRequestException } from "@nestjs/common";
import type { z } from "zod";

/** Parse a request body or query with a contract schema; 400 with the issues on failure. */
export function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const r = schema.safeParse(input);
  if (!r.success) throw new BadRequestException({ message: "Invalid input", issues: r.error.issues });
  return r.data;
}
