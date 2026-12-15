/** How a run ended, as a coloured pill with the time it started, for the automation and script lists. */
const WORDS: Record<string, string> = {
  finished: "Finished", stopped: "Stopped", failed: "Failed", cancelled: "Cancelled", timed_out: "Timed out",
  conditions_not_met: "Conditions not met",
};

export const outcomeWord = (outcome: string) => WORDS[outcome] ?? outcome.replaceAll("_", " ");

/** Failed and timed out are bad, finished is good, anything else is neutral. */
const tone = (outcome: string) =>
  outcome === "failed" || outcome === "timed_out" ? "bad" : outcome === "finished" ? "good" : "";

export function Outcome({ outcome, at, never }: { outcome: string | null | undefined; at: string; never: string }) {
  if (!outcome) return <span className="muted">{never}</span>;
  return (
    <span className="row start">
      <span className={`pill ${tone(outcome)}`}>{outcomeWord(outcome)}</span>
      {at && <span className="muted">{at}</span>}
    </span>
  );
}
