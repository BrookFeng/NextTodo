// What the reminders, the widgets and the calendar share: their updates go in turn, and what changes what they
// show asks the session watched (watch.ts) to bring them up to date.

/** Updates and clearing go one at a time, across sessions too: an update may wait for the user to
 * answer the permission prompt, and a session's clearing up must not come after the next one's
 * first update. */
let queue: Promise<unknown> = Promise.resolve();
export function inTurn<T>(f: () => Promise<T>) {
  const done = queue.then(f);
  // eslint-disable-next-line no-restricted-syntax -- the caller hears of the failure from `done`; the next goes on
  queue = done.catch(() => {});
  return done;
}

/** Once every update asked for so far is through. */
export const allDone = () => queue;

/** How the session being watched brings what the system shows up to date. */
export interface Watched {
  /** Once the changes settle. */
  changed(): void;
  /** At once, should some be waiting to settle. */
  now(): void;
  /** Writes the calendar, where there is one. */
  writeCalendar?(): Promise<unknown>;
}

/** None once it has stopped, so that nothing asked of a session that has ended, such as while the permission
 * prompt waited, writes its tasks. */
let watched: Watched | undefined;

export const session = () => watched;

export const begin = (w: Watched) => {
  watched = w;
};

/** The next session may have started watching already. */
export const end = (w: Watched) => {
  if (watched === w) watched = undefined;
};
