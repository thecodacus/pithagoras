import { useState } from "react";
import { LuEye, LuEyeOff, LuList, LuPencil, LuPlus, LuRefreshCw, LuX } from "react-icons/lu";
import { Select, portal, t } from "../portal";

/**
 * A model as a choice instead of typed: the endpoint's own, the models the endpoint lists that are not hidden, the
 * ones added by name, and the one kept when it is not among them (a model the endpoint no longer lists). `onDetect`
 * asks the endpoint for its models, the way the provider settings ask; a model the endpoint does not list can be
 * added by name, which is what the plus is for. The list button opens what every menu knows — added, listed, hidden
 * — and takes the person's say over it: remove or rename an added one, hide or show a listed one. Each change is
 * the caller's to keep; the picker only says what was asked. Without `onDetect` there is no button to ask, and
 * without `onAdd` no way to add by name; without the managing callbacks no list button.
 */
export function ModelPicker({
  value,
  onChange,
  detected,
  custom,
  hidden,
  onDetect,
  detecting,
  error,
  onAdd,
  onRemove,
  onRename,
  onHide,
  onUnhide,
  id,
  label,
  disabled,
}: {
  value: string;
  onChange: (model: string) => void;
  /** The models the endpoint lists. */
  detected: string[];
  /** The models added by name, kept past the endpoint's list. */
  custom: string[];
  /** The models the endpoint lists that are kept out of the menus. */
  hidden: string[];
  /** Asks the endpoint for its models; without it there is no button to do so. */
  onDetect?: () => void;
  detecting?: boolean;
  /** What the last ask said when it could not. */
  error?: string | null;
  /** Adds a model by name, when the endpoint does not list it. */
  onAdd?: (name: string) => void;
  /** Takes an added model away. */
  onRemove?: (name: string) => void;
  /** Gives an added model another name. */
  onRename?: (from: string, to: string) => void;
  /** Keeps a listed model out of the menus. */
  onHide?: (name: string) => void;
  /** Brings a kept-out model back into the menus. */
  onUnhide?: (name: string) => void;
  id?: string;
  /** What the menu is called; the editing picker is not called Model like the generating one. */
  label?: string;
  disabled?: boolean;
}) {
  const { ui } = portal;
  const [adding, setAdding] = useState(false);
  const [named, setNamed] = useState("");
  const [managing, setManaging] = useState(false);
  // The name being given another one, and what has been typed for it.
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renamed, setRenamed] = useState("");
  // What the menus offer: the endpoint's list without the hidden ones, then the added ones the endpoint does not list.
  const shown = [...detected.filter((model) => !hidden.includes(model)), ...custom.filter((model) => !detected.includes(model))];
  const options = [
    { value: "", label: t("The endpoint's own") },
    ...shown.map((model) => ({ value: model, label: model })),
    ...(value && !shown.includes(value) ? [{ value, label: value }] : []),
  ];
  const add = () => {
    const name = named.trim();
    if (!name || !onAdd) return;
    onAdd(name);
    setNamed("");
    setAdding(false);
  };
  const rename = () => {
    const name = renamed.trim();
    if (!renaming || !name || !onRename) return;
    onRename(renaming, name);
    setRenaming(null);
    setRenamed("");
  };
  const manageable = !!(onRemove || onRename || onHide || onUnhide);
  const iconBtn = "grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-fg/5 text-fg-muted hover:bg-fg/10 hover:text-fg disabled:pointer-events-none disabled:opacity-35";
  const rowBtn = "grid h-6 w-6 shrink-0 place-items-center rounded-md text-fg-muted hover:bg-fg/10 hover:text-fg disabled:pointer-events-none disabled:opacity-35";
  return (
    <div>
      <div className="flex items-center gap-1.5">
        <div className="min-w-0 flex-1">
          <Select<string> id={id} aria-label={label ?? t("Model")} className="w-full" value={value} onChange={onChange} options={options} disabled={disabled} />
        </div>
        {onDetect && (
          <button type="button" onClick={onDetect} disabled={detecting || disabled} title={t("Ask the endpoint for its models")} aria-label={t("Ask the endpoint for its models")} className={iconBtn}>
            <LuRefreshCw aria-hidden className={`h-3.5 w-3.5 ${detecting ? "animate-spin" : ""}`} />
          </button>
        )}
        {onAdd && !adding && (
          <button type="button" onClick={() => setAdding(true)} disabled={disabled} title={t("Add a model by name")} aria-label={t("Add a model by name")} className={iconBtn}>
            <LuPlus aria-hidden className="h-3.5 w-3.5" />
          </button>
        )}
        {manageable && !managing && (
          <button type="button" onClick={() => setManaging(true)} disabled={disabled} title={t("Manage the models")} aria-label={t("Manage the models")} className={iconBtn}>
            <LuList aria-hidden className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {/* A disabled picker is out of reach entirely: a form or panel left open while it is could still reach the
          caller's callbacks, and those are the settings of the provider the picker is of. */}
      {adding && !disabled && (
        <div className="mt-1.5 flex items-center gap-1.5">
          <input
            value={named}
            onChange={(e) => setNamed(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
            placeholder={t("The model's name")}
            aria-label={t("The model's name")}
            maxLength={200}
            spellCheck={false}
            autoComplete="off"
            className={`${ui.classes.input} h-8 min-w-0 flex-1 font-mono text-xs`}
          />
          <button type="button" onClick={add} disabled={!named.trim()} className="text-xs text-accent hover:underline disabled:opacity-50">
            {t("Add")}
          </button>
          <button
            type="button"
            onClick={() => {
              setAdding(false);
              setNamed("");
            }}
            className="text-xs text-fg-muted hover:text-fg"
          >
            {t("Never mind")}
          </button>
        </div>
      )}
      {managing && manageable && !disabled && (
        <div className="mt-1.5 space-y-2 rounded-lg border border-line bg-fg/[0.03] p-2">
          {custom.length > 0 && (
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">{t("Added by name")}</p>
              <ul className="mt-1 space-y-0.5">
                {custom.map((model) => (
                  <li key={model} className="flex items-center gap-1.5">
                    {renaming === model ? (
                      <>
                        <input
                          value={renamed}
                          onChange={(e) => setRenamed(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              rename();
                            }
                            if (e.key === "Escape") {
                              e.preventDefault();
                              setRenaming(null);
                            }
                          }}
                          aria-label={t("The model's new name")}
                          maxLength={200}
                          spellCheck={false}
                          autoComplete="off"
                          autoFocus
                          className={`${ui.classes.input} h-6 min-w-0 flex-1 font-mono text-xs`}
                        />
                        <button type="button" onClick={rename} disabled={!renamed.trim()} className="text-xs text-accent hover:underline disabled:opacity-50">
                          {t("Rename")}
                        </button>
                        <button type="button" onClick={() => setRenaming(null)} className="text-xs text-fg-muted hover:text-fg">
                          {t("Never mind")}
                        </button>
                      </>
                    ) : (
                      <>
                        <span className="min-w-0 flex-1 truncate font-mono text-xs">{model}</span>
                        {onRename && (
                          <button
                            type="button"
                            onClick={() => {
                              setRenaming(model);
                              setRenamed(model);
                            }}
                            title={t("Give it another name")}
                            aria-label={t("Give {name} another name", { name: model })}
                            className={rowBtn}
                          >
                            <LuPencil aria-hidden className="h-3 w-3" />
                          </button>
                        )}
                        {onRemove && (
                          <button type="button" onClick={() => onRemove(model)} title={t("Remove it")} aria-label={t("Remove {name}", { name: model })} className={rowBtn}>
                            <LuX aria-hidden className="h-3 w-3" />
                          </button>
                        )}
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {detected.some((model) => !hidden.includes(model)) && (
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">{t("Listed by the endpoint")}</p>
              <ul className="mt-1 space-y-0.5">
                {detected
                  .filter((model) => !hidden.includes(model))
                  .map((model) => (
                    <li key={model} className="flex items-center gap-1.5">
                      <span className="min-w-0 flex-1 truncate font-mono text-xs">{model}</span>
                      {onHide && (
                        <button type="button" onClick={() => onHide(model)} title={t("Keep it out of the menus")} aria-label={t("Keep {name} out of the menus", { name: model })} className={rowBtn}>
                          <LuEyeOff aria-hidden className="h-3 w-3" />
                        </button>
                      )}
                    </li>
                  ))}
              </ul>
            </div>
          )}
          {hidden.length > 0 && (
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">{t("Hidden")}</p>
              <ul className="mt-1 space-y-0.5">
                {hidden.map((model) => (
                  <li key={model} className="flex items-center gap-1.5">
                    <span className="min-w-0 flex-1 truncate font-mono text-xs text-fg-muted">{model}</span>
                    {onUnhide && (
                      <button type="button" onClick={() => onUnhide(model)} title={t("Bring it back into the menus")} aria-label={t("Bring {name} back into the menus", { name: model })} className={rowBtn}>
                        <LuEye aria-hidden className="h-3 w-3" />
                      </button>
                    )}
                    {custom.includes(model) && onRemove && (
                      <button type="button" onClick={() => onRemove(model)} title={t("Remove it")} aria-label={t("Remove {name}", { name: model })} className={rowBtn}>
                        <LuX aria-hidden className="h-3 w-3" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <button type="button" onClick={() => setManaging(false)} className="text-xs text-fg-muted hover:text-fg">
            {t("Done")}
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-1 text-[11px] text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
