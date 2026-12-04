/** What a Server Action returns when the caller needs only a message: `ok`, or what went wrong. `T` adds fields on success. */
export type MessageResult<T = unknown> = ({ ok: true; message: string } & T) | { ok: false; message: string };
