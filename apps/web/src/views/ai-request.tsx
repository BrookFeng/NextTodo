// The dialog asking what AI is to do with tasks there are: a folder's (docs/ai.md#整理文件夹), or some alone (docs/ai.md#ai-修改).

import { Switch as Toggle } from "radix-ui";
import { useId, useRef, useState } from "react";
import { acting } from "../domain/calls";
import { checkJobText } from "../domain/text";
import { tr } from "../i18n";
import { useKeptOn } from "../kept";
import { useView } from "../session";
import { Modal } from "../ui/feedback";
import { isSendKey, useEnterSends } from "../ui/keys";
import { installedName } from "./plugin-switches";
import { PromptChips, PromptList } from "./quick-prompts";

/** A request in a box of many lines, sent by the keys set on the device; quick
 * instructions put in what they say, and their list, in its place, changes them. `placeholder` says what an empty one does, which
 * there is none of without; `hint`, what can be asked. Whether it is done without looking at each change is as last picked on this
 * device, unless it is always so, `applies`. */
export function AiRequest({
  title,
  note,
  placeholder,
  hint,
  ok,
  applies = false,
  onSubmit,
  onClose,
}: {
  title: string;
  note?: string | false;
  placeholder?: string;
  hint(apply: boolean): string;
  ok: string;
  applies?: boolean;
  onSubmit(text: string, apply: boolean): void;
  onClose(): void;
}) {
  const [text, setText] = useState("");
  const [editing, setEditing] = useState(false);
  const [picked, setPicked] = useKeptOn("nexttodo.tidyApply");
  const apply = applies || picked;
  const [enterSends] = useEnterSends();
  const [error, setError] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);
  const plugins = acting(useView().board.snapshot.plugins).slice(0, 3).map((p) => `“${installedName(p.package!.manifest)}”`).join(tr("、"));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const c = checkJobText(text);
    if (!c.ok) return setError(c.error);
    if (!c.value.trim() && placeholder === undefined) return setError(tr("要求不能为空"));
    onSubmit(c.value, apply);
    onClose();
  };
  const form = useId();
  if (editing) return <PromptList kind="tidy_prompts" onBack={() => setEditing(false)} onClose={onClose} />;
  return (
    <Modal
      title={title}
      onClose={onClose}
      focus={area}
      footer={
        <>
          <button type="button" className="text-btn" onClick={onClose}>
            {tr("取消")}
          </button>
          <button className="filled-btn" form={form}>
            {ok}
          </button>
        </>
      }
    >
      <form id={form} onSubmit={submit}>
        {note && <p className="group-note">{note}</p>}
        <label className={`field${error ? " error" : ""}`}>
          {tr("要求")}
          <textarea
            ref={area}
            className="job-text"
            rows={5}
            value={text}
            placeholder={placeholder}
            aria-invalid={error ? true : undefined}
            onChange={(e) => (setText(e.target.value), setError(""))}
            onKeyDown={(e) => {
              if (isSendKey(e, enterSends)) {
                e.preventDefault();
                e.currentTarget.form!.requestSubmit();
              }
            }}
          />
          {error ? (
            <span className="hint error-text" role="alert">
              {error}
            </span>
          ) : (
            <span className="hint">
              {hint(apply)}
              {plugins && tr("。也可使用插件{{plugins}}", { plugins })}
            </span>
          )}
        </label>
        <PromptChips kind="tidy_prompts" box={area} onEdit={() => setEditing(true)} />
        {!applies && (
          <label className="field field-switch">
            <span>
              {tr("整理完直接应用")}
              <span className="hint">{tr("不逐条确认，应用后可撤销")}</span>
            </span>
            <Toggle.Root className="switch" checked={picked} onCheckedChange={setPicked}>
              <Toggle.Thumb />
            </Toggle.Root>
          </label>
        )}
      </form>
    </Modal>
  );
}
