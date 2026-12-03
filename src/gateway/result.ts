/** Unified result envelope shared by every AEE tool. */
export interface AeeError {
  code: string;
  message: string;
  hint?: string;
}

export interface AeeResult<T = unknown> {
  ok: boolean;
  data: T | null;
  error: AeeError | null;
  undo_id: string | null;
}

export function ok<T>(data: T, undoId: string | null = null): AeeResult<T> {
  return { ok: true, data, error: null, undo_id: undoId };
}

export function fail(code: string, message: string, hint?: string): AeeResult<never> {
  return { ok: false, data: null, error: { code, message, hint }, undo_id: null };
}
