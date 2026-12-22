import { useState } from "react";
import { Field, Group, Problem, Sheet } from "../../ui/kit";

export function SecretSheet({
  title,
  setup,
  open,
  field,
  placeholder,
  max,
  save,
  onClose,
}: {
  title: string;
  setup: { url: string; steps: string[] };
  open: string;
  field: string;
  placeholder?: string;
  max: number;
  save: (secret: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const submit = async (form: HTMLFormElement) => {
    const secret = String(new FormData(form).get("secret") ?? "");
    form.reset();
    setBusy(true);
    setProblem(null);
    const failed = await save(secret);
    setBusy(false);
    if (failed) setProblem(failed);
    else onClose();
  };
  return (
    <Sheet title={title} action={{ label: "Connect", ready: !busy }} onClose={onClose} onSubmit={submit}>
      <ol className="ksteps">
        {setup.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <a className="kbig quiet" href={setup.url} target="_blank" rel="noreferrer">
        {open}
      </a>
      <Group help={busy ? "Checking it…" : "Kept in the Mac's keychain. You do this once."}>
        <Field label={field} name="secret" type="password" placeholder={placeholder} required maxLength={max} />
      </Group>
      <Problem>{problem}</Problem>
    </Sheet>
  );
}
