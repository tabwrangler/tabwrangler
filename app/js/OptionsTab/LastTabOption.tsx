import { type LastTabBehaviorOption, type SettingsSchema } from "../settings";
import useSetting from "../useSetting";

interface Props {
  onSaveSetting: <K extends keyof SettingsSchema>(key: K, value: SettingsSchema[K]) => void;
}

const MESSAGES: Record<LastTabBehaviorOption, string> = {
  closeWindow: "options_option_lastTabBehavior_closeWindow",
  newTab: "options_option_lastTabBehavior_newTab",
};

export default function LastTabOption({ onSaveSetting }: Props) {
  const lastTabBehavior = useSetting("lastTabBehavior");

  return (
    <>
      <label className="form-label mt-3">
        <strong>{chrome.i18n.getMessage("options_option_lastTabBehavior_label")}</strong>
      </label>
      {(Object.keys(MESSAGES) as LastTabBehaviorOption[]).map((value) => (
        <div className="form-check" key={value}>
          <input
            checked={lastTabBehavior === value}
            className="form-check-input"
            id={`lastTabBehavior-${value}`}
            name="lastTabBehavior"
            onChange={() => onSaveSetting("lastTabBehavior", value)}
            type="radio"
            value={value}
          />
          <label className="form-check-label" htmlFor={`lastTabBehavior-${value}`}>
            {chrome.i18n.getMessage(MESSAGES[value])}
          </label>
        </div>
      ))}
    </>
  );
}
