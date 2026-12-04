/**
 * What the plan, draft, revision and audit Server Actions return to their
 * client components. `fieldErrors` keys are form field names; the component
 * shows each under its field with role="alert". `message` is a page-level
 * error. `code` and `details` are the audits module's error code ("confirm"
 * asks the user to repeat the action with the confirmation flag; `message`
 * says what would be replaced) and its data.
 */
export type ActionResult<T = unknown> =
  | ({ ok: true } & T)
  | { ok: false; message: string; fieldErrors: Record<string, string>; code?: string; details?: Record<string, unknown> };
