import { botName } from "@chitti/core/bots.logic";
import { timeLabel } from "@chitti/core/chat.logic";
import { fileName, fileType, shownFilesUrl } from "@chitti/core/files.logic";
import { type BotState, type FileGroup, type ShownFile, ShownFiles } from "@chitti/core/protocol";
import { FileX, MessageCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { pathOf } from "../../lib/router";
import { useChitti, useNow } from "../../lib/store";
import { ActRow, Group, Row, Segments } from "../../ui/kit";
import { KIND_ICON, openFile } from "./FileCards";
import { pageTitle } from "./FileView";
import "./files.css";

const FILTERS = [
  { value: "all", label: "All", none: "No files in this chat yet." },
  { value: "page", label: "Pages", none: "No pages in this chat yet." },
  { value: "image", label: "Images", none: "No images in this chat yet." },
  { value: "document", label: "Documents", none: "No documents in this chat yet." },
] as const;

async function loadFiles(botId: string, group: FileGroup | null, from: number): Promise<ShownFiles | null> {
  const response = await fetch(shownFilesUrl(botId, group, from), { cache: "no-store" }).catch(() => null);
  const page = response?.ok ? ShownFiles.safeParse(await response.json().catch(() => null)) : null;
  return page?.success ? page.data : null;
}

const joined = (first: ShownFile[], rest: ShownFile[]) => {
  const paths = new Set(first.map(({ path }) => path));
  return [...first, ...rest.filter(({ path }) => !paths.has(path))];
};

export function useShownFiles({ bot, items }: BotState, group: FileGroup | null) {
  const { hasState } = useChitti();
  const newest = items.at(-1)?.id;
  const [list, setList] = useState<ShownFiles | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    void newest;
    void hasState;
    void attempt;
    let shown = true;
    void loadFiles(bot.id, group, 0).then((page) => {
      if (!shown) return;
      setFailed(!page);
      if (page) setList((have) => ({ total: page.total, files: joined(page.files, have?.files ?? []) }));
    });
    return () => {
      shown = false;
    };
  }, [bot.id, group, newest, hasState, attempt]);
  const older = async () => {
    const page = await loadFiles(bot.id, group, list?.files.length ?? 0);
    setFailed(!page);
    if (page) setList((have) => ({ total: page.total, files: joined(have?.files ?? [], page.files) }));
  };
  return { files: list?.files, total: list?.total, failed, older, retry: () => setAttempt((n) => n + 1) };
}

export function ShownFilesPage({ s, onShow }: { s: BotState; onShow: (itemId: string) => void }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["value"]>("all");
  return (
    <>
      <p className="lead">What you and {botName(s.bot)} shared in this chat.</p>
      <Segments label="Kind of file" options={FILTERS} picked={filter} onPick={setFilter} />
      <FileList key={filter} s={s} filter={filter} onShow={onShow} />
    </>
  );
}

function FileList({
  s,
  filter,
  onShow,
}: {
  s: BotState;
  filter: (typeof FILTERS)[number]["value"];
  onShow: (itemId: string) => void;
}) {
  const now = useNow(60_000);
  const { files, total = 0, failed, older, retry } = useShownFiles(s, filter === "all" ? null : filter);
  return (
    <Group>
      {files?.map((file) => (
        <FileRow key={file.path} s={s} file={file} now={now} onShow={() => onShow(file.itemId)} />
      ))}
      {failed ? (
        <ActRow title="Couldn't load the files. Try again" onAct={retry} />
      ) : !files ? (
        <p className="none">Loading…</p>
      ) : !files.length ? (
        <p className="none">{FILTERS.find(({ value }) => value === filter)?.none}</p>
      ) : files.length < total ? (
        <ActRow title="Show older" onAct={older} />
      ) : null}
    </Group>
  );
}

function FileRow({ s, file, now, onShow }: { s: BotState; file: ShownFile; now: number; onShow: () => void }) {
  const { path, at, mine, missing } = file;
  const { bot } = s;
  const type = fileType(path);
  const title = type?.kind === "page" ? pageTitle(path) : fileName(path);
  const sub = [mine ? "You" : botName(bot), type?.label, timeLabel(at, now)].filter(Boolean).join(" · ");
  return (
    <Row
      icon={type && !missing ? KIND_ICON[type.kind] : FileX}
      title={
        type && !missing ? (
          <a
            className="fileopen"
            href={pathOf({ name: "bot", botId: bot.id, page: path })}
            onClick={(event) => openFile(event, bot.id, path)}
          >
            {title}
          </a>
        ) : (
          title
        )
      }
      sub={sub}
      bad={type ? (missing ? "Not in the folder anymore" : undefined) : "Chitti can't open this kind of file"}
      end={
        <button
          type="button"
          className="tap filechat"
          aria-label={`Show ${title} in the chat`}
          title="Show in chat"
          onClick={onShow}
        >
          <MessageCircle className="i" aria-hidden />
        </button>
      }
    />
  );
}
