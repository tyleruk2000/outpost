/**
 * Writing while the server is out of reach: a check-in, or a new page of notes, kept on
 * this phone and sent when Outpost is back (`outbox.ts`). The list of what is waiting is
 * shown here and on "On this device". Nothing here asks the server.
 *
 * What is typed and not yet kept is a draft, kept on this device as it is typed
 * (`outpost.kept.draft`), so that a reload, the app being closed, or the server coming
 * back does not take it away. While there is one, the kept app stays in front should the
 * server come back (`hold.ts`).
 */
import type { CheckInStatus } from "@outpost/shared";
import { CircleAlert, ShieldCheck } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { toast } from "sonner";
import { Page, Section } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/input";
import { setDeviceName, useDeviceName } from "@/features/board/data";
import { readStored, writeStored } from "@/lib/device-storage";
import { notify } from "@/lib/notify";
import { DEVICE } from "./device";
import { useHoldWhileWriting } from "./hold";
import { addCheckIn, addPage } from "./outbox";
import { OutboxList } from "./outbox-list";
import { outOfRoomMessage } from "./store";

/** What was typed on Write and not yet kept. */
interface Draft {
  name?: string;
  place?: string;
  words?: string;
  title?: string;
  text?: string;
}
const DRAFT_KEY = "outpost.kept.draft";
const isDraft = (value: unknown): value is Draft =>
  typeof value === "object" && value !== null && Object.values(value).every((part) => typeof part === "string");
const readDraft = (): Draft => readStored(DRAFT_KEY, isDraft, {});

/** A part of the draft: read from the device once, kept there as it changes, and gone from there once empty. */
function useDraft(part: keyof Draft, fallback = ""): [string, (next: string) => void] {
  const [value, setValue] = useState(() => readDraft()[part] ?? fallback);
  useEffect(() => {
    const { [part]: _, ...rest } = readDraft();
    writeStored(DRAFT_KEY, value && value !== fallback ? { ...rest, [part]: value } : rest);
  }, [part, value, fallback]);
  return [value, setValue];
}

function failed(error: unknown) {
  notify.error(outOfRoomMessage(error) ?? `This ${DEVICE} could not keep it. Nothing was written.`);
}

function CheckInForm() {
  const stored = useDeviceName();
  const [name, setName] = useDraft("name", stored ?? "");
  const [place, setPlace] = useDraft("place");
  const [words, setWords] = useDraft("words");
  const [pending, setPending] = useState<CheckInStatus | null>(null);
  useHoldWhileWriting(Boolean(place.trim() || words.trim() || name.trim() !== (stored ?? "").trim()));

  const send = async (status: CheckInStatus, event?: FormEvent) => {
    event?.preventDefault();
    const author = name.replace(/\s+/g, " ").trim().slice(0, 40);
    if (!author) {
      notify.error("Write your name first.");
      return;
    }
    if (status === "other" && !words.trim()) {
      notify.error("Write a few words, or choose I'm safe or I need help.");
      return;
    }
    setPending(status);
    try {
      if (author !== stored) setDeviceName(author);
      await addCheckIn({ author, status, body: words.trim(), place: place.trim() || null });
      toast.success("Kept on this phone. It goes on the board when Outpost is back in reach.");
      setWords("");
      setPlace("");
    } catch (error) {
      failed(error);
    } finally {
      setPending(null);
    }
  };

  return (
    <form onSubmit={(event) => void send("safe", event)} className="grid gap-3">
      <Field label="Your name">
        {(ids) => <Input {...ids} value={name} maxLength={40} onChange={(event) => setName(event.target.value)} autoComplete="off" />}
      </Field>
      <Field label="Where you are, in a few words" optional>
        {(ids) => <Input {...ids} value={place} maxLength={120} onChange={(event) => setPlace(event.target.value)} autoComplete="off" />}
      </Field>
      <Field label="Your words" optional>
        {(ids) => <Textarea {...ids} rows={2} value={words} maxLength={2000} onChange={(event) => setWords(event.target.value)} />}
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" size="lg" loading={pending === "safe"}>
          <ShieldCheck aria-hidden /> I'm safe
        </Button>
        <Button size="lg" variant="secondary" className="text-danger" loading={pending === "help"} onClick={() => void send("help")}>
          <CircleAlert aria-hidden /> I need help
        </Button>
        <Button size="lg" variant="ghost" loading={pending === "other"} onClick={() => void send("other")}>
          Just my words
        </Button>
      </div>
    </form>
  );
}

function PageForm() {
  const [title, setTitle] = useDraft("title");
  const [text, setText] = useDraft("text");
  const [busy, setBusy] = useState(false);
  useHoldWhileWriting(Boolean(title.trim() || text.trim()));
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim() && !text.trim()) return;
    setBusy(true);
    try {
      await addPage({ title: title.trim(), text });
      toast.success("Kept on this phone. It becomes a new page in Notes when Outpost is back in reach.");
      setTitle("");
      setText("");
    } catch (error) {
      failed(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={(event) => void submit(event)} className="grid gap-3">
      <Field label="Title">
        {(ids) => <Input {...ids} value={title} maxLength={300} onChange={(event) => setTitle(event.target.value)} />}
      </Field>
      <Field label="Text" hint="Plain text. Pictures, links to other pages and formatting can be added once it is in Notes.">
        {(ids) => <Textarea {...ids} rows={8} value={text} onChange={(event) => setText(event.target.value)} />}
      </Field>
      <div>
        <Button type="submit" variant="primary" loading={busy} disabled={!title.trim() && !text.trim()}>
          Keep the page
        </Button>
      </div>
    </form>
  );
}

export default function WriteScreen() {
  return (
    <Page width="reading">
      <h1 className="font-title text-title text-ink">Write while out of reach</h1>
      <p className="mt-2 max-w-[60ch] text-ink-muted">
        A check-in or a new page is kept on this {DEVICE} and sent when Outpost is next in reach. A page kept on this {DEVICE} can be
        changed from its own screen, with Edit.
      </p>
      <Section title="Check in" className="mt-8">
        <CheckInForm />
      </Section>
      <Section title="A new page">
        <PageForm />
      </Section>
      <Section title="Waiting to be sent">
        <OutboxList />
      </Section>
    </Page>
  );
}
