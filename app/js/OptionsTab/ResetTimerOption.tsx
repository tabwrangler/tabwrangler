import SegmentedControl from "./SegmentedControl";
import type { SettingsSchema } from "../settings";
import useSetting from "../useSetting";

export default function ResetTimerOption({
  onSaveSetting,
}: {
  onSaveSetting: <K extends keyof SettingsSchema>(key: K, value: SettingsSchema[K]) => void;
}) {
  const debounceOnActivated = useSetting("debounceOnActivated");

  // Declared here so `chrome` is available inside tests.
  const CHOICES = [
    { label: chrome.i18n.getMessage("options_option_resetTimer_immediately"), value: false },
    { label: chrome.i18n.getMessage("options_option_resetTimer_afterOneSecond"), value: true },
  ];

  return (
    <div className="mb-1 mt-3">
      <div className="mb-1" id="resetTimer-label">
        <strong>{chrome.i18n.getMessage("options_option_resetTimer_label")}</strong>
      </div>
      <SegmentedControl
        aria-labelledby="resetTimer-label"
        onChange={(value) => {
          onSaveSetting("debounceOnActivated", value);
        }}
        options={CHOICES}
        value={debounceOnActivated}
      />
    </div>
  );
}
