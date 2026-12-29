import { useTranslation } from "@vetta-org/plugin-sdk";
import { cn, Input, TEXTAREA_FILL_CLASS } from "@vetta-org/ui";
import type { ReactElement } from "react";
import { SOFT_INPUT_CLASS } from "../../../shared/input-style";
import type { DraftFields } from "../hooks/use-draft-actions";
import { DraftFieldRow } from "./draft-field-row";

export function DraftFieldsForm({ fields, onChange }: { fields: DraftFields; onChange: (changes: Partial<DraftFields>) => void }): ReactElement {
  const { t } = useTranslation();
  return (
    <>
      <DraftFieldRow editing label={t("mail.to")}><Input className={SOFT_INPUT_CLASS} value={fields.to} onChange={(event) => onChange({ to: event.target.value })} /></DraftFieldRow>
      <DraftFieldRow editing label={t("mail.cc")}><Input className={SOFT_INPUT_CLASS} value={fields.cc} onChange={(event) => onChange({ cc: event.target.value })} /></DraftFieldRow>
      <DraftFieldRow editing label={t("mail.subject")}><Input className={SOFT_INPUT_CLASS} value={fields.subject} onChange={(event) => onChange({ subject: event.target.value })} /></DraftFieldRow>
      <textarea
        aria-label={t("mail.body")}
        rows={Math.min(18, Math.max(8, fields.text.split("\n").length + 1))}
        className={cn(TEXTAREA_FILL_CLASS, SOFT_INPUT_CLASS)}
        style={{ width: "100%", resize: "vertical", marginTop: "0.75rem", fontSize: "13px", lineHeight: 1.7 }}
        value={fields.text}
        onChange={(event) => onChange({ text: event.target.value })}
      />
    </>
  );
}
