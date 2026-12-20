/**
 * The Library's Learning tab: for the learner chosen, or for everyone, the courses they
 * have opened in the reference collections, where they got to, how many pages are done
 * and how long they spent this week; then every other reference collection held, not
 * started, since every one of them counts. Printable, for a household that wants a
 * record on paper (what was done only). See docs/learning.md.
 */
import { aboutTime, CATALOG_CATEGORIES, JUST_ME, type LearningCourse, type LearningUnstarted, learnerLabel } from "@outpost/shared";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { EmptyState, ErrorState, Joined, Notice, Rows, Section } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { PdfActions } from "@/features/library/made/pdf-actions";
import { kitPdfOf, useKitPdf } from "@/features/print-kit/use-kit-pdf";
import { deviceRegion, likelyPaperFor } from "@/lib/region";
import { plural, timeAgo } from "@/lib/utils";
import { readerAt, useProgress } from "./data";
import { type LearningDevice, setRecording, useLearningDevice } from "./device";
import { AskWhoDialog, useLearnerNames, WhoseSwitch } from "./learner-switch";
import { progressKitDocument, progressTitle, topicsWords } from "./progress-document";
import { choose } from "./reader-controls";

function Facts({ parts }: { parts: ReactNode[] }) {
  return (
    <p className="mt-0.5 text-small text-ink-muted">
      <Joined parts={parts} />
    </p>
  );
}

/** One learner's progress in one course. `heading` is what the row is named by: the course, or the learner. */
function CourseRow({ course, heading }: { course: LearningCourse; heading: "course" | "learner" }) {
  const topics = topicsWords(course);
  const name = learnerLabel(course.learner);
  return (
    <li className="flex flex-wrap items-start gap-x-4 gap-y-2 py-3.5">
      <div className="min-w-0 flex-1 basis-64">
        <h3 className="font-title text-lead text-ink">{heading === "course" ? course.title : name}</h3>
        <p className="mt-0.5 text-small text-ink">
          Got to “{course.last.title}”, {timeAgo(course.last.at)}
        </p>
        <Facts
          parts={[
            <span key="opened" className="tabular">
              {plural(course.pagesOpened, "page")} opened
            </span>,
            // Videos played through are among the pages done: said apart where there are any.
            ...(course.videosWatched > 0
              ? [
                  <span key="done" className="tabular">
                    {plural(course.pagesDone - course.videosWatched, "page")} marked done
                  </span>,
                  <span key="videos" className="tabular">
                    {plural(course.videosWatched, "video")} watched
                  </span>,
                ]
              : [
                  <span key="done" className="tabular">
                    {course.pagesDone} done
                  </span>,
                ]),
            course.secondsThisWeek === 0 ? "not opened this week" : `${aboutTime(course.secondsThisWeek)} this week`,
          ]}
        />
        {topics ? <p className="mt-1 text-small text-ink-muted">{topics}</p> : null}
        {course.collectionId ? null : (
          <p className="mt-1 text-small text-ink-muted">
            Not installed now. The progress is kept, and carries on if it is installed again.
          </p>
        )}
      </div>
      {course.collectionId ? (
        <Button asChild size="sm">
          <Link
            to={readerAt(course.collectionId, course.last.path)}
            onClick={() => choose(course.learner)}
            aria-label={`Carry on where ${name} left off in ${course.title}: ${course.last.title}`}
          >
            Carry on
          </Link>
        </Button>
      ) : null}
    </li>
  );
}

/** What the group is called for collections the catalogue gives no category: added by hand, or under one since dropped. */
const OTHER_COLLECTIONS = "Other collections";

/**
 * Collections by the catalogue's categories, in the catalogue's own order, each in the
 * order given (the server sends them by title); what has no category comes last. A
 * category with nothing in it is left out.
 */
function byCategory(items: LearningUnstarted[]): Array<{ slug: string; label: string; items: LearningUnstarted[] }> {
  const known = new Set<string>(CATALOG_CATEGORIES.map((category) => category.slug));
  const groups = [
    ...CATALOG_CATEGORIES.map((category) => ({
      slug: category.slug as string,
      label: category.label as string,
      items: items.filter((item) => item.category === category.slug),
    })),
    { slug: "other", label: OTHER_COLLECTIONS, items: items.filter((item) => item.category === null || !known.has(item.category)) },
  ];
  return groups.filter((group) => group.items.length > 0);
}

