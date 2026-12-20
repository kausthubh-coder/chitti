export function uploadFields() {
  const normalize = (text: string) => text.trim().replace(/\s+/g, " ");
  const text = (node: Element) => (node instanceof HTMLElement ? node.innerText : (node.textContent ?? ""));
  const accessible = (node: Element) =>
    normalize((node.ariaLabelledByElements ?? []).map(text).join(" ")) ||
    normalize(node.getAttribute("aria-label") ?? "");
  const visible = (node: Element) =>
    !node.closest("[hidden],[inert],[aria-hidden=true]") &&
    node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
    node.getClientRects().length > 0;
  const modal = document.querySelector("dialog:modal");
  const fields = [...document.querySelectorAll<HTMLInputElement>("input[type=file]")];
  const entries = fields.flatMap((input) => {
    if (
      (modal && !modal.contains(input)) ||
      input.matches(":disabled") ||
      input.webkitdirectory ||
      input.closest("[inert],[aria-disabled=true],[aria-hidden=true]")
    )
      return [];
    const labels = [...(input.labels ?? [])];
    const label = accessible(input) || (labels[0] && normalize(text(labels[0]))) || "";
    let section: Element | null = null;
    let heading = "";
    for (
      let node = input.parentElement;
      node && !node.matches("body,form,dialog,[role=dialog]");
      node = node.parentElement
    ) {
      if (
        node.querySelectorAll("input[type=file]").length !== 1 ||
        node.querySelector("input:not([type=file],[type=hidden],[type=button]),textarea,select")
      )
        break;
      if (!visible(node)) continue;
      const title = node.querySelector(":scope > :is(legend,h1,h2,h3,h4,h5,h6,[role=heading],label,div,span,p)");
      const caption =
        accessible(node) ||
        (title && visible(title) && !title.contains(input) && !title.querySelector("button,a,input,[role=button]")
          ? normalize(text(title).split("\n")[0] ?? "")
          : "");
      if (caption && caption.length <= 100 && caption !== label) {
        heading = caption;
        section = node;
        break;
      }
      if (
        labels.some((l) => node.contains(l) && visible(l)) &&
        (visible(input) || node.querySelector("button,[role=button]"))
      )
        section ??= node;
    }
    const control =
      [heading, label && !label.startsWith(`${heading} `) ? label : ""].filter(Boolean).join(" · ") || input.name;
    const aliases = [control, heading, label].filter(Boolean);
    const transfer =
      input.name && input.form?.method === "post" && input.form.enctype === "multipart/form-data"
        ? "form"
        : "immediate";
    return [{ input, section, aliases, control, accept: input.accept, transfer }];
  });
  const matching = (control: string) => entries.filter((field) => field.aliases.includes(control));
  const options = entries
    .filter((field) => field.control && field.control.length <= 200 && matching(field.control).length === 1)
    .slice(0, 16)
    .map(({ control, accept, transfer }) => ({ control, accept, transfer }));
  return { matching, options };
}
