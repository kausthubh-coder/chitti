import { DynamicCard } from "@chitti/core/protocol";

export const weekend = DynamicCard.parse({
  type: "dynamic",
  title: "Weekend by rail",
  submit: "Send preferences",
  blocks: [
    { type: "text", text: "I’ll use these for a short list. No bookings." },
    {
      type: "choice",
      label: "When should we leave?",
      id: "when",
      options: [{ label: "Morning", note: "Arrive before lunch" }, { label: "Afternoon" }],
    },
    {
      type: "choice",
      label: "What matters most?",
      multiple: true,
      id: "priority",
      options: [{ label: "Quiet car" }, { label: "Direct train" }, { label: "Flexible ticket" }],
    },
    { type: "number_input", id: "limit", label: "Maximum fare", min: 20, max: 300, unit: "USD" },
    { type: "text_input", id: "other", label: "Anything else?", required: false },
  ],
});

export const oneQuestion = DynamicCard.parse({
  type: "dynamic",
  title: "Pick a seat",
  submit: "Save seat",
  blocks: [
    { type: "choice", id: "seat", label: "Window or aisle?", options: [{ label: "Window" }, { label: "Aisle" }] },
  ],
});
