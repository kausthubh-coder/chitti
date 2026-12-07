type GroupState = {
  seen: { ids: string[] };
  cards: Record<string, { status: string; held: boolean }>;
  group: { via: string; accepted: boolean; answer: string };
};

export const title = "Grouped approvals";

export function state(v: GroupState) {
  if (v.group.via !== "none") {
    if (!v.group.accepted) {
      return v.group.via === "notification" || v.group.via === "call"
        ? "Open chat to answer the group"
        : "No items answered";
    }
    return v.group.answer === "approve" ? "Eligible items allowed" : "Eligible items denied";
  }
  if (!v.seen.ids.length) return "Group in chat";
  const open = v.seen.ids.filter((id) => v.cards[id].status === "open" && !v.cards[id].held).length;
  if (open === v.seen.ids.length) return "Full list reviewed";
  return open ? "Some reviewed items still qualify" : "No reviewed items qualify";
}

export function group(v: GroupState) {
  if (v.group.via !== "none") return "press handled";
  return v.seen.ids.length ? "reviewed" : "ready";
}

export const colors = { "press handled": "teal", reviewed: "orange", ready: "tan" };

export function step(action: string, _from: GroupState, to: GroupState) {
  if (action === "ReviewGroup") return "you review each item";
  if (action === "YouPressGroupAnswer") {
    if (to.group.via === "notification" || to.group.via === "call") return "attempt from notification or call";
    if (!to.group.accepted) return "you press Allow all or Deny all";
    return to.group.answer === "approve" ? "you press Allow all" : "you press Deny all";
  }
  if (action === "BotActs") return "the bot acts on the answer";
  if (action === "BotPostsAnother") return "the bot posts another similar item";
  if (action === "Done") return null;
  return "a reviewed item closes or is taken over";
}
