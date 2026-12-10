import { useState } from "react";
import { LuPlus, LuRefreshCw } from "react-icons/lu";
import { Select, portal, t } from "../portal";

/**
 * A model as a choice instead of typed: the endpoint's own, the models the endpoint lists, and the one kept when it
 * is not among them (a model added by name, or one the endpoint no longer lists). `onDetect` asks the endpoint for
 * its models, the way the provider settings ask; a model the endpoint does not list can be added by name, which is
 * what the plus is for. Without `onDetect` there is no button to ask, and without `onAdd` no way to add by name.
 */
export function ModelPicker({
  value,
  onChange,
  models,
  onDetect,
  detecting,
  error,
  onAdd,
  id,
  label,
  disabled,
}: {
  value: string;
  onChange: (model: string) => void;
  /** The models the endpoint lists, and the ones added by name. */
  models: string[];
  /** Asks the endpoint for its models; without it there is no button to do so. */
  onDetect?: () => void;
  detecting?: boolean;
  /** What the last ask said when it could not. */
  error?: string | null;
  /** Adds a model by name, when the endpoint does not list it. */
  onAdd?: (name: string) => void;
  id?: string;
  /** What the menu is called; the editing picker is not called Model like the generating one. */
  label?: string;
  disabled?: boolean;
}) {
  const { ui } = portal;
  const [adding, setAdding] = useState(false);
  const [named, setNamed] = useState("");
  const options = [
    { value: "", label: t("The endpoint's own") },
    ...models.map((model) => ({ value: model, label: model })),
    ...(value && !models.includes(value) ? [{ value, label: value }] : []),
  ];
  const add = () => {
    const name = named.trim();
    if (!name || !onAdd) return;
    onAdd(name);
    setNamed("");
    setAdding(false);
  };
  const iconBtn = "grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-fg/5 text-fg-muted hover:bg-fg/10 hover:text-fg disabled:pointer-events-none disabled:opacity-35";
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
      </div>
      {adding && (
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
      {error && (
        <p role="alert" className="mt-1 text-[11px] text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