/**
 * A reference collection held that no one asked about has opened yet: what it is, that
 * it has not been started, and a way into the reader. Its category is the heading it is
 * listed under. For one learner it
 * is "Start", which makes this device record for them, as "Carry on" does; for everyone
 * it is "Open", which leaves the device's learner as it is, and where the device has no
 * learner yet asks who is learning first (`onAsk`), so that a collection is not read with
 * nothing recorded and no word said.
 */
function UnstartedRow({ item, learner, onAsk }: { item: LearningUnstarted; learner: string | null; onAsk?: () => void }) {
  return (
    <li className="flex flex-wrap items-start gap-x-4 gap-y-2 py-3.5">
      <div className="min-w-0 flex-1 basis-64">
        {/* Under "Not started" and its category. */}
        <h4 className="font-title text-lead text-ink">{item.title}</h4>
        {item.description ? <p className="mt-0.5 line-clamp-2 max-w-[70ch] text-small text-ink">{item.description}</p> : null}
        <Facts parts={["Not started"]} />
        {item.available ? null : (
          <p className="mt-1 text-small text-ink-muted">The drive it is on is not connected, so it cannot be opened now.</p>
        )}
      </div>
      {!item.available ? null : learner === null && onAsk ? (
        <Button size="sm" onClick={onAsk} aria-label={`Open ${item.title} in the reader`}>
          Open
        </Button>
      ) : (
        <Button asChild size="sm">
          {learner === null ? (
            <Link to={readerAt(item.collectionId, "")} aria-label={`Open ${item.title} in the reader`}>
              Open
            </Link>
          ) : (
            <Link
              to={readerAt(item.collectionId, "")}
              onClick={() => choose(learner)}
              aria-label={`Start ${item.title}, recorded for ${learnerLabel(learner)}`}
            >
              Start
            </Link>
          )}
        </Button>
      )}
    </li>
  );
}

const exploreLink = (
  <Link to="/explore" className="text-primary underline underline-offset-2">
    Explore
  </Link>
);

/** Every reference collection held that the learner (or no one) has opened yet, or why there is none. */
function NotStarted({
  items,
  whose,
  device,
  anyHeld,
  onAsk,
}: {
  items: LearningUnstarted[];
  whose: string | null;
  device: LearningDevice;
  anyHeld: boolean;
  /** Asks who is learning before opening one, where this device has no learner yet. */
  onAsk: (item: LearningUnstarted) => void;
}) {
  const name = whose === null ? null : learnerLabel(whose);
  if (items.length === 0) {
    return (
      <Section className="mt-8" title="Not started">
        <p className="text-small text-ink-muted">
          {!anyHeld
            ? "No reference collection is held now. "
            : name === null
              ? "Every reference collection held has been opened by someone. "
              : `${name} has opened every reference collection held. `}
          More can be found in {exploreLink}.
        </p>
      </Section>
    );
  }
  const recordsHere = device.recording && device.learner !== null;
  const description =
    whose === null
      ? recordsHere
        ? `No one has opened these yet. Open reads one in the reader; this device records it for ${learnerLabel(device.learner!)}.`
        : device.recording
          ? "No one has opened these yet. Open asks who is learning, then reads one in the reader."
          : "No one has opened these yet. Open reads one in the reader; nothing is recorded while recording is off on this device."
      : recordsHere && device.learner === whose
        ? `Start opens one in the reader, where what ${name} reads is recorded.`
        : `Start opens one in the reader, and this device records for ${name} from then on.`;
  const groups = byCategory(items);
  const listName = whose === null ? "Reference collections no one has started" : `Reference collections ${name} has not started`;
  return (
    <Section
      className="mt-8"
      title="Not started"
      description={
        groups.length > 1 ? (
          <>
            {description}{" "}
            <span className="tabular">
              {plural(items.length, "collection")} in {groups.length} groups.
            </span>
          </>
        ) : (
          description
        )
      }
    >
      {groups.map((group) => (
        <section key={group.slug} className="mt-6 first-of-type:mt-0" aria-labelledby={`learning-not-started-${group.slug}`}>
          <h3 id={`learning-not-started-${group.slug}`} className="mb-1.5 text-body font-semibold text-ink">
            {group.label}
          </h3>
          <Rows aria-label={`${listName}: ${group.label}`}>
            {group.items.map((item) => (
              <UnstartedRow
                key={item.archive}
                item={item}
                learner={whose}
                onAsk={whose === null && device.recording && device.learner === null ? () => onAsk(item) : undefined}
              />
            ))}
          </Rows>
        </section>
      ))}
    </Section>
  );
}

