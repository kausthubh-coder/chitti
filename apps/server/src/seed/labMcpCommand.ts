import { createInterface } from "node:readline";
import { answerMcp, labNotes } from "./labMcp.logic.ts";

if (!process.env.NOTES_KEY) {
  console.error("Error: NOTES_KEY is missing");
  process.exit(1);
}
const notes = labNotes();
for await (const line of createInterface({ input: process.stdin })) {
  const answer = answerMcp(JSON.parse(line), notes);
  if (answer) console.log(JSON.stringify(answer));
}
