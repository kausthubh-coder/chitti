export const onMac = /Mac|iPhone|iPad/.test(navigator.userAgent);
export const TOUCH_ONLY = "(pointer: coarse) and (hover: none)";

export const somethingOnTop = () =>
  document.querySelector("dialog[open],[role=dialog],.callscreen,.psheet,.screen-overlay,.tbscrim") !== null;

export const holdsText = (target: EventTarget | null) =>
  (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) && target.value !== "";

export const typingIn = (target: EventTarget | null) =>
  target instanceof Element && target.closest("input,textarea,select,[contenteditable]") !== null;
