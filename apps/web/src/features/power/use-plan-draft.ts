/** The draft of a power plan the page edits, and its saving. */
import type { PowerPlan, PowerPlanInput } from "@outpost/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { inputOf, isConflict, useSavePowerPlan } from "./data";

const SAVE_AFTER_MS = 700;

/**
 * Keeps a draft of the plan and saves it a moment after the last change, one save at a
 * time so that an older one never lands after a newer one. What is waiting is saved at
 * once when the page is hidden or closed, and when it is left.
 *
 * Each save says which version it was made from (`baseUpdatedAt`: the plan's time when it
 * was opened, then as this page last saved it). If another tab or device has saved since,
 * the server refuses, nothing is saved over the other version, saving stops, and the page
 * asks which to keep.
 */
export function useDraft(plan: PowerPlan | undefined, refetch: () => Promise<PowerPlan | undefined>) {
  const save = useSavePowerPlan(plan?.id ?? "");
  const { mutateAsync } = save;
  const [draft, setDraft] = useState<PowerPlanInput | null>(null);
  const [conflict, setConflict] = useState<{ updatedAt: number } | null>(null);
  const pending = useRef<PowerPlanInput | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSave = useRef<Promise<void>>(Promise.resolve());
  const base = useRef<number | undefined>(undefined);
  const stopped = useRef(false);
  const inFlight = useRef(0);
  const loadedId = useRef<string | null>(null);
  useEffect(() => {
    if (plan && loadedId.current !== plan.id) {
      loadedId.current = plan.id;
      base.current = plan.updatedAt;
      setDraft(inputOf(plan));
    }
  }, [plan]);
  /** Saves what is waiting; resolves once it is saved (or at once when nothing is waiting). */
  const flush = useCallback(
    (leaving = false) => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      const send = async () => {
        // A plan always has a name: one emptied while typing waits for the next.
        const waiting = pending.current;
        if (stopped.current || !waiting?.name.trim()) return;
        pending.current = null;
        // A save leaving the page while another is under way cannot know the version that one will make, so it goes without.
        const baseUpdatedAt = leaving && inFlight.current > 0 ? undefined : base.current;
        inFlight.current += 1;
        try {
          const saved = await mutateAsync({ body: { ...waiting, name: waiting.name.trim(), baseUpdatedAt }, leaving });
          base.current = Math.max(base.current ?? 0, saved.updatedAt);
        } catch (error) {
          if (isConflict(error)) {
            stopped.current = true;
            pending.current ??= waiting;
            setConflict({ updatedAt: Number(error.details?.updatedAt) || Date.now() });
          }
        } finally {
          inFlight.current -= 1;
        }
      };
      // A page being hidden or closed may not run again, so its save goes now rather than after the one under way.
      const next = leaving ? send() : lastSave.current.then(send);
      lastSave.current = next;
      return next;
    },
    [mutateAsync],
  );
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === "hidden") void flushRef.current(true);
    };
    const closing = () => void flushRef.current(true);
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", closing);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", closing);
      void flushRef.current();
    };
  }, []);
  const change = (next: PowerPlanInput) => {
    setDraft(next);
    pending.current = next;
    if (timer.current) clearTimeout(timer.current);
    if (!stopped.current) timer.current = setTimeout(() => void flushRef.current(), SAVE_AFTER_MS);
  };
  /** Drops what is waiting: the plan is being deleted. */
  const discard = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    pending.current = null;
  };
  /** After a conflict: save this page's version over the other one. */
  const keepMine = () => {
    if (!conflict || !draft) return;
    base.current = conflict.updatedAt;
    stopped.current = false;
    pending.current = draft;
    setConflict(null);
    void flushRef.current();
  };
  /** After a conflict: drop this page's changes and show the other version. */
  const takeTheirs = async () => {
    const fresh = await refetch();
    if (!fresh) return;
    pending.current = null;
    base.current = fresh.updatedAt;
    stopped.current = false;
    setDraft(inputOf(fresh));
    setConflict(null);
  };
  const state =
    draft && !draft.name.trim()
      ? "unnamed"
      : conflict
        ? "conflict"
        : pending.current || save.isPending
          ? "saving"
          : save.isError
            ? "failed"
            : "saved";
  return { draft, change, state, flush, discard, conflict, keepMine, takeTheirs };
}
