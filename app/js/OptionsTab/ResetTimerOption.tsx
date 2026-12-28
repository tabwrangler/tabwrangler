import SegmentedControl from "./SegmentedControl";
import type { SettingsSchema } from "../settings";
import useDraftInput from "../useDraftInput";
import useSetting from "../useSetting";
import { useState } from "react";

const SECONDS_INPUT = "{seconds}";

type ResetTimer = "immediately" | "afterOneSecond" | "custom";

export default function ResetTimerOption({
  onSaveSetting,
}: {
  onSaveSetting: <K extends keyof SettingsSchema>(key: K, value: SettingsSchema[K]) => void;
}) {
  const savedSeconds = useSetting("debounceOnActivatedSeconds");
  // Kept apart from the saved seconds so "Custom" stays selected while its number is 1.
  const [isCustom, setIsCustom] = useState(savedSeconds > 1);
  // What "Custom" goes back to when it is chosen again.
  const [customSeconds, setCustomSeconds] = useState(Math.max(1, savedSeconds));

  function saveCustom(seconds: number) {
    setIsCustom(true);
    setCustomSeconds(seconds);
    onSaveSetting("debounceOnActivatedSeconds", seconds);
  }

  const secondsDraft = useDraftInput(savedSeconds, (seconds) => {
    if (seconds > 0) saveCustom(seconds);
  });

  // Declared here so `chrome` is available inside tests.
  const CHOICES: Array<{ label: string; value: ResetTimer }> = [
    {
      label: chrome.i18n.getMessage("options_option_resetTimer_immediately"),
      value: "immediately",
    },
    {
      label: chrome.i18n.getMessage("options_option_resetTimer_afterOneSecond"),
      value: "afterOneSecond",
    },
    { label: chrome.i18n.getMessage("options_option_resetTimer_custom"), value: "custom" },
  ];

  // One message with the input in place of its number, so translations choose the word order.
  const [beforeSeconds, afterSeconds] = chrome.i18n
    .getMessage("options_option_resetTimer_afterSeconds", SECONDS_INPUT)
    .split(SECONDS_INPUT)
    .map((text) => text.trim());

  let selected: ResetTimer;
  if (savedSeconds === 0) selected = "immediately";
  else selected = isCustom || savedSeconds > 1 ? "custom" : "afterOneSecond";

  function select(resetTimer: ResetTimer) {
    if (resetTimer === "custom") {
      if (selected !== "custom") saveCustom(customSeconds);
      return;
    }
    setIsCustom(false);
    onSaveSetting("debounceOnActivatedSeconds", resetTimer === "immediately" ? 0 : 1);
  }

  return (
    <div className="mb-1 mt-3">
      <div className="mb-1" id="resetTimer-label">
        <strong>{chrome.i18n.getMessage("options_option_resetTimer_label")}</strong>
      </div>
      <SegmentedControl
        aria-labelledby="resetTimer-label"
        onChange={select}
        options={CHOICES}
        value={selected}
      />
      {selected === "custom" && (
        <div className="input-group mt-2">
          {beforeSeconds && (
            <div className="input-group-text" id="resetTimer-beforeSeconds">
              {beforeSeconds}
            </div>
          )}
          <input
            aria-labelledby="resetTimer-label resetTimer-beforeSeconds resetTimer-afterSeconds"
            className="form-control flex-grow-0"
            min="1"
            step="1"
            style={{ width: "6rem" }}
            type="number"
            {...secondsDraft}
          />
          {afterSeconds && (
            <div className="input-group-text" id="resetTimer-afterSeconds">
              {afterSeconds}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
