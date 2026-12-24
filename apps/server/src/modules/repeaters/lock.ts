/**
 * One list brought in, or every duplicate merged, at a time. Bringing a file in (`bringIn`) and "Merge all"
 * (`mergeAll`) take it and refuse to start while it is held; erasing everything waits for it to be let go.
 */
import { conflict } from "../../core/errors.ts";

export interface ImportLock {
  /** True while a list is being brought in or every duplicate merged. */
  readonly held: boolean;
  /** Takes the lock, or throws a conflict with this message when it is already held. */
  take(message: string): void;
  release(): void;
}

export function createImportLock(): ImportLock {
  let importing = false;
  return {
    get held() {
      return importing;
    },
    take(message) {
      if (importing) throw conflict(message);
      importing = true;
    },
    release() {
      importing = false;
    },
  };
}
