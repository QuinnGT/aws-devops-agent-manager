import { z } from "zod";
import { defineSection } from "./define";

/** The API does not list agent types, so they live here. */
export const agentTypesSection = defineSection(
  "agent-types.yaml",
  z.object({
    agentTypes: z
      .array(
        z.object({
          id: z.string(),
          label: z.string(),
          /** Short form for asset names and chips ("Global" gives "Global instructions"); default: label */
          shortLabel: z.string().min(1).optional(),
          /** Shown first in the instruction editor */
          primary: z.boolean().default(false),
          /**
           * The service no longer accepts new work for this agent type. Existing
           * assets still sync and validate, and can be deleted, but the app does
           * not offer the type for new assets or let an asset target only it.
           */
          retired: z.boolean().default(false),
          /** The day the service stopped accepting the type (YYYY-MM-DD). The reason shown when a write is refused names it. */
          retiredOn: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/, "use YYYY-MM-DD")
            .optional(),
        }),
      )
      .min(1),
  }),
);
