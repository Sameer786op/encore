import { TimeoutError } from "./deadline";

// Telling a lost connection from a real refusal. The two are handled in opposite ways: a song that YouTube won't
// send is over with, while one the internet went away from only has to wait.

/** how Node's fetch fails when it can't reach a server, or when the connection breaks part-way through an answer */
const NETWORK_TROUBLE =
  /fetch failed|terminated|other side closed|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ECONNABORTED|EPIPE|ETIMEDOUT|ENETUNREACH|ENETDOWN|EHOSTUNREACH|EADDRNOTAVAIL|UND_ERR_(?:CONNECT|SOCKET|HEADERS|BODY)|socket hang up|didn't answer within|stopped sending|stopped arriving/i;

/** whether these words are about the connection rather than about the song */
export const saysNetworkTrouble = (message: string): boolean => NETWORK_TROUBLE.test(message);

/** whether something failed because the connection did, or was too slow; Node often says why only in the error's cause */
export function isNetworkTrouble(error: unknown): boolean {
  for (let e = error, depth = 0; e instanceof Error && depth < 4; e = e.cause, depth++) {
    if (e instanceof TimeoutError || saysNetworkTrouble(`${e.message} ${(e as NodeJS.ErrnoException).code ?? ""}`)) return true;
  }
  return false;
}

/** how long to wait before the next go: a moment at first, then longer, and never more than five seconds */
export const pauseBefore = (tries: number, first = 400): number => Math.min(5_000, first * 2 ** Math.max(0, tries - 1));

/** a request that waits for a lost connection to come back, for a while: whoever asked keeps its place meanwhile */
export async function patientFetch(input: string | URL | Request, init: RequestInit = {}, patienceMs = 10_000, firstMs = 400): Promise<Response> {
  const from = Date.now();
  for (let tries = 1; ; tries++) {
    try {
      return await fetch(input, init);
    } catch (error) {
      const over = () => init.signal?.aborted || Date.now() - from >= patienceMs;
      if (!isNetworkTrouble(error) || over()) throw error;
      await rest(pauseBefore(tries, firstMs), init.signal ?? undefined);
      if (over()) throw error;
    }
  }
}

/** a wait that ends early when `signal` says so */
export function rest(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}
