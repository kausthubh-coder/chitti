import { CODING_MODES, codingAccessOf, codingCommand, toggleProject } from "@chitti/core/coding.logic";
import type { Bot, CodingAccess, CodingMode } from "@chitti/core/protocol";
import { RULE_CHOICES } from "@chitti/core/rules.logic";
import { useApiResult } from "../../lib/store";
import { useSave } from "../../lib/useSave";
import { ActRow, Group, PickRow, Problem, TextButton } from "../../ui/rows";

export function CodeRows({ bot }: { bot: Bot }) {
  const { off, problem, save } = useSave();
  const { data, failed, loading, retry } = useApiResult<{ projects: string[] }>("/api/t3/projects", 0);
  const missing = failed || (!loading && !data);
  const access = codingAccessOf(bot);
  const pick = (next: CodingAccess) => save(codingCommand(bot.id, next));
  const mode = CODING_MODES.find(({ value }) => value === access.mode)!;
  const known = [...new Set([...(data?.projects ?? []), ...(access.projects ?? [])])].sort();
  return (
    <>
      <Group label="Coding threads" help="Merging always asks you first. It can only see threads it started.">
        <PickRow
          title="Start one"
          name="Start a coding thread"
          options={RULE_CHOICES.filter(({ value }) => value !== "never")}
          picked={access.unasked ? "allow" : "ask"}
          disabled={off}
          onPick={(value) => pick({ ...access, unasked: value === "allow" })}
        />
        <PickRow
          title="In a thread"
          sub={mode.detail}
          name="What a thread may do"
          options={CODING_MODES}
          picked={access.mode}
          disabled={off}
          onPick={(value) => pick({ ...access, mode: value as CodingMode })}
        />
      </Group>
      <Problem>{problem}</Problem>
      <Group
        label="Projects"
        aside={missing ? <TextButton title="Try again" onPress={retry} /> : null}
        help={missing ? "Couldn't load your projects." : data ? undefined : "Loading your projects…"}
      >
        <ActRow
          title="Every project"
          sub="New ones too"
          pressed={access.projects === null}
          disabled={off}
          onAct={() => pick({ ...access, projects: access.projects === null ? [] : null })}
        />
        {known.map((project) => (
          <ActRow
            key={project}
            title={project}
            pressed={access.projects === null || access.projects.includes(project)}
            disabled={off}
            onAct={() => pick(toggleProject(access, project, known))}
          />
        ))}
      </Group>
    </>
  );
}
