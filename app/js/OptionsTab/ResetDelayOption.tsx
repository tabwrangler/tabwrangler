import { type SettingsSchema } from "../settings";
import useSetting from "../useSetting";
import { useState } from "react";

function parseSeconds(value: string): number | null {
  const seconds = Number(value);
  return value.trim() !== "" && Number.isInteger(seconds) && seconds >= 1 ? seconds : null;
}

export default function ResetDelayOption({
  onSaveSetting,
}: {
  onSaveSetting: <K extends keyof SettingsSchema>(key: K, value: SettingsSchema[K]) => void;
}) {
  const debounceOnActivated = useSetting("debounceOnActivated");
  const savedSeconds = useSetting("debounceOnActivatedSeconds");
  // What is typed is kept apart from what is saved so the field can be emptied on the way to a new
  // number; only a valid number is saved.
  const [seconds, setSeconds] = useState<string | null>(null);

  return (
    <div className="d-flex flex-wrap align-items-center column-gap-2 mb-1 mt-2">
      <div className="form-check form-switch mb-0">
        <input
          checked={debounceOnActivated}
          className="form-check-input"
          id="debounceOnActivated"
          name="debounceOnActivated"
          onChange={(event) => {
            onSaveSetting("debounceOnActivated", event.target.checked);
          }}
          role="switch"
          type="checkbox"
        />
        <label className="form-check-label" htmlFor="debounceOnActivated">
          {chrome.i18n.getMessage("options_option_resetDelay_label")}
        </label>
      </div>
      <div className="input-group input-group-sm" style={{ width: "9rem" }}>
        <input
          aria-label={chrome.i18n.getMessage("options_option_resetDelay_seconds")}
          className="form-control"
          disabled={!debounceOnActivated}
          id="debounceOnActivatedSeconds"
          min="1"
          name="debounceOnActivatedSeconds"
          onBlur={() => {
            setSeconds(null);
          }}
          onChange={(event) => {
            setSeconds(event.target.value);
            const nextSeconds = parseSeconds(event.target.value);
            if (nextSeconds != null) onSaveSetting("debounceOnActivatedSeconds", nextSeconds);
          }}
          step="1"
          type="number"
          value={seconds ?? savedSeconds}
        />
        <div className="input-group-text">
          {chrome.i18n.getMessage("options_option_resetDelay_seconds")}
        </div>
      </div>
    </div>
  );
}
