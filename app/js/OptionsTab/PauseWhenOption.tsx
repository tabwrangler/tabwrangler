import Button from "react-bootstrap/Button";
import ButtonGroup from "react-bootstrap/ButtonGroup";
import { IDLE_PERMISSIONS } from "../constants";
import type { SettingsSchema } from "../settings";
import useIdlePermissionQuery from "../api/useIdlePermissionQuery";
import useSetting from "../useSetting";

// Each level includes the one before it: the browser is idle whenever the computer is.
type PauseWhen = "off" | "computerIdle" | "browserIdle";

export default function PauseWhenOption({
  onSaveSetting,
}: {
  onSaveSetting: <K extends keyof SettingsSchema>(key: K, value: SettingsSchema[K]) => void;
}) {
  const pauseWhenIdle = useSetting("pauseWhenIdle");
  const pauseWhenInBackground = useSetting("pauseWhenInBackground");
  const { data: hasIdlePermission } = useIdlePermissionQuery();

  // Declared here so `chrome` is available inside tests.
  const LEVELS: Array<{ help?: string; label: string; value: PauseWhen }> = [
    { label: chrome.i18n.getMessage("options_option_pauseWhen_off"), value: "off" },
    {
      help: chrome.i18n.getMessage("options_option_pauseWhen_computerIdle_help"),
      label: chrome.i18n.getMessage("options_option_pauseWhen_computerIdle"),
      value: "computerIdle",
    },
    {
      help: chrome.i18n.getMessage("options_option_pauseWhen_browserIdle_help"),
      label: chrome.i18n.getMessage("options_option_pauseWhen_browserIdle"),
      value: "browserIdle",
    },
  ];

  const selected: PauseWhen = pauseWhenInBackground
    ? "browserIdle"
    : pauseWhenIdle && hasIdlePermission === true
      ? "computerIdle"
      : "off";

  async function select(pauseWhen: PauseWhen) {
    if (pauseWhen === "off") {
      onSaveSetting("pauseWhenInBackground", false);
      onSaveSetting("pauseWhenIdle", false);
      await chrome.permissions.remove(IDLE_PERMISSIONS);
      return;
    }

    // Must be requested synchronously in the event handler. Firefox rejects permission requests
    // made outside of a user gesture.
    const granted = await chrome.permissions.request(IDLE_PERMISSIONS);
    if (!granted) return;
    onSaveSetting("pauseWhenIdle", true);
    onSaveSetting("pauseWhenInBackground", pauseWhen === "browserIdle");
  }

  return (
    <div className="mb-1 mt-2">
      <div className="mb-1" id="pauseWhen-label">
        {chrome.i18n.getMessage("options_option_pauseWhen_label")}
      </div>
      <ButtonGroup aria-labelledby="pauseWhen-label" size="sm">
        {LEVELS.map((level) => (
          <Button
            active={selected === level.value}
            aria-pressed={selected === level.value}
            key={level.value}
            onClick={() => {
              select(level.value);
            }}
            type="button"
            variant={selected === level.value ? "secondary" : "outline-secondary"}
          >
            {level.label}
          </Button>
        ))}
      </ButtonGroup>
      <div className="form-text">{LEVELS.find((level) => level.value === selected)?.help}</div>
    </div>
  );
}
