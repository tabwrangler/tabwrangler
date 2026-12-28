import { SETTINGS_DEFAULTS, type SettingsSchema } from "../settings";
import useDraftInput from "../useDraftInput";
import useSetting from "../useSetting";
import { useState } from "react";

export default function ResetDelayOption({
  onSaveSetting,
}: {
  onSaveSetting: <K extends keyof SettingsSchema>(key: K, value: SettingsSchema[K]) => void;
}) {
  const savedSeconds = useSetting("debounceOnActivatedSeconds");
  const hasDelay = savedSeconds > 0;
  // The delay to go back to when the switch is turned on again, since off is saved as 0.
  const [previousSeconds, setPreviousSeconds] = useState(
    SETTINGS_DEFAULTS.debounceOnActivatedSeconds,
  );
  const secondsDraft = useDraftInput(hasDelay ? savedSeconds : previousSeconds, (seconds) => {
    if (seconds > 0) onSaveSetting("debounceOnActivatedSeconds", seconds);
  });

  return (
    <div className="d-flex flex-wrap align-items-center column-gap-2 mb-1 mt-2">
      <div className="form-check form-switch mb-0">
        <input
          checked={hasDelay}
          className="form-check-input"
          id="resetDelay"
          onChange={(event) => {
            if (!event.target.checked) setPreviousSeconds(savedSeconds);
            onSaveSetting("debounceOnActivatedSeconds", event.target.checked ? previousSeconds : 0);
          }}
          role="switch"
          type="checkbox"
        />
        <label className="form-check-label" htmlFor="resetDelay">
          {chrome.i18n.getMessage("options_option_resetDelay_label")}
        </label>
      </div>
      <div className="input-group input-group-sm" style={{ width: "9rem" }}>
        <input
          aria-label={chrome.i18n.getMessage("options_option_resetDelay_seconds")}
          className="form-control"
          disabled={!hasDelay}
          min="1"
          step="1"
          type="number"
          {...secondsDraft}
        />
        <div className="input-group-text">
          {chrome.i18n.getMessage("options_option_resetDelay_seconds")}
        </div>
      </div>
    </div>
  );
}
