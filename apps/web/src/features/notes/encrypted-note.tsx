/**
 * An encrypted page. Its title and tags are plain and are edited and saved as on any
 * page. Its text is one OpenPGP message: this screen asks for the passphrase or key,
 * decrypts the message in the browser and shows the page. Nothing decrypted is ever
 * sent to the server or written to the browser's storage.
 *
 * Editing: "Edit" makes the text editable. Changes are saved a moment after typing
 * stops, each time as a fresh encryption of the whole page that has been decrypted back
 * and compared before it is sent. "Lock" forgets the text and the passphrase; so do
 * five idle minutes, and leaving the page.
 *
 * A page opened with a key needs that key, unlocked, for every save. So reading and
 * typing here count as use of the key, and it is not forgotten while the page is in use.
 * If a save finds the key locked all the same, the page asks for its passphrase again
 * and then saves; what was typed is never left with no way to save it.
 */
import { encryptedNoteArmor, type NoteDetail, type NoteDoc, type NoteResponse } from "@outpost/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ui/dialog";
import { cryptographyAvailable } from "@/features/encryption/engine";
import { useShelf, useUnlocked } from "@/features/encryption/keys-data";
import { errorMessage } from "@/lib/api";
import { notify } from "@/lib/notify";
import { NoteEditor } from "./editor/note-editor";
import { EncryptedPageLocked } from "./encrypted-locked";
import { EncryptedNotices } from "./encrypted-notices";
import { EncryptedOpenBar } from "./encrypted-open-bar";
import { EncryptedTopBar } from "./encrypted-top-bar";
import { MoveDialog } from "./move-dialog";
import { NoteFooter } from "./note-footer";
import { PageCover, PageTitle } from "./note-header";
import { displayTitle, noteKeys, refreshNotes, saveNote, useNoteActions, useNoteTree } from "./notes-data";
import { PageIcon } from "./page-bits";
import { TagEditor } from "./tag-editor";
import { useEncryptedPage } from "./use-encrypted-page";
import { type PageFields, readDraft, usePageSaver } from "./use-page-saver";

const column = "mx-auto w-full max-w-[calc(43.125rem+2.5rem)] px-5 md:max-w-[calc(43.125rem+7rem)] md:px-14";

