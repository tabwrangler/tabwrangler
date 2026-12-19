import { type SettingsSchema } from "../settings";
import useSetting from "../useSetting";

interface Props {
  onSaveSetting: <K extends keyof SettingsSchema>(key: K, value: SettingsSchema[K]) => void;
}

export default function LastTabOption({ onSaveSetting }: Props) {
  const lastTabBehavior = useSetting("lastTabBehavior");

  return (
    <>
      <label className="form-label mt-2" htmlFor="lastTabBehavior">
        <strong>{chrome.i18n.getMessage("options_option_lastTabBehavior_label")}</strong>
      </label>
      <div className="row mb-1">
        <div className="col-8">
          <select
            className="form-select"
            id="lastTabBehavior"
            name="lastTabBehavior"
            onChange={(event) => {
              if (event.target.value !== "closeWindow" && event.target.value !== "newTab") return;
              onSaveSetting("lastTabBehavior", event.target.value);
            }}
            value={lastTabBehavior}
          >
            <option value="closeWindow">
              {chrome.i18n.getMessage("options_option_lastTabBehavior_option_closeWindow")}
            </option>
            <option value="newTab">
              {chrome.i18n.getMessage("options_option_lastTabBehavior_option_newTab")}
            </option>
          </select>
        </div>
      </div>
    </>
  );
}
