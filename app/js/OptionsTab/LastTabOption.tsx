import { type SettingsSchema } from "../settings";
import useSetting from "../useSetting";

interface Props {
  onSaveSetting: <K extends keyof SettingsSchema>(key: K, value: SettingsSchema[K]) => void;
}

export default function LastTabOption({ onSaveSetting }: Props) {
  const lastTabBehavior = useSetting("lastTabBehavior");

  return (
    <div className="form-check form-switch mb-1">
      <input
        aria-describedby="lastTabBehavior-help"
        checked={lastTabBehavior === "newTab"}
        className="form-check-input"
        id="lastTabBehavior"
        name="lastTabBehavior"
        onChange={(event) =>
          onSaveSetting("lastTabBehavior", event.target.checked ? "newTab" : "closeWindow")
        }
        role="switch"
        type="checkbox"
      />
      <label className="form-check-label" htmlFor="lastTabBehavior">
        {chrome.i18n.getMessage("options_option_lastTabBehavior_label")}
      </label>
      <div className="form-text mt-0" id="lastTabBehavior-help">
        {chrome.i18n.getMessage("options_option_lastTabBehavior_help")}
      </div>
    </div>
  );
}
