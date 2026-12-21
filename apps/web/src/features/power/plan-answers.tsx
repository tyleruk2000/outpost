/** A power plan's answers: what is used and made in a day, how long the battery lasts, the peak currents, the chart of three days and the table of months. */
import { MONTHS, type PowerPlanInput } from "@outpost/shared";
import { Notice, Section } from "@/components/page";
import { Table } from "@/components/ui/table";
import type { PlanAnswers } from "./calc/plan";
import { assumptions, type simulate } from "./calc/plan";
import { ESTIMATE, hoursText } from "./document";
import { Answer, Answers, Basis, figure } from "./inputs";
import { SocChart } from "./soc-chart";

export function AnswersSection({
  draft,
  answers,
  month,
  run,
  hasAc,
}: {
  draft: PowerPlanInput;
  answers: PlanAnswers;
  /** The month the chart is drawn for, and the three days worked out for it. */
  month: number | null;
  run: ReturnType<typeof simulate>;
  hasAc: boolean;
}) {
  const floor = 1 - draft.battery.usableDod;
  const over = [
    answers.peak.battery.over ? `more than the ${figure(answers.peak.battery.limit!, 0)} A the battery is rated to give` : null,
    answers.peak.cable.over ? `more than the cable's ${figure(answers.peak.cable.limit!, 0)} A rating` : null,
  ].filter(Boolean);
  return (
    <Section title="Answers" description={ESTIMATE}>
      <Answers>
        <Answer
          label="Used in a day"
          detail={`An average of ${figure(answers.averageW, 1)} W from the battery${hasAc ? `, the inverter's losses and its own draw (${figure(answers.inverterIdleWh, 0)} Wh) included` : ""}.`}
        >
          {figure(answers.dailyUseWh, 0)} Wh
        </Answer>
        <Answer
          label="Runs with no charging"
          detail={`${figure(answers.bank.deliveredWh, 0)} Wh can be taken out of ${figure(answers.bank.wattHours, 0)} Wh rated.`}
        >
          {hoursText(answers.runtimeHours)}
        </Answer>
        <Answer label="Days of autonomy">{answers.daysOfAutonomy === null ? "No loads yet" : figure(answers.daysOfAutonomy, 1)}</Answer>
        <Answer
          label="Made in a day"
          detail={
            answers.worstMonth === null
              ? "Give the peak sun hours under Charging for the solar's share."
              : `Solar from ${figure(Math.min(...answers.months.filter((item) => item.sunHours !== null).map((item) => item.solarWh)), 0)} Wh in ${MONTHS[answers.worstMonth]} to ${figure(Math.max(...answers.months.map((item) => item.solarWh)), 0)} Wh.${answers.chargerWh > 0 ? ` The charger adds ${figure(answers.chargerWh, 0)} Wh.` : ""}`
          }
        >
          {answers.worstMonth === null && answers.chargerWh === 0
            ? "No charging given"
            : `${figure(answers.months[answers.worstMonth ?? 0]!.solarWh + answers.chargerWh, 0)} Wh in the worst month`}
        </Answer>
        <Answer
          label="Solar to break even"
          detail={
            answers.breakEvenArrayW !== null
              ? `In ${MONTHS[answers.worstMonth!]}, the month with the least sun, with no charger. You have ${figure(draft.solar.arrayWatts, 0)} W.`
              : undefined
          }
        >
          {answers.breakEvenArrayW === null
            ? answers.dailyUseWh === 0
              ? "No loads yet"
              : "Give the peak sun hours"
            : Number.isFinite(answers.breakEvenArrayW)
              ? `${figure(answers.breakEvenArrayW, 0)} W of panels`
              : "No amount: that month has no sun"}
        </Answer>
        <Answer
          label="Peak current from the battery"
          detail={
            answers.peak.battery.limit === null && answers.peak.cable.limit === null
              ? "Not checked: give the battery's rated discharge current and the cable's rating below, from their makers."
              : over.length > 0
                ? `That is ${over.join(" and ")}.`
                : "Within the limits given."
          }
        >
          {figure(answers.peak.dischargeA, 1)} A
        </Answer>
        <Answer
          label="Peak charge current"
          detail={
            answers.peak.charge.limit === null
              ? "Not checked: give the battery's rated charge current below."
              : answers.peak.charge.over
                ? `More than the ${figure(answers.peak.charge.limit, 0)} A the battery is rated to take. A charge controller or charger set to a lower current keeps it within.`
                : "Within the battery's rated charge current."
          }
        >
          {figure(answers.peak.chargeA, 1)} A
        </Answer>
      </Answers>
      {over.length > 0 ? (
        <Notice tone="warning" className="mt-3">
          The peak current is {over.join(" and ")}. Too much current through a battery or a cable heats it. Share the load out, or use a
          battery and cable rated for it, fused to protect the cable.
        </Notice>
      ) : null}

      <div className="mt-8">
        <h3 className="text-body font-semibold text-ink">
          State of charge over three days{month === null ? ", with no solar" : `, in ${MONTHS[month]}`}, starting full
        </h3>
        <p className="mt-0.5 mb-2 max-w-[70ch] text-small text-ink-muted">
          {month === null
            ? "No sun hours are given, so only the charger, if any, charges it."
            : `${MONTHS[month]} is the month with the fewest peak sun hours given.`}{" "}
          {run.shortWh > 0 ? `At the usable limit, ${figure(run.shortWh, 0)} Wh of the loads would go unmet over the three days.` : ""}
        </p>
        <SocChart
          soc={run.soc}
          floor={floor}
          name={`State of charge, hour by hour over three days${month === null ? "" : ` in ${MONTHS[month]}`}`}
        />
      </div>

      <div className="mt-8">
        <h3 className="text-body font-semibold text-ink">Each month, from full</h3>
        <div className="mt-2">
          <Table label="Each month, from full" className="tabular min-w-[30rem]">
            <thead>
              <tr className="border-b border-border text-left text-ink-muted">
                <th scope="col" className="py-1.5 pr-3 font-medium">
                  Month
                </th>
                <th scope="col" className="px-2 py-1.5 text-right font-medium">
                  Sun hours
                </th>
                <th scope="col" className="px-2 py-1.5 text-right font-medium">
                  Solar a day
                </th>
                <th scope="col" className="px-2 py-1.5 text-right font-medium">
                  Lowest
                </th>
                <th scope="col" className="py-1.5 pl-2 font-medium">
                  Runs down
                </th>
              </tr>
            </thead>
            <tbody>
              {answers.months.map((item) => (
                <tr key={item.month} className="border-b border-border">
                  <th scope="row" className="py-1.5 pr-3 text-left font-normal text-ink">
                    {MONTHS[item.month]}
                  </th>
                  <td className="px-2 py-1.5 text-right text-ink">{item.sunHours === null ? "–" : figure(item.sunHours, 2)}</td>
                  <td className="px-2 py-1.5 text-right text-ink">{figure(item.solarWh, 0)} Wh</td>
                  <td className="px-2 py-1.5 text-right text-ink">{Math.round(item.lowest * 100)}%</td>
                  <td className="py-1.5 pl-2 text-ink">
                    {answers.dailyUseWh === 0 ? "–" : item.emptyOnDay === null ? "Keeps up" : `On day ${item.emptyOnDay}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
        <p className="mt-2 max-w-[70ch] text-small text-ink-muted">
          Thirty days of each month's sun, starting full. “Lowest” is the lowest charge reached; “runs down” is the day it first reaches the
          usable limit, after which the loads would be cut off.
        </p>
      </div>

      <Basis summary="Every assumption behind these answers">
        <ul className="list-disc space-y-1.5 pl-4">
          {assumptions(draft, answers).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </Basis>
    </Section>
  );
}
