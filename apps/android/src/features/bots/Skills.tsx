import type { Bot, SharedSkill, SkillReview } from "@chitti/core/protocol";
import { skillTitle } from "@chitti/core/skillMenu.logic";
import { useState } from "react";
import { View } from "react-native";
import { useApiResult } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { useSave } from "../../lib/useSave";
import { T } from "../../ui/kit";
import { ActRow, Field, Group, Note, OpenRow, Problem, Row } from "../../ui/rows";
import { SearchBox } from "../../ui/SearchBox";
import { ModalSheet } from "../../ui/Sheet";

const useSkills = () => useApiResult<SharedSkill[]>("/api/skills", 0);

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
        help={`Type /${name} in the chat to run it. ${skill?.typedOnly ? "It only runs when you do." : "The bot also uses it when it fits."}`}
      >
        <Field
          label="Name in the chat"
          value={title}
          placeholder={skillTitle(name)}
          maxLength={80}
          returnKeyType="done"
          onChangeText={setTitle}
          onBlur={rename}
        />
      </Group>
      <Problem>{problem}</Problem>
      {skill?.description ? (
        <Group label="What it does">
          <View style={{ paddingHorizontal: 16, paddingVertical: 14 }}>
            <T>{skill.description}</T>
          </View>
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
  const { c } = useTheme();
  const { data, failed, loading, retry } = useSkills();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<SharedSkill | null>(null);
  const q = query.trim().normalize("NFC").toLowerCase();
  const offered = (data ?? []).filter(({ name }) => !bot.skills.includes(name));
  const matches = (text: string) => text.normalize("NFC").toLowerCase().includes(q);
  const named = offered.filter(({ name }) => matches(name) || matches(skillTitle(name)));
  const shown = [...named, ...offered.filter((s) => !named.includes(s) && matches(s.description))];
  return (
    <>
      <SearchBox
        label="Search skills"
        placeholder={data ? `Search ${offered.length} skills` : undefined}
        query={query}
        onQuery={setQuery}
      />
      <Group>
        {failed || (!loading && !data) ? (
          <ActRow title="Couldn't load the skills. Try again" onAct={retry} />
        ) : shown.length ? (
          shown.map((skill) => (
            <OpenRow
              key={skill.name}
              title={skillTitle(skill.name)}
              sub={
                <T v="meta" color={c.ink3} lines={2}>
                  {skill.description}
                </T>
              }
              onOpen={() => setPicked(skill)}
            />
          ))
        ) : (
          <Note>
            {!data ? "Loading…" : q ? `No skill matches "${query.trim()}".` : "It has every skill on this Mac."}
          </Note>
        )}
      </Group>
      {picked ? <ReviewSkill bot={bot} skill={picked} onClose={() => setPicked(null)} /> : null}
    </>
  );
}

function ReviewSkill({ bot, skill, onClose }: { bot: Bot; skill: SharedSkill; onClose: () => void }) {
  const { c } = useTheme();
  const { data, failed, loading } = useApiResult<SkillReview>(
    `/api/skills/review?name=${encodeURIComponent(skill.name)}`,
    0,
  );
  const { off, problem, save } = useSave();
  const add = async () => {
    const done = await save({
      type: "bot.update",
      botId: bot.id,
      patch: { skills: [...bot.skills, skill.name] },
      skillGuard: { name: skill.name, createdAt: bot.createdAt, revision: data?.revision },
    });
    if (done) onClose();
  };
  return (
    <ModalSheet
      title={skillTitle(skill.name)}
      action={{ label: "Add skill", ready: Boolean(data) && !off, run: add }}
      onClose={onClose}
    >
      <T color={c.ink2} style={{ paddingHorizontal: 4, fontSize: 15, lineHeight: 21 }}>
        {skill.description}
      </T>
      <Problem>
        {failed || (!loading && !data) ? "Couldn't open this skill. Close it and choose it again." : problem}
      </Problem>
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
    </ModalSheet>
  );
}