function Loading() {
  return (
    <ul className="mt-5 divide-y divide-border border-y border-border" aria-busy aria-label="Loading progress">
      {[0, 1, 2].map((row) => (
        <li key={row} className="grid gap-2 py-4" aria-hidden>
          <Skeleton className="h-5 w-64 max-w-full" />
          <Skeleton className="h-3.5 w-80 max-w-[80%]" />
        </li>
      ))}
    </ul>
  );
}

export default function LearningPanel() {
  const device = useLearningDevice();
  // This device's learner first; everyone where no one has been chosen here.
  const [whose, setWhose] = useState<string | null>(() => device.learner);
  const progress = useProgress(whose === null ? { everyone: true } : { learner: whose });
  const [now] = useState(() => Date.now());
  const courses = progress.data?.courses ?? [];
  const notStarted = progress.data?.notStarted ?? [];
  const anyHeld = notStarted.length > 0 || courses.some((course) => course.collectionId !== null);
  // Made on this device with the print kit.
  const make = useCallback(() => progressKitDocument(courses, whose, now, likelyPaperFor(deviceRegion())), [courses, whose, now]);
  const made = useKitPdf(courses.length > 0 ? make : null, {
    title: progressTitle(whose, now),
    kind: "Learning progress",
    from: { what: "the Library's learning progress", path: "/library?tab=learning" },
  });
  const byCourse = useMemo(() => {
    const groups = new Map<string, LearningCourse[]>();
    for (const course of courses) groups.set(course.archive, [...(groups.get(course.archive) ?? []), course]);
    return [...groups.values()];
  }, [courses]);

  const navigate = useNavigate();
  const names = useLearnerNames(null);
  /** What "Who is learning?" is being asked for: a collection about to be opened, or the device alone. */
  const [asking, setAsking] = useState<LearningUnstarted | "device" | null>(null);
  /** This device records for them from now on, and the view shows theirs. */
  const pick = (name: string) => {
    choose(name);
    setWhose(name);
  };

  return (
    <div className="mt-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <WhoseSwitch value={whose} onChange={setWhose} />
        {device.recording && device.learner !== null ? (
          <p className="min-w-0 flex-1 basis-64 text-small text-ink-muted">
            This device records progress for {learnerLabel(device.learner)}.
          </p>
        ) : null}
      </div>
      {!device.recording ? (
        <Notice tone="warning" className="mt-3 max-w-[70ch]" title="Recording is off on this device">
          <p>Nothing read on this device is recorded until it is turned on again.</p>
          <div className="mt-2">
            <Button size="sm" onClick={() => setRecording(true)}>
              Record on this device
            </Button>
          </div>
        </Notice>
      ) : device.learner === null ? (
        <Notice tone="warning" className="mt-3 max-w-[70ch]" title="Nothing is recorded on this device yet">
          <p>Say who is learning on it. What they read in the reference collections is recorded from then on.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {names.map((name) => (
              <Button key={name} size="sm" onClick={() => pick(name)} aria-label={`Record for ${name} on this device`}>
                {name}
              </Button>
            ))}
            <Button size="sm" onClick={() => pick("")} aria-label={`Record for ${JUST_ME} on this device`}>
              {JUST_ME}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setAsking("device")}>
              Someone else…
            </Button>
          </div>
        </Notice>
      ) : null}
      <p className="mt-3 max-w-[70ch] text-small text-ink">
        Every reference collection counts: a page read in the reader is recorded, in an encyclopaedia, a video channel or a manual as in a
        course. Books, PDFs, maps and other documents are not.
      </p>
      <p className="mt-2 max-w-[70ch] text-small text-ink-muted">
        Where each learner got to in the reference collections, as the reader recorded it. Anyone in the house can see everyone's progress,
        and a name is not proof of who was holding the device. It is not searched and never sent to a model.
      </p>

      {progress.isPending ? (
        <Loading />
      ) : progress.isError ? (
        <div className="mt-6">
          <ErrorState error={progress.error} onRetry={() => progress.refetch()} />
        </div>
      ) : courses.length === 0 && notStarted.length === 0 ? (
        <EmptyState
          title="No reference collections held yet"
          seed={14}
          compact
          className="mt-6"
          action={
            <Button asChild variant="primary">
              <Link to="/explore">Find collections in Explore</Link>
            </Button>
          }
        >
          Only reference collections are recorded as learning: courses such as Khan Academy or PhET, encyclopaedias, video channels and
          manuals. Get one from Explore, and it is listed here to start.
        </EmptyState>
      ) : courses.length === 0 ? (
        <div className="mt-6">
          <h2 className="text-lead font-semibold text-ink">
            {whose === null ? "No progress recorded yet" : `Nothing recorded for ${learnerLabel(whose)} yet`}
          </h2>
          <p className="mt-0.5 max-w-[70ch] text-small text-ink-muted">
            {whose === null
              ? "Open any collection below and say who is learning. The pages opened, and those marked done, are then listed here."
              : `Start any collection below. The pages ${learnerLabel(whose)} opens, and those marked done, are then listed here.`}
          </p>
        </div>
      ) : whose !== null ? (
        <Rows className="mt-5" aria-label={`Courses ${learnerLabel(whose)} has opened`}>
          {courses.map((course) => (
            <CourseRow key={course.archive} course={course} heading="course" />
          ))}
        </Rows>
      ) : (
        byCourse.map((group) => (
          <section key={group[0]!.archive} className="mt-7 first-of-type:mt-5" aria-labelledby={`learning-${group[0]!.archive}`}>
            <h2 id={`learning-${group[0]!.archive}`} className="mb-2 text-lead font-semibold text-ink">
              {group[0]!.title}
            </h2>
            <Rows>
              {group.map((course) => (
                <CourseRow key={course.learner} course={course} heading="learner" />
              ))}
            </Rows>
          </section>
        ))
      )}

      {progress.isSuccess && (courses.length > 0 || notStarted.length > 0) ? (
        <NotStarted items={notStarted} whose={whose} device={device} anyHeld={anyHeld} onAsk={setAsking} />
      ) : null}
      <AskWhoDialog
        open={asking !== null}
        onOpenChange={(open) => {
          if (!open) setAsking(null);
        }}
        what={asking !== null && asking !== "device" ? asking.title : "the reference collections"}
        onChoose={(name) => {
          const opening = asking !== null && asking !== "device" ? asking : null;
          setAsking(null);
          pick(name);
          if (opening) navigate(readerAt(opening.collectionId, ""));
        }}
        onUnrecorded={
          asking !== null && asking !== "device"
            ? () => {
                const opening = asking;
                setAsking(null);
                navigate(readerAt(opening.collectionId, ""));
              }
            : undefined
        }
      />

      {courses.length > 0 ? (
        <Section className="mt-8" title="On paper" description="A record of what has been covered, as a PDF to print or keep.">
          {made.status === "making" ? <p className="mb-3 text-small text-ink-muted">Making the PDF…</p> : null}
          {made.status === "failed" ? (
            <Notice tone="danger" className="mb-3">
              The PDF could not be made: {made.error}
            </Notice>
          ) : null}
          <PdfActions
            pdf={kitPdfOf(made)}
            confirm={{
              title: "Add this record to the library?",
              description:
                "Progress itself is kept out of search. A PDF in the library is searched like any other document, goes into every backup and onto portable drives, and does not change when the progress does.",
            }}
          />
        </Section>
      ) : null}
    </div>
  );
}
