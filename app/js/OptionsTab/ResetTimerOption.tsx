import SegmentedControl from "./SegmentedControl";
import type { SettingsSchema } from "../settings";
import useDraftInput from "../useDraftInput";
import useSetting from "../useSetting";
import { useState } from "react";

const MIN_CUSTOM_SECONDS = 2;
const SECONDS_INPUT = "{seconds}";

type ResetTimer = "immediately" | "afterOneSecond" | "custom";

export default function ResetTimerOption({
  onSaveSetting,
}: {
  onSaveSetting: <K extends keyof SettingsSchema>(key: K, value: SettingsSchema[K]) => void;
}) {
  const savedSeconds = useSetting("debounceOnActivatedSeconds");
  // What "Custom" goes back to when it is chosen again.
  const [customSeconds, setCustomSeconds] = useState(Math.max(MIN_CUSTOM_SECONDS, savedSeconds));

  function saveCustom(seconds: number) {
    setCustomSeconds(seconds);
    onSaveSetting("debounceOnActivatedSeconds", seconds);
  }

  const secondsDraft = useDraftInput(savedSeconds, (seconds) => {
    if (seconds >= MIN_CUSTOM_SECONDS) saveCustom(seconds);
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
  else if (savedSeconds === 1) selected = "afterOneSecond";
  else selected = "custom";

  function select(resetTimer: ResetTimer) {
    if (resetTimer === "custom") {
      if (selected !== "custom") saveCustom(customSeconds);
      return;
    }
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
            min={MIN_CUSTOM_SECONDS}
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
