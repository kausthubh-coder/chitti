import type { Bot, SharedSkill, SkillReview } from "@chitti/core/protocol";
import { skillTitle } from "@chitti/core/skillMenu.logic";
import { Search } from "lucide-react";
import { useState } from "react";
import { useRestView } from "../../lib/useRestView";
import { useSave } from "../../lib/useSave";
import { ActRow, Group, OpenRow, Problem, Row, Sheet } from "../../ui/kit";

const useSkills = () => useRestView<SharedSkill[]>(null, "/api/skills");

export function SkillPage({ bot, name, onGone }: { bot: Bot; name: string; onGone: () => void }) {
  const { data } = useSkills();
  const { off, problem, save } = useSave();
  const skill = data?.find((s) => s.name === name);
  const [opened, setOpened] = useState(bot.skillTitles?.find((t) => t.name === name)?.title ?? null);
  const [title, setTitle] = useState(skillTitle(name, bot.skillTitles));
  const rename = async () => {
    const typed = title.trim();
    const next = typed && typed !== skillTitle(name) ? typed : null;
    if (!next) setTitle(skillTitle(name));
    if (next === opened) return;
    const { id: botId, createdAt } = bot;
    if (await save({ type: "skill.rename", botId, createdAt, name, expected: opened, title: next })) setOpened(next);
  };
  return (
    <>
      <Group
        help={
          <>
            Type <code>/{name}</code> in the chat to run it.{" "}
            {skill?.typedOnly ? "It only runs when you do." : "The bot also uses it when it fits."}
          </>
        }
      >
        <label className="fieldrow">
          <span>Name in the chat</span>
          <input
            className="writein"
            maxLength={80}
            value={title}
            placeholder={skillTitle(name)}
            onChange={(event) => setTitle(event.target.value)}
            onBlur={() => void rename()}
            onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
          />
        </label>
      </Group>
      <Problem>{problem}</Problem>
      {skill?.description ? (
        <Group label="What it does">
          <p className="reading">{skill.description}</p>
        </Group>
      ) : null}
      {skill?.bundledSkills.length ? (
        <Group label="Comes with">
          {skill.bundledSkills.map((part) => (
            <Row key={part} title={part} />
          ))}
        </Group>
      ) : null}
      <Group>
        <ActRow
          title="Take this skill away"
          disabled={off}
          onAct={async () => {
            const done = await save({
              type: "bot.update",
              botId: bot.id,
              patch: { skills: bot.skills.filter((other) => other !== name) },
              skillGuard: { name, createdAt: bot.createdAt },
            });
            if (done) onGone();
          }}
        />
      </Group>
    </>
  );
}

export function AddSkill({ bot }: { bot: Bot }) {
  const { data, failed, retry } = useSkills();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<SharedSkill | null>(null);
  const q = query.trim().normalize("NFC").toLowerCase();
  const offered = (data ?? []).filter(({ name }) => !bot.skills.includes(name));
  const matches = (text: string) => text.normalize("NFC").toLowerCase().includes(q);
  const named = offered.filter(({ name }) => matches(name) || matches(skillTitle(name)));
  const shown = [...named, ...offered.filter((s) => !named.includes(s) && matches(s.description))];
  return (
    <>
      <label className="searchbox">
        <Search className="i s" aria-hidden />
        <input
          className="writein"
          type="search"
          aria-label="Search skills"
          placeholder={data ? `Search ${offered.length} skills` : "Search skills"}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      {failed ? (
        <Group>
          <ActRow title="Couldn't load the skills. Try again" onAct={retry} />
        </Group>
      ) : shown.length ? (
        <Group>
          {shown.map((skill) => (
            <OpenRow
              key={skill.name}
              title={skillTitle(skill.name)}
              sub={<span className="clamp">{skill.description}</span>}
              onOpen={() => setPicked(skill)}
            />
          ))}
        </Group>
      ) : (
        <p className="none">
          {!data ? "Loading…" : q ? `No skill matches "${query.trim()}".` : "It has every skill on this Mac."}
        </p>
      )}
      {picked ? <ReviewSkill bot={bot} skill={picked} onClose={() => setPicked(null)} /> : null}
    </>
  );
}

function ReviewSkill({ bot, skill, onClose }: { bot: Bot; skill: SharedSkill; onClose: () => void }) {
  const { data, failed } = useRestView<SkillReview>(null, `/api/skills/review?name=${encodeURIComponent(skill.name)}`);
  const { off, problem, save } = useSave();
  return (
    <Sheet
      title={skillTitle(skill.name)}
      action={{ label: "Add skill", ready: Boolean(data) && !off }}
      onClose={onClose}
      onSubmit={async () => {
        const done = await save({
          type: "bot.update",
          botId: bot.id,
          patch: { skills: [...bot.skills, skill.name] },
          skillGuard: { name: skill.name, createdAt: bot.createdAt, revision: data?.revision },
        });
        if (done) onClose();
      }}
    >
      <p className="lead">{skill.description}</p>
      <Problem>{failed ? "Couldn't open this skill. Close it and choose it again." : problem}</Problem>
      {data ? (
        <Group
          label={data.partial ? "Some of its files" : "Its files"}
          help="It uses the whole folder, later changes too. Adding it doesn't run it, and doesn't give it any account."
        >
          {data.files.map((path) => (
            <Row key={path} title={path} />
          ))}
        </Group>
      ) : null}
    </Sheet>
  );
}