export default function EncryptedNote({ note }: { note: NoteDetail }) {
  const client = useQueryClient();
  const actions = useNoteActions();
  const tree = useNoteTree();
  const available = cryptographyAvailable();
  const shelf = useShelf(available);
  const unlocked = useUnlocked();
  const armor = encryptedNoteArmor(note.content) ?? "";

  const [title, setTitle] = useState(note.title);
  const [tags, setTags] = useState(note.tags);
  const [moving, setMoving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [staleDraft, setStaleDraft] = useState(() => readDraft(note.id)?.fields.content !== undefined);

  const fields = useRef({ title, tags });
  fields.current = { title, tags };

  // ── The plain parts: title and tags, saved as on any page. The content is never in this queue. ──
  const { saver, status } = usePageSaver({
    noteId: note.id,
    baseUpdatedAt: note.updatedAt,
    enabled: true,
    collect(keys) {
      const patch: Partial<PageFields> = {};
      if (keys.has("title")) patch.title = fields.current.title;
      if (keys.has("tags")) patch.tags = fields.current.tags;
      return patch;
    },
  });
  const flushPlain = useCallback(() => saver.current?.flush(), [saver]);

  // ── The text: what it needs, opening, saving, locking ──
  const {
    needs,
    openError,
    passphrase,
    setPassphrase,
    opening,
    open,
    editing,
    setEditing,
    text,
    editorRef,
    openRef,
    addressed,
    myKey,
    canEdit,
    lockPage,
    dirty,
    timer,
    saveText,
    onTextChange,
    finishEditing,
    openWithPassphrase,
    openWithKey,
    onEditor,
  } = useEncryptedPage({ note, armor, available, shelf, client, saver });

  // ── Removing the encryption ──
  const removeEncryption = async () => {
    const current = openRef.current;
    if (!current) return;
    setRemoveBusy(true);
    try {
      clearTimeout(timer.current);
      const editor = editorRef.current;
      const content = editor && !editor.isDestroyed ? (editor.getJSON() as NoteDoc) : current.content;
      const queue = saver.current;
      queue?.flush();
      for (let waited = 0; queue && !queue.isClean() && queue.status().kind === "saving" && waited < 100; waited += 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      const { note: saved } = await saveNote(note.id, {
        content,
        baseUpdatedAt: queue?.baseUpdatedAt() ?? note.updatedAt,
        removeEncryption: true,
      });
      dirty.current = false;
      client.setQueryData<NoteResponse>(noteKeys.detail(note.id), (data) =>
        data ? { note: { ...data.note, ...saved, content, encrypted: false } } : data,
      );
      await refreshNotes(client);
      toast(`“${displayTitle(title)}” is no longer encrypted.`);
    } catch (failure) {
      notify.error(errorMessage(failure));
    } finally {
      setRemoveBusy(false);
      setRemoving(false);
    }
  };

  const createSubPage = useCallback(
    (subTitle: string) => actions.create({ parentId: note.id, title: subTitle }, { open: false }),
    [actions, note.id],
  );
  const nothing = useCallback(() => {}, []);

  const textStatus =
    text.kind === "saving"
      ? "Encrypting and saving…"
      : text.kind === "unsaved"
        ? "Not saved yet"
        : text.kind === "error" || text.kind === "key-locked"
          ? "Not saved"
          : null;

  return (
    <article>
      <EncryptedTopBar
        note={note}
        textStatus={textStatus}
        status={status}
        actions={actions}
        open={open}
        setMoving={setMoving}
        setRemoving={setRemoving}
      />

      {note.coverUrl ? <PageCover url={note.coverUrl} editable={false} uploading={false} onChange={nothing} onRemove={nothing} /> : null}

      <div className={`${column} ${note.coverUrl ? "pt-6" : "pt-6 md:pt-12"}`}>
        <EncryptedNotices
          note={note}
          staleDraft={staleDraft}
          setStaleDraft={setStaleDraft}
          status={status}
          text={text}
          open={open}
          saveText={saveText}
        />

        <header>
          {note.icon ? <PageIcon icon={note.icon} className="mb-2 text-[2.5rem]" /> : null}
          <PageTitle
            value={title}
            editable
            onChange={(next) => {
              setTitle(next);
              saver.current?.touch("title");
            }}
            onEnter={() => editorRef.current?.commands.focus("start")}
            onBlur={flushPlain}
          />
          <TagEditor
            tags={tags}
            readOnly={false}
            onChange={(next) => {
              setTags(next);
              saver.current?.touch("tags");
            }}
            onBlur={flushPlain}
            className="mt-3"
          />
        </header>

        <div className="mt-7">
          {open ? (
            <>
              <EncryptedOpenBar
                open={open}
                editing={editing}
                setEditing={setEditing}
                canEdit={canEdit}
                text={text}
                finishEditing={finishEditing}
                saveText={saveText}
                lockPage={lockPage}
                timer={timer}
                dirty={dirty}
              />
              <NoteEditor
                key={editing ? "edit" : "view"}
                noteId={note.id}
                content={open.content}
                editable={editing}
                pictures={false}
                onChange={onTextChange}
                onBlur={nothing}
                onEditor={onEditor}
                createSubPage={createSubPage}
              />
            </>
          ) : (
            <EncryptedPageLocked
              available={available}
              needs={needs}
              openError={openError}
              passphrase={passphrase}
              setPassphrase={setPassphrase}
              opening={opening}
              openWithPassphrase={openWithPassphrase}
              openWithKey={openWithKey}
              addressed={addressed}
              myKey={myKey}
              unlocked={unlocked}
              shelf={shelf}
            />
          )}
        </div>

        <NoteFooter
          backlinks={note.backlinks}
          subPages={note.children}
          canAddSubPage
          onNewSubPage={() => void actions.create({ parentId: note.id })}
        />
      </div>

      {moving && tree.data ? <MoveDialog page={note} index={tree.data} onClose={() => setMoving(false)} /> : null}
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title="Remove the encryption from this page?"
        description="The text will be stored on Outpost as plain text again: anyone on your network can read it, it is searchable, and it goes into backups and onto portable drives in the clear. You can encrypt it again afterwards, with a new passphrase if you like."
        confirmLabel="Remove encryption"
        loading={removeBusy}
        onConfirm={() => void removeEncryption()}
      />
    </article>
  );
}
