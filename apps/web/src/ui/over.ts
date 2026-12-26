/** For what is pressed outside a dialog: nothing, on what stays over it (`data-over`), the snackbar, whose undo leaves it open, and the
 * banner of a recording, which can be stopped wherever the user is. */
export const pressedOutside = (e: { target: EventTarget | null; preventDefault(): void }) => void ((e.target as Element).closest("[data-over]") && e.preventDefault());
