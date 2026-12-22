import { ButtonGroup, OverlayTrigger, Tooltip } from "react-bootstrap";
import {
  DEFAULT_STALE_AFTER_SECONDS,
  type RuleOutcome,
  type TabCondition,
  type TabRule,
  type TabRulesConfig,
  findElseRule,
  findMatchingRule,
  generateRuleId,
} from "../tabRules";
import { findLastIndex, isEqual, xorWith } from "lodash-es";
import settings, { type SettingsSchema } from "../settings";
import { useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Button from "react-bootstrap/Button";
import Toast from "../Toast";
import cx from "classnames";
import { prefersReducedMotion } from "../util";
import tabGroupTitles from "../tabGroupTitles";
import useDraftInput from "../useDraftInput";
import useSetting from "../useSetting";
import useTabsQuery from "../api/useTabsQuery";
import { useToasts } from "../ToastPortal";

type SaveSetting = <K extends keyof SettingsSchema>(key: K, value: SettingsSchema[K]) => void;

type ConditionType = TabCondition["type"];

const CONDITION_TYPES: ConditionType[] = [
  "url",
  "title",
  "pinned",
  "audible",
  "groupId",
  "groupTitle",
  "appWindow",
];

// Condition types the user types text for. Each can appear more than once in a rule.
function hasTextValue(type: ConditionType): type is "groupTitle" | "title" | "url" {
  return type === "groupTitle" || type === "title" || type === "url";
}

interface ConditionDraft {
  type: ConditionType;
  value: string;
}

interface Draft {
  conditions: ConditionDraft[];
  match: "every" | "some";
  then: RuleOutcome;
}

interface DraftErrors {
  conditions: (string | null)[];
  rule: string | null;
}

interface RemovedRule {
  index: number;
  nextId?: string;
  rule: TabRule;
}

// Rules that can still be restored from their toasts, which outlive `TabRules` when the user
// switches tabs. Undoing one needs the others to find its place in the list.
const removedRules = new Map<string, RemovedRule>();

function saveListedRules(nextRules: TabRule[], onSaveSetting: SaveSetting) {
  const current = settings.get("tabRules");
  const elseRule = findElseRule(current);
  onSaveSetting("tabRules", {
    ...current,
    rules: elseRule == null ? nextRules : [...nextRules, elseRule],
  });
}

function undoRemoveRule(id: string, onSaveSetting: SaveSetting) {
  const removedRule = removedRules.get(id);
  const current = getListedRules(settings.get("tabRules"));
  if (removedRule == null || current.some((rule) => rule.id === id)) return;
  let nextId = removedRule.nextId;
  let nextIndex = current.findIndex((rule) => rule.id === nextId);
  // Follow deleted neighbors so adjacent rules return in order whichever toast is undone first.
  while (nextId != null && nextIndex === -1) {
    nextId = removedRules.get(nextId)?.nextId;
    nextIndex = current.findIndex((rule) => rule.id === nextId);
  }
  const index = nextIndex === -1 ? Math.min(removedRule.index, current.length) : nextIndex;
  saveListedRules(
    [...current.slice(0, index), removedRule.rule, ...current.slice(index)],
    onSaveSetting,
  );
  for (const [otherId, other] of removedRules) {
    if (otherId !== id && other.index >= index) {
      removedRules.set(otherId, { ...other, index: other.index + 1 });
    }
  }
}

function RemovedRuleToastBody({ id, onUndo }: { id: string; onUndo: () => void }) {
  const isRestored = useSetting("tabRules").rules.some((rule) => rule.id === id);
  return (
    <Toast.Body className="d-flex align-items-center justify-content-between text-light">
      {chrome.i18n.getMessage("options_tabRules_removed")}
      <Button disabled={isRestored} onClick={onUndo} type="button" variant="outline-light">
        <i className="fas fa-undo" /> {chrome.i18n.getMessage("corral_undo")}
      </Button>
    </Toast.Body>
  );
}

export default function TabRules({ onSaveSetting }: { onSaveSetting: SaveSetting }) {
  const tabRules = useSetting("tabRules");
  const { data: tabs } = useTabsQuery();
  useSyncExternalStore(
    (listener) => tabGroupTitles.subscribe(listener),
    () => tabGroupTitles.getVersion(),
  );

  // Saved counts always use persisted rules, never the draft or drag preview.
  const counts = new Map<string, number>();
  let unmatchedCount = 0;
  for (const tab of tabs ?? []) {
    const rule = findMatchingRule(tab, tabRules);
    if (rule == null) unmatchedCount += 1;
    else counts.set(rule.id, (counts.get(rule.id) ?? 0) + 1);
  }

  function savedCount(id?: string) {
    return tabs == null ? null : id == null ? unmatchedCount : counts.get(id) ?? 0;
  }

  function previewCount(draft: Draft, id?: string) {
    if (tabs == null || draft.conditions.some((c) => hasTextValue(c.type) && c.value === ""))
      return null;
    const preview = { id: "draft", ...draftToFields(draft) };
    const preceding =
      id == null
        ? []
        : tabRules.rules.slice(
            0,
            tabRules.rules.findIndex((r) => r.id === id),
          );
    return tabs.filter(
      (tab) => findMatchingRule(tab, { ...tabRules, rules: [...preceding, preview] }) === preview,
    ).length;
  }

  const savedRules = useMemo(() => getListedRules(tabRules), [tabRules]);
  const ruleIds = useMemo(() => savedRules.map((rule) => rule.id), [savedRules]);
  const [isAdding, setIsAdding] = useState(false);
  const [newDraft, setNewDraft] = useState<Draft>(EMPTY_DRAFT);
  const toasts = useToasts();

  // `savingFrom` keeps the row in edit mode after Save until storage echoes the new rules back.
  const [editing, setEditing] = useState<{
    draft: Draft;
    id: string;
    savingFrom: TabRule[] | null;
  } | null>(null);

  const elseRule = findElseRule(tabRules);
  const elseOutcome: RuleOutcome = elseRule?.then ?? {
    action: "stale",
    afterSeconds: DEFAULT_STALE_AFTER_SECONDS,
    save: "corral",
  };
  const [elseEditing, setElseEditing] = useState<{
    savingFrom: TabRulesConfig | null;
    then: RuleOutcome;
  } | null>(null);
  const isEditingElse =
    elseEditing != null && (elseEditing.savingFrom == null || elseEditing.savingFrom === tabRules);

  // Keeps the form on screen after Save until storage echoes the new rules back, so the saved
  // rule can take the form's place without the table collapsing in between.
  const [savingFrom, setSavingFrom] = useState<TabRule[] | null>(null);
  const isFormVisible = isAdding || savingFrom === savedRules;
  const formRef = useRef<HTMLLIElement | null>(null);
  const savedRuleRef = useRef<{ formHeight: number; id: string } | null>(null);

  // While dragging, rows render in `drag.order` so they shift around the ghost of the dragged row.
  const [drag, setDrag] = useState<{ id: string; order: string[] } | null>(null);

  // Holds the dropped order until storage echoes the saved rules back, so rows don't flash back to
  // their old positions in between.
  const [dropped, setDropped] = useState<{ base: TabRule[]; order: string[] } | null>(null);
  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  const emptyRef = useRef<HTMLLIElement | null>(null);
  const lastRemovedHeightRef = useRef<number | null>(null);
  const removingRef = useRef(new Set<string>());
  const flipRef = useRef<{ fade: Set<string>; tops: Map<string, number> } | null>(null);
  const order = drag?.order ?? (dropped?.base === savedRules ? dropped.order : ruleIds);
  const rulesById = new Map(savedRules.map((rule) => [rule.id, rule]));
  const rules = order.flatMap((id) => rulesById.get(id) ?? []);

  // FLIP animation: rows are measured before a reorder and animated from their old positions once
  // the new order renders.
  useLayoutEffect(() => {
    const flip = flipRef.current;
    if (flip == null) return;
    flipRef.current = null;
    if (prefersReducedMotion()) return;
    for (const [id, oldTop] of flip.tops) {
      const el = rowRefs.current.get(id);
      if (el == null) continue;
      el.getAnimations().forEach((animation) => animation.cancel());
      const dy = oldTop - el.getBoundingClientRect().top;
      if (dy === 0) continue;
      const fade = flip.fade.has(id) ? 0.5 : 1;
      el.animate(
        [
          { opacity: fade, transform: `translateY(${dy}px)` },
          { opacity: 1, transform: "none" },
        ],
        { duration: flip.fade.size > 0 ? 250 : 150, easing: "ease-in-out" },
      );
    }
  }, [order]);

  // Grows the form open from the top of the table.
  useLayoutEffect(() => {
    const el = formRef.current;
    if (!isAdding || el == null || prefersReducedMotion()) return;
    const { paddingBottom, paddingTop } = getComputedStyle(el);
    el.animate(
      [
        { height: "0px", opacity: 0, overflow: "hidden", paddingBottom: "0px", paddingTop: "0px" },
        {
          height: `${el.offsetHeight}px`,
          opacity: 1,
          overflow: "hidden",
          paddingBottom,
          paddingTop,
        },
      ],
      { duration: 200, easing: "ease-out" },
    );
  }, [isAdding]);

  // Morphs the form into the saved rule: the new row starts at the form's height and primary
  // background, then settles into a regular row.
  useLayoutEffect(() => {
    const saved = savedRuleRef.current;
    if (saved == null) return;
    const el = rowRefs.current.get(saved.id);
    if (el == null) return;
    savedRuleRef.current = null;
    if (prefersReducedMotion()) return;
    const primaryBg = getComputedStyle(el).getPropertyValue("--bs-primary-bg-subtle");
    el.animate(
      [
        { backgroundColor: primaryBg, height: `${saved.formHeight}px`, overflow: "hidden" },
        { height: `${el.offsetHeight}px`, overflow: "hidden" },
      ],
      { duration: 400, easing: "ease-out" },
    );
  }, [savedRules]);

  // Morphs the last removed rule into the empty row, which takes its place at the same height.
  useLayoutEffect(() => {
    const removedHeight = lastRemovedHeightRef.current;
    lastRemovedHeightRef.current = null;
    const el = emptyRef.current;
    if (removedHeight == null || el == null || prefersReducedMotion()) return;
    const timing = { duration: 200, easing: "ease-out" };
    el.animate(
      [
        { height: `${removedHeight}px`, overflow: "hidden" },
        { height: `${el.offsetHeight}px`, overflow: "hidden" },
      ],
      timing,
    );
    el.firstElementChild?.animate([{ opacity: 0 }, { opacity: 1 }], timing);
  }, [savedRules]);

  function measureRows(fade: string[] = []) {
    const tops = new Map<string, number>();
    for (const [id, el] of rowRefs.current) tops.set(id, el.getBoundingClientRect().top);
    flipRef.current = { fade: new Set(fade), tops };
  }

  function saveRules(nextRules: TabRule[]) {
    saveListedRules(nextRules, onSaveSetting);
  }

  // The new rule form previews where the rule will land: at the top, ahead of the existing rules.
  const firstRuleIndex = isFormVisible ? 1 : 0;
  const elseLabel = chrome.i18n.getMessage(
    rules.length === 0 && !isFormVisible ? "options_tabRules_always" : "options_tabRules_else",
  );

  const newDraftErrors = draftErrors(newDraft, savedRules, null);

  function addRule(event: React.FormEvent<HTMLElement>) {
    event.preventDefault();
    if (!isValidDraft(newDraft) || hasErrors(newDraftErrors) || savingFrom === savedRules) return;
    const rule: TabRule = {
      id: generateRuleId(),
      ...draftToFields(newDraft),
    };
    savedRuleRef.current = { formHeight: formRef.current?.offsetHeight ?? 0, id: rule.id };
    setSavingFrom(savedRules);
    setIsAdding(false);
    saveRules([rule, ...getListedRules(settings.get("tabRules"))]);
  }

  function cancelAddRule() {
    setIsAdding(false);
    setNewDraft(EMPTY_DRAFT);
  }

  function isEditingRule(id: string) {
    return editing?.id === id && (editing.savingFrom == null || editing.savingFrom === savedRules);
  }

  const editErrors = editing != null ? draftErrors(editing.draft, savedRules, editing.id) : null;

  function saveEdit(event: React.FormEvent<HTMLElement>) {
    event.preventDefault();
    if (editing == null || editing.savingFrom != null) return;
    const rule = rulesById.get(editing.id);
    const fields = draftToFields(editing.draft);
    if (rule == null || isEqual({ match: rule.match, then: rule.then, when: rule.when }, fields)) {
      setEditing(null);
      return;
    }
    if (!isValidDraft(editing.draft) || (editErrors != null && hasErrors(editErrors))) return;
    setEditing({ ...editing, savingFrom: savedRules });
    saveRules(
      getListedRules(settings.get("tabRules")).map((r) =>
        r.id === editing.id ? { id: r.id, ...fields } : r,
      ),
    );
  }

  function saveElse(event: React.FormEvent<HTMLElement>) {
    event.preventDefault();
    if (elseEditing == null || elseEditing.savingFrom != null) return;
    if (isEqual(elseEditing.then, elseOutcome)) {
      setElseEditing(null);
      return;
    }
    if (!isValidOutcome(elseEditing.then)) return;
    setElseEditing({ ...elseEditing, savingFrom: tabRules });
    const current = settings.get("tabRules");
    const currentElseRule = findElseRule(current);
    const then = elseEditing.then;
    onSaveSetting("tabRules", {
      ...current,
      rules:
        currentElseRule == null
          ? [...current.rules, { id: generateRuleId(), match: "every", then, when: [] }]
          : current.rules.map((rule) => (rule === currentElseRule ? { ...rule, then } : rule)),
    });
  }

  async function removeRule(id: string) {
    if (removingRef.current.has(id)) return;
    removingRef.current.add(id);
    const el = rowRefs.current.get(id);
    if (el != null && !prefersReducedMotion() && ruleIds.length === 1 && !isFormVisible) {
      // The empty row replaces the last rule, so only the contents fade and the row keeps its height.
      await Promise.all(
        Array.from(
          el.children,
          (child) =>
            child.animate([{ opacity: 1 }, { opacity: 0 }], {
              duration: 100,
              easing: "ease-in",
              fill: "forwards",
            }).finished,
        ),
      );
      lastRemovedHeightRef.current = el.offsetHeight;
    } else if (el != null && !prefersReducedMotion()) {
      const { paddingBottom, paddingTop } = getComputedStyle(el);
      // Holds the collapsed state ("forwards") until storage echoes the change and the row unmounts.
      await el.animate(
        [
          {
            height: `${el.offsetHeight}px`,
            opacity: 1,
            overflow: "hidden",
            paddingBottom,
            paddingTop,
          },
          {
            height: "0px",
            opacity: 0,
            overflow: "hidden",
            paddingBottom: "0px",
            paddingTop: "0px",
          },
        ],
        { duration: 200, easing: "ease-in", fill: "forwards" },
      ).finished;
    }
    removingRef.current.delete(id);
    const current = getListedRules(settings.get("tabRules"));
    const index = current.findIndex((rule) => rule.id === id);
    if (index === -1) return;
    saveRules(current.filter((rule) => rule.id !== id));
    removedRules.set(id, { index, nextId: current[index + 1]?.id, rule: current[index] });
    const toastKey = `removedRule:${id}`;
    toasts.show(toastKey, {
      autohide: true,
      bg: "primary",
      children: (
        <RemovedRuleToastBody
          id={id}
          onUndo={() => {
            undoRemoveRule(id, onSaveSetting);
            toasts.hide(toastKey);
          }}
        />
      ),
      delay: 8000,
      onExited: () => {
        removedRules.delete(id);
      },
    });
  }

  function saveOrder(nextOrder: string[]) {
    const byId = new Map(getListedRules(settings.get("tabRules")).map((rule) => [rule.id, rule]));
    saveRules(nextOrder.flatMap((id) => byId.get(id) ?? []));
  }

  function moveRule(from: number, to: number) {
    if (from === to || to < 0 || to >= ruleIds.length) return;
    const next = ruleIds.slice();
    const [id] = next.splice(from, 1);
    next.splice(to, 0, id);
    saveOrder(next);
  }

  function swapRule(from: number, to: number) {
    measureRows([ruleIds[from], ruleIds[to]]);
    moveRule(from, to);
  }

  function handleDragOver(event: React.DragEvent<HTMLElement>) {
    if (drag == null) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";

    // Hit-test against layout positions, which ignore in-flight FLIP transforms, so rows animating
    // under the cursor can't bounce the ghost back and forth.
    const rows = drag.order.map((id) => rowRefs.current.get(id));
    const parent = rows[0]?.offsetParent;
    if (parent == null) return;
    const y = event.clientY - parent.getBoundingClientRect().top - parent.clientTop;
    let target = rows.findIndex((row) => row != null && y < row.offsetTop + row.offsetHeight);
    if (target === -1) target = rows.length - 1;

    const from = drag.order.indexOf(drag.id);
    if (target === from) return;
    const nextOrder = drag.order.slice();
    nextOrder.splice(from, 1);
    nextOrder.splice(target, 0, drag.id);
    measureRows();
    setDrag({ id: drag.id, order: nextOrder });
  }

  function handleDrop(event: React.DragEvent<HTMLElement>) {
    if (drag == null) return;
    event.preventDefault();
    if (drag.order.some((id, i) => id !== ruleIds[i])) {
      setDropped({ base: savedRules, order: drag.order });
      saveOrder(drag.order);
    }
    setDrag(null);
  }

  function handleDragEnd() {
    measureRows();
    setDrag(null);
  }

  return (
    <>
      <div className="d-flex align-items-center justify-content-between mt-3">
        <h5 className="mb-0">{chrome.i18n.getMessage("options_section_tabRules")}</h5>
        <Button
          disabled={isFormVisible}
          onClick={() => {
            setNewDraft(EMPTY_DRAFT);
            setIsAdding(true);
          }}
          size="sm"
          variant="secondary"
        >
          <i className="fas fa-plus me-1" />
          {chrome.i18n.getMessage("options_tabRules_addRule")}
        </Button>
      </div>
      <div className="row form-text">
        <div className="col-9">{chrome.i18n.getMessage("options_tabRules_description")}</div>
      </div>
      <div className="card mt-2">
        <ul className="list-group list-group-flush" onDragOver={handleDragOver} onDrop={handleDrop}>
          {isFormVisible && (
            <li
              className="list-group-item d-flex align-items-start gap-2 bg-primary-subtle"
              ref={formRef}
            >
              <RuleForm
                canSave={isAdding && isValidDraft(newDraft) && !hasErrors(newDraftErrors)}
                conditionLabel={conditionLabel(0)}
                draft={newDraft}
                errors={isAdding ? newDraftErrors : null}
                count={previewCount(newDraft)}
                id="rule-add"
                onCancel={cancelAddRule}
                onChange={setNewDraft}
                onSubmit={addRule}
                readOnly={!isAdding}
              />
            </li>
          )}
          {rules.length === 0 && !isFormVisible ? (
            <li className="list-group-item text-center text-body-secondary" ref={emptyRef}>
              <div>{chrome.i18n.getMessage("options_tabRules_empty")}</div>
            </li>
          ) : (
            rules.map((rule, index) => (
              <li
                className={cx("list-group-item d-flex align-items-start gap-2", {
                  "bg-body-tertiary opacity-50": drag?.id === rule.id,
                  "bg-primary-subtle": isEditingRule(rule.id),
                })}
                key={rule.id}
                ref={(el) => {
                  if (el == null) rowRefs.current.delete(rule.id);
                  else rowRefs.current.set(rule.id, el);
                }}
              >
                {isEditingRule(rule.id) && editing != null ? (
                  <RuleForm
                    canSave={
                      editing.savingFrom == null &&
                      isValidDraft(editing.draft) &&
                      editErrors != null &&
                      !hasErrors(editErrors)
                    }
                    conditionLabel={conditionLabel(index + firstRuleIndex)}
                    draft={editing.draft}
                    errors={editing.savingFrom == null ? editErrors : null}
                    count={previewCount(editing.draft, rule.id)}
                    id="rule-edit"
                    onCancel={() => {
                      setEditing(null);
                    }}
                    onChange={(draft) => {
                      setEditing({ ...editing, draft });
                    }}
                    onSubmit={saveEdit}
                    readOnly={editing.savingFrom != null}
                  />
                ) : (
                  <>
                    <RuleLine
                      ifLabel={conditionLabel(index + firstRuleIndex)}
                      then={<RuleOutcomeText outcome={rule.then} />}
                    >
                      <RuleConditions rule={rule} />
                    </RuleLine>
                    <div className="tab-rule-controls">
                      <RuleCount count={savedCount(rule.id)} />
                      <ButtonGroup>
                        <Button
                          aria-label={chrome.i18n.getMessage("options_tabRules_edit")}
                          disabled={ruleToDraft(rule) == null}
                          onClick={() => {
                            const draft = ruleToDraft(rule);
                            if (draft != null) setEditing({ draft, id: rule.id, savingFrom: null });
                          }}
                          size="sm"
                          title={chrome.i18n.getMessage("options_tabRules_edit")}
                          variant="outline-secondary"
                        >
                          <i className="fas fa-pen" />
                        </Button>
                        <Button
                          aria-label={chrome.i18n.getMessage("options_tabRules_remove")}
                          onClick={() => {
                            removeRule(rule.id);
                          }}
                          size="sm"
                          title={chrome.i18n.getMessage("options_tabRules_remove")}
                          variant="outline-secondary"
                        >
                          <i className="fas fa-trash" />
                        </Button>
                      </ButtonGroup>
                    </div>
                    <div className="tab-rule-reorder">
                      <Button
                        aria-label={chrome.i18n.getMessage("options_tabRules_moveUp")}
                        className="text-body-secondary"
                        disabled={index === 0}
                        onClick={() => {
                          swapRule(index, index - 1);
                        }}
                        title={chrome.i18n.getMessage("options_tabRules_moveUp")}
                        variant="link"
                      >
                        <i className="fas fa-chevron-up" />
                      </Button>
                      <span
                        className="text-body-secondary"
                        draggable
                        onDragEnd={handleDragEnd}
                        onDragStart={(event) => {
                          event.dataTransfer.effectAllowed = "move";
                          event.dataTransfer.setDragImage(
                            event.currentTarget.closest("li") ?? event.currentTarget,
                            0,
                            0,
                          );
                          // Deferred so the browser snapshots the drag image before the row turns into a ghost.
                          setTimeout(() => {
                            setDrag({ id: rule.id, order: ruleIds });
                          });
                        }}
                        style={{ cursor: "grab" }}
                      >
                        <i className="fas fa-grip-vertical" />
                      </span>
                      <Button
                        aria-label={chrome.i18n.getMessage("options_tabRules_moveDown")}
                        className="text-body-secondary"
                        disabled={index === rules.length - 1}
                        onClick={() => {
                          swapRule(index, index + 1);
                        }}
                        title={chrome.i18n.getMessage("options_tabRules_moveDown")}
                        variant="link"
                      >
                        <i className="fas fa-chevron-down" />
                      </Button>
                    </div>
                  </>
                )}
              </li>
            ))
          )}
          {isEditingElse && elseEditing != null ? (
            <li className="list-group-item d-flex align-items-start gap-2 bg-primary-subtle">
              <form
                className="flex-grow-1 d-flex align-items-start gap-2"
                onKeyDown={(event) => {
                  if (event.key === "Escape") setElseEditing(null);
                }}
                onSubmit={saveElse}
              >
                <RuleClause alignStart className="flex-grow-1" label={elseLabel}>
                  <OutcomeFields
                    autoFocus
                    onChange={(then) => {
                      setElseEditing({ ...elseEditing, then });
                    }}
                    outcome={elseEditing.then}
                    readOnly={elseEditing.savingFrom != null}
                  />
                </RuleClause>
                <div className="tab-rule-controls tab-rule-controls-editing">
                  <Button
                    onClick={() => {
                      setElseEditing(null);
                    }}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    {chrome.i18n.getMessage("options_tabRules_cancel")}
                  </Button>
                  <Button
                    disabled={elseEditing.savingFrom != null || !isValidOutcome(elseEditing.then)}
                    size="sm"
                    type="submit"
                    variant="primary"
                  >
                    {chrome.i18n.getMessage("options_save")}
                  </Button>
                  <RuleCount count={savedCount(elseRule?.id)} preview />
                </div>
              </form>
            </li>
          ) : (
            <li className="list-group-item d-flex align-items-start gap-2 bg-body-tertiary">
              <RuleClause className="flex-grow-1" label={elseLabel}>
                <RuleOutcomeText outcome={elseOutcome} />
              </RuleClause>
              <div className="tab-rule-controls">
                <RuleCount count={savedCount(elseRule?.id)} />
                <Button
                  aria-label={chrome.i18n.getMessage("options_tabRules_editElse")}
                  onClick={() => {
                    setElseEditing({ savingFrom: null, then: elseOutcome });
                  }}
                  size="sm"
                  title={chrome.i18n.getMessage("options_tabRules_editElse")}
                  variant="outline-secondary"
                >
                  <i className="fas fa-pen" />
                </Button>
              </div>
            </li>
          )}
        </ul>
      </div>
    </>
  );
}

function RuleCount({ count, preview = false }: { count: number | null; preview?: boolean }) {
  const tooltipId = useId();
  const formattedCount = (count ?? 0).toLocaleString();
  const label = chrome.i18n.getMessage(
    count === 1 ? "options_tabRules_countOne" : "options_tabRules_countMany",
    [formattedCount],
  );
  return (
    <OverlayTrigger
      delay={0}
      overlay={
        <Tooltip id={tooltipId}>
          {chrome.i18n.getMessage(
            preview ? "options_tabRules_countPreview" : "options_tabRules_countDescription",
          )}
        </Tooltip>
      }
      placement="top"
      transition={false}
      trigger={["hover", "focus"]}
    >
      <span
        aria-label={label}
        aria-live={preview ? "polite" : undefined}
        className={cx("tab-rule-count badge rounded-pill text-body-secondary", {
          "tab-rule-count-empty": count === 0 || count == null,
          "tab-rule-count-preview": preview,
        })}
        tabIndex={0}
      >
        {preview ? label : formattedCount}
      </span>
    </OverlayTrigger>
  );
}

function conditionLabel(position: number) {
  return chrome.i18n.getMessage(position === 0 ? "options_tabRules_if" : "options_tabRules_elseIf");
}

const CONDITION_TYPE_MESSAGES: Record<ConditionType, string> = {
  appWindow: "options_tabRules_condition_appWindow",
  audible: "options_tabRules_condition_audible",
  groupId: "options_tabRules_condition_grouped",
  groupTitle: "options_tabRules_condition_groupTitle",
  pinned: "options_tabRules_condition_pinned",
  title: "options_tabRules_condition_title",
  url: "options_tabRules_condition_url",
};

function conditionTypeLabel(type: ConditionType) {
  return chrome.i18n.getMessage(CONDITION_TYPE_MESSAGES[type]);
}

function RuleConditions({ rule }: { rule: TabRule }) {
  return (
    <div className="tab-rule-shrink">
      {rule.when.map((condition, index) => (
        <div
          className={cx("tab-rule-line gap-2", conditionClassName(index, rule.when.length))}
          key={index}
        >
          {index > 0 && <RuleJoin match={rule.match} />}
          <ConditionText condition={condition} />
        </div>
      ))}
    </div>
  );
}

// Places a condition along the dashed line tying a rule's later conditions to its "If" badge.
function conditionClassName(index: number, count: number) {
  return cx("tab-rule-condition", {
    "tab-rule-condition-continues": index < count - 1,
    "tab-rule-condition-join": index > 0,
  });
}

function RuleJoin({ match }: { match: TabRule["match"] }) {
  return (
    <span className="badge rounded-pill badge-outline text-body-secondary tab-rule-join-badge">
      {chrome.i18n.getMessage(match === "some" ? "options_tabRules_or" : "options_tabRules_and")}
    </span>
  );
}

function ConditionText({ condition }: { condition: TabCondition }) {
  switch (condition.type) {
    case "groupTitle":
    case "title":
    case "url":
      return (
        <span className="text-nowrap tab-rule-shrink">
          {conditionTypeLabel(condition.type)}{" "}
          <code className="tab-rule-value">{condition.value}</code>
        </span>
      );
    case "appWindow":
      return (
        <span className="text-nowrap">
          <i className="fas fa-window-maximize me-1" />
          {conditionTypeLabel("appWindow")}
        </span>
      );
    case "audible":
      return (
        <span className="text-nowrap">
          <i className="fas fa-volume-up me-1" />
          {conditionTypeLabel("audible")}
        </span>
      );
    case "groupId":
      return (
        <span className="text-nowrap">
          {condition.op === "none"
            ? chrome.i18n.getMessage("options_tabRules_condition_notGrouped")
            : conditionTypeLabel("groupId")}
        </span>
      );
    case "pinned":
      return (
        <span className="text-nowrap">
          <i className="fas fa-thumbtack me-1" />
          {conditionTypeLabel("pinned")}
        </span>
      );
    default:
      condition satisfies never;
      return null;
  }
}

// Shared by the new rule form and inline editing so both match a rule row's layout exactly.
function RuleForm({
  canSave,
  count,
  conditionLabel,
  draft,
  errors,
  id,
  onCancel,
  onChange,
  onSubmit,
  readOnly,
}: {
  canSave: boolean;
  count: number | null;
  conditionLabel: string;
  draft: Draft;
  errors: DraftErrors | null;
  id: string;
  onCancel: () => void;
  onChange: (draft: Draft) => void;
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  readOnly: boolean;
}) {
  function updateCondition(index: number, condition: ConditionDraft) {
    onChange({
      ...draft,
      conditions: draft.conditions.map((c, i) => (i === index ? condition : c)),
    });
  }

  return (
    <form
      className="flex-grow-1 d-flex align-items-start gap-2"
      onKeyDown={(event) => {
        if (event.key === "Escape") onCancel();
      }}
      onSubmit={onSubmit}
    >
      <RuleLine
        editable
        ifLabel={conditionLabel}
        then={
          <OutcomeFields
            onChange={(then) => {
              onChange({ ...draft, then });
            }}
            outcome={draft.then}
            readOnly={readOnly}
          />
        }
      >
        <div className="tab-rule-conditions">
          {draft.conditions.map((condition, index) => {
            const error = errors?.conditions[index] ?? null;
            const inputId = `${id}-${index}`;
            return (
              <div
                className={cx(
                  "d-flex align-items-start gap-2",
                  conditionClassName(index, draft.conditions.length),
                )}
                key={index}
              >
                {index > 0 && (
                  <select
                    aria-label={chrome.i18n.getMessage("options_tabRules_match")}
                    className="form-select form-select-sm tab-rule-join"
                    disabled={readOnly}
                    name={`${inputId}-match`}
                    onChange={(event) => {
                      onChange({ ...draft, match: event.target.value as Draft["match"] });
                    }}
                    value={draft.match}
                  >
                    <option value="every">{chrome.i18n.getMessage("options_tabRules_and")}</option>
                    <option value="some">{chrome.i18n.getMessage("options_tabRules_or")}</option>
                  </select>
                )}
                <select
                  aria-label={chrome.i18n.getMessage("options_tabRules_condition")}
                  autoFocus={index === 0 && !hasTextValue(condition.type)}
                  className="form-select form-select-sm w-auto"
                  disabled={readOnly}
                  name={`${inputId}-conditionType`}
                  onChange={(event) => {
                    updateCondition(index, {
                      ...condition,
                      type: event.target.value as ConditionType,
                    });
                  }}
                  value={condition.type}
                >
                  {CONDITION_TYPES.filter(
                    // A rule imported from a Chromium build keeps its condition.
                    (type) => HAS_APP_WINDOWS || type !== "appWindow" || type === condition.type,
                  ).map((type) => (
                    <option
                      // Conditions without text have nothing to configure, so repeating one in a
                      // rule changes nothing.
                      disabled={
                        !hasTextValue(type) &&
                        type !== condition.type &&
                        draft.conditions.some((other) => other.type === type)
                      }
                      key={type}
                      value={type}
                    >
                      {conditionTypeLabel(type)}
                    </option>
                  ))}
                </select>
                <div className="tab-rule-input">
                  {hasTextValue(condition.type) && (
                    <>
                      <input
                        aria-describedby={error != null ? `${inputId}-error` : undefined}
                        aria-invalid={error != null}
                        aria-label={conditionTypeLabel(condition.type)}
                        autoFocus
                        className={cx("form-control form-control-sm", {
                          "is-invalid": error != null,
                        })}
                        id={inputId}
                        onChange={(event) => {
                          updateCondition(index, { ...condition, value: event.target.value });
                        }}
                        readOnly={readOnly}
                        type="text"
                        value={condition.value}
                      />
                      {error != null && (
                        <div className="form-text text-danger mt-1" id={`${inputId}-error`}>
                          {error}
                        </div>
                      )}
                    </>
                  )}
                </div>
                {draft.conditions.length > 1 && (
                  <Button
                    aria-label={chrome.i18n.getMessage("options_tabRules_removeCondition")}
                    className="text-body-secondary"
                    disabled={readOnly}
                    onClick={() => {
                      onChange({
                        ...draft,
                        conditions: draft.conditions.filter((_, i) => i !== index),
                      });
                    }}
                    size="sm"
                    title={chrome.i18n.getMessage("options_tabRules_removeCondition")}
                    type="button"
                    variant="outline-secondary"
                  >
                    <i className="fas fa-times" />
                  </Button>
                )}
              </div>
            );
          })}
          <div>
            <Button
              disabled={readOnly}
              onClick={() => {
                onChange({ ...draft, conditions: [...draft.conditions, EMPTY_CONDITION] });
              }}
              size="sm"
              type="button"
              variant="link"
            >
              <i className="fas fa-plus me-1" />
              {chrome.i18n.getMessage("options_tabRules_addCondition")}
            </Button>
          </div>
          {errors?.rule != null && <div className="form-text text-danger mt-0">{errors.rule}</div>}
        </div>
      </RuleLine>
      <div className="tab-rule-controls tab-rule-controls-editing">
        <Button onClick={onCancel} size="sm" type="button" variant="secondary">
          {chrome.i18n.getMessage("options_tabRules_cancel")}
        </Button>
        <Button disabled={!canSave} size="sm" type="submit" variant="primary">
          {chrome.i18n.getMessage("options_save")}
        </Button>
        <RuleCount count={count} preview />
      </div>
    </form>
  );
}

function RuleLine({
  children,
  editable = false,
  ifLabel,
  then,
}: {
  children: React.ReactNode;
  // Forms stack "Then" under "If", since either can grow to several lines of controls.
  editable?: boolean;
  ifLabel: string;
  then: React.ReactNode;
}) {
  return (
    <div
      className={cx(
        "d-flex column-gap-3 row-gap-1 flex-grow-1 tab-rule-shrink",
        // Forms stretch each clause to the full width so their controls stay put as values change.
        editable ? "flex-column" : "flex-wrap align-items-start",
      )}
    >
      <RuleClause alignStart className="tab-rule-if" label={ifLabel}>
        {children}
      </RuleClause>
      <RuleClause
        alignStart={editable}
        className="tab-rule-then"
        label={chrome.i18n.getMessage("options_tabRules_then")}
      >
        {then}
      </RuleClause>
    </div>
  );
}

function RuleOutcomeText({ outcome }: { outcome: RuleOutcome }) {
  switch (outcome.action) {
    case "lock":
      return (
        <div className="text-nowrap">
          <i className="fas fa-lock me-1" />
          {chrome.i18n.getMessage("options_tabRules_action_lock")}
        </div>
      );
    case "stale": {
      // The marker splits the message where the duration goes, so it can be styled like condition
      // values wherever a translation puts it.
      const [beforeDuration, afterDuration] = chrome.i18n
        .getMessage("options_tabRules_action_staleAfter", [DURATION_MARKER])
        .split(DURATION_MARKER);
      return (
        <div>
          {beforeDuration}
          <code className="text-nowrap">
            <DurationText seconds={outcome.afterSeconds} />
          </code>
          {afterDuration}
          {outcome.save === "none" && (
            <div className="form-text mt-0">
              {chrome.i18n.getMessage("options_tabRules_save_none")}
            </div>
          )}
        </div>
      );
    }
    default:
      outcome satisfies never;
      return null;
  }
}

function RuleClause({
  alignStart = false,
  children,
  className,
  label,
}: {
  alignStart?: boolean;
  children?: React.ReactNode;
  className?: string;
  label: string;
}) {
  return (
    <div
      className={cx(
        "tab-rule-clause d-flex gap-2",
        alignStart ? "align-items-start" : "align-items-center",
        className,
      )}
    >
      <div className="tab-rule-line flex-shrink-0">
        <span className="badge rounded-pill bg-body-secondary text-body-secondary text-uppercase tab-rule-badge">
          {label}
        </span>
      </div>
      {children}
    </div>
  );
}

// The "Then" action select, plus the duration when the action marks tabs stale. Switching to stale
// starts from the default duration rather than one entered before.
function OutcomeFields({
  autoFocus = false,
  onChange,
  outcome,
  readOnly,
}: {
  autoFocus?: boolean;
  onChange: (outcome: RuleOutcome) => void;
  outcome: RuleOutcome;
  readOnly: boolean;
}) {
  const saveId = useId();
  return (
    <div className="d-flex flex-column gap-2">
      <select
        aria-label={chrome.i18n.getMessage("options_tabRules_action")}
        autoFocus={autoFocus}
        className="form-select form-select-sm w-auto align-self-start"
        disabled={readOnly}
        name="action"
        onChange={(event) => {
          onChange(
            event.target.value === "stale"
              ? { action: "stale", afterSeconds: DEFAULT_STALE_AFTER_SECONDS, save: "corral" }
              : { action: "lock" },
          );
        }}
        value={outcome.action}
      >
        <option value="lock">{chrome.i18n.getMessage("options_tabRules_action_lock")}</option>
        <option value="stale">{chrome.i18n.getMessage("options_tabRules_action_stale")}</option>
      </select>
      {outcome.action === "stale" && (
        <>
          <DurationInput
            error={outcome.afterSeconds === 0}
            onChange={(afterSeconds) => {
              onChange({ ...outcome, afterSeconds });
            }}
            readOnly={readOnly}
            seconds={outcome.afterSeconds}
          />
          <div className="form-check form-switch">
            <input
              checked={outcome.save === "corral"}
              className="form-check-input"
              disabled={readOnly}
              id={saveId}
              onChange={(event) => {
                onChange({ ...outcome, save: event.target.checked ? "corral" : "none" });
              }}
              type="checkbox"
            />
            <label className="form-check-label" htmlFor={saveId}>
              {chrome.i18n.getMessage("options_tabRules_save_corral")}
            </label>
          </div>
        </>
      )}
    </div>
  );
}

// Days, hours, minutes and seconds inputs for a duration. A value `onChange` rejects by returning
// false stays in the inputs for the user to fix.
function DurationInput({
  error,
  onChange,
  readOnly = false,
  seconds: totalSeconds,
}: {
  error: boolean;
  onChange: (seconds: number) => boolean | void;
  readOnly?: boolean;
  seconds: number;
}) {
  const { days, hours, minutes, seconds } = splitDuration(totalSeconds);

  function commit(next: { days: number; hours: number; minutes: number; seconds: number }) {
    return onChange(((next.days * 24 + next.hours) * 60 + next.minutes) * 60 + next.seconds);
  }

  const daysDraft = useDraftInput(days, (value) =>
    commit({ days: value, hours, minutes, seconds }),
  );
  const hoursDraft = useDraftInput(hours, (value) =>
    commit({ days, hours: value, minutes, seconds }),
  );
  const minutesDraft = useDraftInput(minutes, (value) =>
    commit({ days, hours, minutes: value, seconds }),
  );
  const secondsDraft = useDraftInput(seconds, (value) =>
    commit({ days, hours, minutes, seconds: Math.min(59, value) }),
  );

  return (
    <div>
      <div className="input-group">
        <input
          className="form-control"
          min="0"
          name="days"
          readOnly={readOnly}
          type="number"
          {...daysDraft}
        />
        <abbr className="input-group-text">
          {chrome.i18n.getMessage("options_option_timeInactive_abbr_days")}
        </abbr>
        <input
          className="form-control"
          min="0"
          name="hours"
          readOnly={readOnly}
          type="number"
          {...hoursDraft}
        />
        <abbr className="input-group-text">
          {chrome.i18n.getMessage("options_option_timeInactive_abbr_hours")}
        </abbr>
        <input
          className="form-control"
          min="0"
          name="minutes"
          readOnly={readOnly}
          type="number"
          {...minutesDraft}
        />
        <abbr className="input-group-text">
          {chrome.i18n.getMessage("options_option_timeInactive_abbr_minutes")}
        </abbr>
        <input
          className="form-control"
          min="0"
          name="seconds"
          readOnly={readOnly}
          type="number"
          {...secondsDraft}
        />
        <abbr className="input-group-text">
          {chrome.i18n.getMessage("options_option_timeInactive_abbr_seconds")}
        </abbr>
      </div>
      {error && (
        <div className="form-text text-danger">
          {chrome.i18n.getMessage("options_option_timeInactive_error_zero")}
        </div>
      )}
      <div className="form-text">{formatDuration(totalSeconds)}</div>
    </div>
  );
}

function splitDuration(totalSeconds: number) {
  const totalMinutes = Math.floor(totalSeconds / 60);
  return {
    days: Math.floor(totalMinutes / (24 * 60)),
    hours: Math.floor((totalMinutes % (24 * 60)) / 60),
    minutes: totalMinutes % 60,
    seconds: totalSeconds % 60,
  };
}

const DURATION_MARKER = "\uE000";

// A duration of one unit spelled out, like "5 hours", since "5h" is too terse alone. Several units
// are compact and spelled out on hover.
function DurationText({ seconds }: { seconds: number }) {
  const { days, hours, minutes, seconds: secondsPart } = splitDuration(seconds);
  const unitCount = [days, hours, minutes, secondsPart].filter((value) => value > 0).length;
  return unitCount <= 1 ? (
    <time dateTime={formatDatetimeDuration(seconds)}>{formatDuration(seconds)}</time>
  ) : (
    <time dateTime={formatDatetimeDuration(seconds)} title={formatDuration(seconds)}>
      {formatShortDuration(seconds)}
    </time>
  );
}

/**
 * A compact duration like "3d 04h 15m 13s", from the largest unit that isn't zero to the smallest.
 * Units after the first are zero-padded so each reads like a clock's: "8s", but "3m 08s".
 */
function formatShortDuration(totalSeconds: number): string {
  const { days, hours, minutes, seconds } = splitDuration(totalSeconds);
  const units = [
    [days, "options_option_timeInactive_abbr_days"],
    [hours, "options_option_timeInactive_abbr_hours"],
    [minutes, "options_option_timeInactive_abbr_minutes"],
    [seconds, "options_option_timeInactive_abbr_seconds"],
  ] as const;
  const first = units.findIndex(([value]) => value > 0);
  const last = findLastIndex(units, ([value]) => value > 0);
  if (first === -1) return `0${chrome.i18n.getMessage("options_option_timeInactive_abbr_seconds")}`;
  return units
    .slice(first, last + 1)
    .map(
      ([value, unit], index) =>
        `${index === 0 ? value : String(value).padStart(2, "0")}${chrome.i18n.getMessage(unit)}`,
    )
    .join(" ");
}

// A duration for `<time datetime>`, like "P3DT4H15M13S".
function formatDatetimeDuration(totalSeconds: number): string {
  const { days, hours, minutes, seconds } = splitDuration(totalSeconds);
  const time = [
    [hours, "H"],
    [minutes, "M"],
    [seconds, "S"],
  ]
    .flatMap(([value, unit]) => (value === 0 ? [] : [`${value}${unit}`]))
    .join("");
  if (days === 0 && time === "") return "PT0S";
  return `P${days === 0 ? "" : `${days}D`}${time === "" ? "" : `T${time}`}`;
}

function formatDuration(totalSeconds: number): string {
  const { days, hours, minutes, seconds } = splitDuration(totalSeconds);
  const parts: string[] = [];
  if (days > 0)
    parts.push(
      chrome.i18n.getMessage(
        days === 1
          ? "options_option_timeInactive_duration_day"
          : "options_option_timeInactive_duration_days",
        [String(days)],
      ),
    );
  if (hours > 0)
    parts.push(
      chrome.i18n.getMessage(
        hours === 1
          ? "options_option_timeInactive_duration_hour"
          : "options_option_timeInactive_duration_hours",
        [String(hours)],
      ),
    );
  if (minutes > 0)
    parts.push(
      chrome.i18n.getMessage(
        minutes === 1
          ? "options_option_timeInactive_duration_minute"
          : "options_option_timeInactive_duration_minutes",
        [String(minutes)],
      ),
    );
  if (seconds > 0)
    parts.push(
      chrome.i18n.getMessage(
        seconds === 1
          ? "options_option_timeInactive_duration_second"
          : "options_option_timeInactive_duration_seconds",
        [String(seconds)],
      ),
    );
  return parts.length > 0
    ? parts.join(", ")
    : chrome.i18n.getMessage("options_option_timeInactive_duration_seconds", ["0"]);
}

const EMPTY_CONDITION: ConditionDraft = { type: "url", value: "" };
const EMPTY_DRAFT: Draft = {
  conditions: [EMPTY_CONDITION],
  match: "every",
  then: { action: "lock" },
};

// Every rule except the final "Else" rule, which shows as its own fixed row.
function getListedRules(tabRules: TabRulesConfig): TabRule[] {
  return findElseRule(tabRules) == null ? tabRules.rules : tabRules.rules.slice(0, -1);
}

function conditionToDraft(condition: TabCondition): ConditionDraft | null {
  if (
    (condition.type === "url" || condition.type === "title" || condition.type === "groupTitle") &&
    condition.op === "includes"
  )
    return { type: condition.type, value: condition.value };
  if (condition.type === "appWindow") return { type: "appWindow", value: "" };
  if (condition.type === "audible") return { type: "audible", value: "" };
  if (condition.type === "groupId" && condition.op === "some")
    return { type: "groupId", value: "" };
  if (condition.type === "pinned") return { type: "pinned", value: "" };
  return null;
}

function draftToCondition(draft: ConditionDraft): TabCondition {
  if (draft.type === "appWindow") return { type: "appWindow" };
  if (draft.type === "audible") return { type: "audible" };
  if (draft.type === "groupId") return { type: "groupId", op: "some" };
  if (draft.type === "pinned") return { type: "pinned" };
  return { type: draft.type, op: "includes", value: draft.value };
}

// The parts of a rule the form edits.
function draftToFields(draft: Draft): Pick<TabRule, "match" | "then" | "when"> {
  return { match: draft.match, then: draft.then, when: draft.conditions.map(draftToCondition) };
}

// Only rules whose conditions the form can express are editable.
function ruleToDraft(rule: TabRule): Draft | null {
  const conditions = rule.when.flatMap((condition) => conditionToDraft(condition) ?? []);
  if (conditions.length === 0 || conditions.length !== rule.when.length) return null;
  return { conditions, match: rule.match, then: rule.then };
}

// Rules with the same conditions in any order are duplicates, since the later one could never match.
// `match` only matters once a rule has more than one condition.
function hasSameConditions(a: Pick<TabRule, "match" | "when">, b: Pick<TabRule, "match" | "when">) {
  return (
    a.when.length === b.when.length &&
    xorWith(a.when, b.when, isEqual).length === 0 &&
    (a.when.length <= 1 || a.match === b.match)
  );
}

function isValidOutcome(outcome: RuleOutcome) {
  return outcome.action !== "stale" || outcome.afterSeconds > 0;
}

function isValidDraft(draft: Draft) {
  if (!isValidOutcome(draft.then)) return false;
  // Tab URLs never contain whitespace (spaces are encoded as %20), so a pattern with any can't match.
  return draft.conditions.every(
    (condition) =>
      !hasTextValue(condition.type) ||
      (condition.value.length > 0 && (condition.type !== "url" || !/\s/.test(condition.value))),
  );
}

function draftErrors(draft: Draft, rules: TabRule[], exceptId: string | null): DraftErrors {
  const conditions = draft.conditions.map((condition, index) => {
    if (!hasTextValue(condition.type)) return null;
    if (condition.type === "url" && /\s/.test(condition.value))
      return chrome.i18n.getMessage("options_tabRules_whitespace");
    const repeated = draft.conditions
      .slice(0, index)
      .some((other) => other.type === condition.type && other.value === condition.value);
    if (repeated && condition.value !== "")
      return chrome.i18n.getMessage("options_tabRules_duplicateCondition");
    return null;
  });
  const fields = draftToFields(draft);
  const duplicate = rules.some((rule) => rule.id !== exceptId && hasSameConditions(rule, fields));
  return {
    conditions,
    rule: duplicate ? chrome.i18n.getMessage("options_tabRules_duplicateRule") : null,
  };
}

function hasErrors(errors: DraftErrors) {
  return errors.rule != null || errors.conditions.some((error) => error != null);
}
