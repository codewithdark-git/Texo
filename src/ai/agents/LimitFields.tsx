// "At most … steps, … minutes": when a task has to stop. Empty fields keep the
// usual limits of its agent.
import { Input } from "../../components/ui/Input";
import { usableNumber } from "../../settings/Setting";

export interface LimitText {
  steps: string;
  minutes: string;
}

export const NO_LIMITS: LimitText = { steps: "", minutes: "" };
export const MAX_STEPS = 200;
export const MAX_MINUTES = 480;

/** The limits typed; null when a field can't be used as it stands. */
export function limitsOf(t: LimitText): { maxSteps?: number; timeoutSecs?: number } | null {
  const steps = t.steps.trim() ? usableNumber(t.steps, 1, MAX_STEPS) : undefined;
  const minutes = t.minutes.trim() ? usableNumber(t.minutes, 1, MAX_MINUTES) : undefined;
  if (steps === null || minutes === null) return null;
  return { ...(steps ? { maxSteps: steps } : {}), ...(minutes ? { timeoutSecs: minutes * 60 } : {}) };
}

export function LimitFields({ value, onChange, usual, stepsLabel = "Stop after this many steps" }: { value: LimitText; onChange: (t: LimitText) => void; usual?: { steps?: number; minutes?: number }; stepsLabel?: string }) {
  const field = (key: keyof LimitText, label: string, max: number, hint?: number) => (
    <label className="block text-sm">
      {label}
      <Input
        type="number"
        min={1}
        max={max}
        value={value[key]}
        placeholder={hint ? String(hint) : "As usual"}
        aria-invalid={limitsOf({ ...NO_LIMITS, [key]: value[key] }) ? undefined : true}
        onChange={(e) => onChange({ ...value, [key]: e.target.value })}
        className="mt-1"
      />
    </label>
  );
  return (
    <fieldset>
      <div className="grid grid-cols-2 gap-3">
        {field("steps", stepsLabel, MAX_STEPS, usual?.steps)}
        {field("minutes", "Stop after this many minutes", MAX_MINUTES, usual?.minutes)}
      </div>
      {!limitsOf(value) && (
        <p role="alert" className="mt-1 text-xs text-danger">
          Use whole numbers: up to {MAX_STEPS} steps and {MAX_MINUTES} minutes.
        </p>
      )}
    </fieldset>
  );
}
