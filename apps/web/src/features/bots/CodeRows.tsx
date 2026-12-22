import { CODING_MODES, codingAccessOf, codingCommand, toggleProject } from "@chitti/core/coding.logic";
import type { Bot, CodingAccess, CodingMode } from "@chitti/core/protocol";
import { RULE_CHOICES } from "@chitti/core/rules.logic";
import { useRestView } from "../../lib/useRestView";
import { useSave } from "../../lib/useSave";
import { ActRow, Group, PickRow, Problem } from "../../ui/kit";

export function CodeRows({ bot }: { bot: Bot }) {
  const { off, problem, save } = useSave();
  const { data, failed, loading, retry } = useRestView<{ projects: string[] }>(null, "/api/t3/projects");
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
        aside={
          failed ? (
            <button type="button" className="textbtn" onClick={retry}>
              Try again
            </button>
          ) : null
        }
        help={failed ? "Couldn't load your projects." : loading && !data ? "Loading your projects…" : undefined}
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
