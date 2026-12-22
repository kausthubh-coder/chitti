export function requestInChat(id: string) {
  const target = document.getElementById(`request-${id}`);
  if (target?.dataset.groupPending) return target.closest<HTMLElement>(".msg.card.group");
  if (target?.classList.contains("request-wrap")) return target.querySelector<HTMLElement>(".msg.card,form,.msg");
  return target;
}

let asked: string | null = null;

export function askForRequest(id: string) {
  asked = id;
  showAskedRequest();
}

export function showAskedRequest() {
  const content = asked ? requestInChat(asked) : null;
  if (!content) return;
  asked = null;
  showRequest(content);
}

export function showRequest(content: HTMLElement) {
  requestAnimationFrame(() => {
    if (!content.isConnected) return;
    content.tabIndex = -1;
    content.focus({ preventScroll: true });
    content.scrollIntoView({ block: "center", behavior: "instant" });
  });
}
