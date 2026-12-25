/**
 * Screens of the kept app that hold something a person is writing say so here, so that
 * the server coming back does not swap the whole app out from under them.
 *
 * The rule mirrors the one for losing the server (`reach.tsx`): the screen that is open
 * stays as it is. With nothing being written, the full app comes back by itself as before.
 * With something on screen not yet kept or sent, the kept app stays and asks: carry on
 * here, or open the full app. It also goes once the person moves to another screen.
 */
import { createContext, useContext, useEffect, useId } from "react";

export interface Holds {
  /**
   * Says whether the screen with this id holds unsent writing now, and how to keep what it
   * holds at once (before the full app is opened, so that what was typed last is sent too).
   */
  set: (id: string, held: boolean, keepNow?: () => Promise<void>) => void;
}

export const HoldContext = createContext<Holds>({ set: () => {} });

/** Keeps the kept app in front while `held` is true, should the server come back meanwhile. */
export function useHoldWhileWriting(held: boolean, keepNow?: () => Promise<void>): void {
  const id = useId();
  const { set } = useContext(HoldContext);
  useEffect(() => {
    set(id, held, keepNow);
  }, [id, held, keepNow, set]);
  useEffect(() => () => set(id, false), [id, set]);
}
