import { IDLE_PERMISSIONS } from "../constants";
import type { SettingsSchema } from "../settings";
import cx from "classnames";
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

  const help = LEVELS.find((level) => level.value === selected)?.help;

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
        <strong>{chrome.i18n.getMessage("options_option_pauseWhen_label")}:</strong>
      </div>
      <div aria-labelledby="pauseWhen-label" className="nav nav-pills nav-segmented" role="group">
        {LEVELS.map((level) => (
          <button
            aria-pressed={selected === level.value}
            className={cx("nav-link", { active: selected === level.value })}
            key={level.value}
            onClick={() => {
              select(level.value);
            }}
            type="button"
          >
            {level.label}
          </button>
        ))}
      </div>
      {help != null && <div className="form-text">{help}</div>}
    </div>
  );
}
