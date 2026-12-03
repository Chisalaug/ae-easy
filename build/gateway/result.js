export function ok(data, undoId = null) {
    return { ok: true, data, error: null, undo_id: undoId };
}
export function fail(code, message, hint) {
    return { ok: false, data: null, error: { code, message, hint }, undo_id: null };
}
