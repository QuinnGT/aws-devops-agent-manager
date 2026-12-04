import type { ActionResult } from "@/components/plans/action-state";

/** What the audit Server Actions return to their client components (`code` is the audits module's error code). */
export type AuditActionResult<T = unknown> = ActionResult<T>;
