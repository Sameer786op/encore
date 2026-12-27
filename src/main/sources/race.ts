/**
 * The first of `ways` that works. Each sets out `apart` ms after the one before it, or at once when that one fails, so a
 * good first way is usually the only one tried; the others are called off as soon as one has worked.
 */
export function firstToWork<W, T>(ways: W[], go: (way: W, signal: AbortSignal) => Promise<T>, apart: number, stop?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const controls: AbortController[] = [];
    const errors: unknown[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    let over = false;
    const end = (settle: () => void, winner = -1) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      stop?.removeEventListener("abort", onStop);
      controls.forEach((control, i) => i !== winner && control.abort());
      settle();
    };
    const onStop = () => end(() => reject(stop!.reason));
    const next = () => {
      clearTimeout(timer);
      const at = controls.length;
      if (over || at >= ways.length) return;
      const control = new AbortController();
      controls.push(control);
      timer = setTimeout(next, apart);
      go(ways[at], control.signal).then(
        (value) => end(() => resolve(value), at),
        (error) => {
          errors.push(error);
          if (errors.length === ways.length) end(() => reject(new AggregateError(errors, "None of the ways worked")));
          else next();
        },
      );
    };
    if (ways.length === 0) return reject(new AggregateError([], "There was no way to try"));
    if (stop?.aborted) return reject(stop.reason);
    stop?.addEventListener("abort", onStop, { once: true });
    next();
  });
}
