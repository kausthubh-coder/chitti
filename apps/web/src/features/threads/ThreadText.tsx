import { hostedThreadLink, type ThreadRef, threadTextParts, threadTitle } from "@chitti/core/t3Links.logic";
import { CodeXml } from "lucide-react";
import { navigate, pathOf } from "../../lib/router";
import { useChitti } from "../../lib/store";
import "./threadText.css";

function ThreadChip({ thread }: { thread: ThreadRef }) {
  const { state } = useChitti();
  const followed = state.t3Threads[thread.id];
  const label = (
    <>
      <CodeXml className="i" aria-hidden />
      <span>{followed?.title ?? threadTitle(thread)}</span>
    </>
  );
  if (followed) {
    const route = { name: "bot" as const, botId: followed.botId, thread: thread.id };
    return (
      <a
        className="threadchip"
        href={pathOf(route)}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey) return;
          e.preventDefault();
          navigate(route);
        }}
      >
        {label}
      </a>
    );
  }
  if (!thread.machine) return <span className="threadchip">{label}</span>;
  return (
    <a className="threadchip" href={hostedThreadLink(thread.machine, thread.id)} target="_blank" rel="noreferrer">
      {label}
    </a>
  );
}

export function ThreadText({ text }: { text: string }) {
  return threadTextParts(text).map((part, i) =>
    "thread" in part ? <ThreadChip key={i} thread={part.thread} /> : part.text,
  );
}
