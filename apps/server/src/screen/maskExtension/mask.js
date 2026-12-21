const CARD_FIELD = /cc-(number|csc|exp)|card[-_ ]?(number|num|no)\b|\bcv[cv]2?\b|security[-_ ]?code/i;
const HIDDEN_BY_CODEX = "one-time-code";
const NAMED_BY = ["autocomplete", "name", "id", "placeholder", "aria-label"];

function hideCardFields() {
  for (const field of document.querySelectorAll(`input:not([autocomplete~="${HIDDEN_BY_CODEX}" i])`)) {
    if (!CARD_FIELD.test(NAMED_BY.map((name) => field.getAttribute(name) ?? "").join(" "))) continue;
    const autocomplete = field.getAttribute("autocomplete") ?? "";
    field.setAttribute("autocomplete", `${autocomplete} ${HIDDEN_BY_CODEX}`.trim());
  }
}

new MutationObserver(hideCardFields).observe(document, {
  childList: true,
  subtree: true,
  attributes: true,
  attributeFilter: NAMED_BY,
});
hideCardFields();
