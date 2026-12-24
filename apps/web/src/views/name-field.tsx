// The box for the name of what a dialog keeps: a widget's, a saved filter's.

import { type ComponentProps, useEffect, useEffectEvent, useRef, useState } from "react";
import type { Checked } from "../domain/text";
import { tr } from "../i18n";
import { composing } from "../ui/keys";

/** The box, with `error` under it, none being empty. */
export function NameInput({ error, onText, ...input }: { error: string; onText(s: string): void } & ComponentProps<"input">) {
  return (
    <label className={`field${error ? " error" : ""}`}>
      {tr("名字")}
      <input {...input} aria-invalid={error ? true : undefined} onChange={(e) => onText(e.target.value)} />
      {error && (
        <span className="hint error-text" role="alert">
          {error}
        </span>
      )}
    </label>
  );
}

/** One kept at once, as the box is left or the dialog closes, however it closes, if `check` lets it. */
export function NameField({ name, placeholder, check, onName }: { name: string; placeholder?: string; check(s: string): Checked; onName(to: string): void }) {
  const [text, setText] = useState(name);
  const [error, setError] = useState("");
  const kept = useRef(name);
  const keep = () => {
    const c = check(text);
    if (c.ok && c.value !== kept.current) {
      kept.current = c.value;
      onName(c.value);
    }
    return c;
  };
  const left = useEffectEvent(() => void keep());
  useEffect(() => () => left(), []);
  return (
    <NameInput
      value={text}
      error={error}
      placeholder={placeholder}
      enterKeyHint="done"
      onText={(s) => (setText(s), setError(""))}
      onBlur={() => {
        const c = keep();
        if (c.ok) setText(c.value);
        else setError(c.error);
      }}
      onKeyDown={(e) => e.key === "Enter" && !composing(e) && e.currentTarget.blur()}
    />
  );
}
