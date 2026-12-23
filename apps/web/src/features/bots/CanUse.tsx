import { accountsOn, defaultAccount } from "@chitti/core/access.logic";
import { type AccessRow, accessCommand, botAccess, brandOf, hasAccess, siteLetter } from "@chitti/core/botAccess.logic";
import { botName } from "@chitti/core/bots.logic";
import { accountRows } from "@chitti/core/connections.logic";
import { inboxCommand } from "@chitti/core/handoffs.logic";
import { botCanUsePlugin, chittiPluginOfApp, pluginOn } from "@chitti/core/plugins.logic";
import type { Bot } from "@chitti/core/protocol";
import { loginAccessFor } from "@chitti/core/rules.logic";
import { screenAccessOf, screenControls } from "@chitti/core/screenAccess.logic";
import { skillTitle } from "@chitti/core/skillMenu.logic";
import { AppWindow, Download, Folder, Globe, type LucideIcon, Plus, Sparkles, Terminal, UserPlus } from "lucide-react";
import { useState } from "react";
import { navigate } from "../../lib/router";
import { useChitti } from "../../lib/store";
import { useSave } from "../../lib/useSave";
import { Brand } from "../../ui/Brand";
import {
  ActRow,
  Alert,
  DoneChip,
  Group,
  OpenRow,
  PickRow,
  Problem,
  Row,
  type RowLook,
  Sheet,
  SwitchRow,
} from "../../ui/kit";
import { BrokenAccount } from "../connections/SignIn";
import { useConnections } from "../connections/useConnections";
import { AppRules } from "../rules/AppRules";
import type { Place } from "./BotProfile";
import { CodeRows } from "./CodeRows";

const MAC_ICONS: Record<string, LucideIcon> = {
  browser: Globe,
  mac: AppWindow,
  downloads: Download,
  jobAccounts: UserPlus,
  internet: Terminal,
  folders: Folder,
};

function useAccess(bot: Bot) {
  const { state } = useChitti();
  const view = useConnections();
  const [accounts, plugins, , phone] = botAccess(state, bot, view).map((group) => group.rows);
  return { state, view, accounts: accounts!, plugins: plugins!, phone: phone! };
}

export function useUses(bot: Bot): string[] {
  const { state, accounts, plugins, phone } = useAccess(bot);
  return [...accounts, ...plugins, ...phone].filter((row) => hasAccess(state, bot, row)).map((row) => row.key);
}

const lookOf = (row: AccessRow): RowLook => ({
  brand: brandOf(row.key),
  title: row.title,
  sub: row.key.startsWith("plugin.") || row.key.startsWith("phone.") ? row.detail : row.subtitle,
});

export function MacAccess({ bot }: { bot: Bot }) {
  const { off, problem, save } = useSave();
  return (
    <>
      <Group label="This Mac">
        {screenControls(screenAccessOf(bot)).map((control) => (
          <PickRow
            key={control.key}
            icon={MAC_ICONS[control.key]!}
            title={control.label}
            sub={control.detail}
            name={control.label}
            options={control.options}
            picked={control.value}
            disabled={off}
            onPick={(value) =>
              save({ type: "bot.update", botId: bot.id, patch: { screenAccess: control.pick(value) } })
            }
          />
        ))}
      </Group>
      <Problem>{problem}</Problem>
    </>
  );
}

export function CanUse({ bot, open }: { bot: Bot; open: (place: Place) => void }) {
  const { state, view, accounts, plugins, phone } = useAccess(bot);
  const [giving, setGiving] = useState(false);
  const { off, problem, save } = useSave();
  const mine = (rows: AccessRow[]) => rows.filter((row) => hasAccess(state, bot, row));
  const known = accountRows(view?.apps ?? []);
  const several = (view?.apps ?? []).flatMap((app) => {
    const names = accountsOn(
      bot.apps,
      app.key,
      app.accounts.map(({ name }) => name),
    );
    const picked = defaultAccount(bot, app.key, names);
    if (names.length < 2 || !picked) return [];
    const options = app.accounts
      .filter(({ name }) => names.includes(name))
      .map((account) => ({ value: account.name, label: account.label ?? account.identity ?? account.name }));
    return [{ app, picked, options }];
  });
  const logins = (view?.logins ?? []).filter(({ id }) => loginAccessFor(state, bot.id, id) === "allow");
  const things = [...mine(plugins), ...mine(phone)];
  const others = Object.values(state.bots).filter((s) => s.bot.id !== bot.id);
  const askable = others.length > 0 && (pluginOn(state, "handoff") || bot.handoffFrom !== undefined);
  const thing = (row: AccessRow) => (
    <OpenRow
      key={row.key}
      {...lookOf(row)}
      bad={row.restriction}
      part={row.key}
      onOpen={() => open({ name: "thing", key: row.key, title: row.title })}
    />
  );
  return (
    <>
      {mine(accounts).length || logins.length || view?.accountsError ? (
        <Group label="Accounts">
          {mine(accounts).map((row) => {
            const account = known.find((k) => row.key === `${k.app.key}/${k.account.name}`);
            if (account && account.account.health !== "working") return <BrokenAccount key={row.key} row={account} />;
            return row.change ? thing(row) : <Row key={row.key} {...lookOf(row)} />;
          })}
          {several.map(({ app, picked, options }) => (
            <PickRow
              key={app.key}
              title={`${app.name} it uses first`}
              sub="Unless you name another one"
              name={`${app.name} it uses first`}
              options={options}
              picked={picked}
              disabled={off}
              onPick={(name) =>
                save({
                  type: "bot.update",
                  botId: bot.id,
                  patch: { defaultAccounts: { ...bot.defaultAccounts, [app.key]: name } },
                })
              }
            />
          ))}
          {logins.map((login) => (
            <OpenRow
              key={login.id}
              brand={siteLetter(login.host)}
              title={login.host}
              sub="Signs in with your saved login"
              onOpen={() => navigate({ name: "passwords" })}
            />
          ))}
          {view?.accountsError ? <Row title="Accounts" bad={view.accountsError} /> : null}
        </Group>
      ) : null}
      <Problem>{problem}</Problem>
      <MacAccess bot={bot} />
      {things.length ? <Group label="Apps and tools">{things.map(thing)}</Group> : null}
      {askable ? (
        <Group label="Other bots">
          <OpenRow
            title="Who may message it"
            value={bot.handoffFrom == null ? "Any bot" : `${bot.handoffFrom.length} of ${others.length}`}
            part="askers"
            onOpen={() => open({ name: "askers" })}
          />
        </Group>
      ) : null}
      <Group label="Skills">
        {bot.skills.map((name) => (
          <OpenRow
            key={name}
            icon={Sparkles}
            title={skillTitle(name, bot.skillTitles)}
            part={`skill:${name}`}
            onOpen={() => open({ name: "skill", skill: name })}
          />
        ))}
        <OpenRow icon={Plus} title="Add a skill" part="skills" onOpen={() => open({ name: "skills" })} />
      </Group>
      <Group help="It asks you before it signs in with a saved login. Change that in Passwords.">
        <ActRow icon={Plus} title="Give it something else" onAct={() => setGiving(true)} />
      </Group>
      {giving ? <GiveSheet bot={bot} onClose={() => setGiving(false)} /> : null}
    </>
  );
}

function GiveSheet({ bot, onClose }: { bot: Bot; onClose: () => void }) {
  const { state, accounts, plugins, phone } = useAccess(bot);
  const { off, problem, save } = useSave();
  const [added, setAdded] = useState<string[]>([]);
  const groups = [
    { label: "Accounts you've connected", rows: accounts },
    { label: "On this Mac", rows: plugins },
    { label: "Your phone", rows: phone },
  ].map(({ label, rows }) => ({
    label,
    rows: rows.filter(
      (row) => added.includes(row.key) || (!hasAccess(state, bot, row) && !row.key.startsWith("planner:")),
    ),
  }));
  const give = async (row: AccessRow) => {
    const plugin = chittiPluginOfApp(row.key);
    const command = plugin
      ? ({ type: "plugin.give", plugin: plugin.id, botId: bot.id } as const)
      : accessCommand(bot.id, row);
    if (await save(command)) setAdded((keys) => [...keys, row.key]);
  };
  return (
    <Sheet title={`Give ${botName(bot)} something else`} onClose={onClose}>
      <Problem>{problem}</Problem>
      {groups.map(({ label, rows }) =>
        rows.length ? (
          <Group key={label} label={label}>
            {rows.map((row) => (
              <Row
                key={row.key}
                {...lookOf(row)}
                bad={row.change ? undefined : row.restriction}
                end={
                  hasAccess(state, bot, row) ? (
                    <DoneChip>Added</DoneChip>
                  ) : row.change ? (
                    <button
                      type="button"
                      className="ksmall"
                      disabled={off}
                      aria-label={`Add ${row.title}`}
                      onClick={() => give(row)}
                    >
                      Add
                    </button>
                  ) : null
                }
              />
            ))}
          </Group>
        ) : null,
      )}
      <Group>
        <OpenRow
          icon={Plus}
          title="Connect another account"
          onOpen={() => {
            onClose();
            navigate({ name: "accounts" });
          }}
        />
      </Group>
    </Sheet>
  );
}

export function ThingPage({ bot, thing, onGone }: { bot: Bot; thing: string; onGone: () => void }) {
  const { accounts, plugins, phone } = useAccess(bot);
  const { busy, problem, save } = useSave();
  const [asking, setAsking] = useState(false);
  const row = [...accounts, ...plugins, ...phone].find(({ key }) => key === thing);
  if (row?.change?.kind !== "app") return null;
  const { impact } = row.change;
  const app = brandOf(row.key);
  return (
    <>
      <div className="thinghead">
        <Brand name={app} />
        <span>{lookOf(row).sub}</span>
      </div>
      {thing === "plugin.t3" ? <CodeRows bot={bot} /> : null}
      {row.rules.length ? <AppRules app={app} account={row.key.split("/")[1]} botId={bot.id} /> : null}
      <Group>
        <ActRow title={`Take it away from ${botName(bot)}`} onAct={() => setAsking(true)} />
      </Group>
      {asking ? (
        <Alert
          art={<Brand name={app} />}
          title={`Take ${row.title} away?`}
          act="Take away"
          busy={busy}
          problem={problem}
          onClose={() => setAsking(false)}
          onAct={async () => {
            if (await save(accessCommand(bot.id, row))) onGone();
          }}
        >
          {impact.trim()}
        </Alert>
      ) : null}
    </>
  );
}

export function Askers({ bot }: { bot: Bot }) {
  const { state } = useChitti();
  const { off, problem, save } = useSave();
  const senders = Object.values(state.bots).filter((s) => s.bot.id !== bot.id);
  const anyone = bot.handoffFrom == null;
  const chosen = bot.handoffFrom ?? senders.map((s) => s.bot.id);
  const set = (list: string[] | null) => save(inboxCommand(state, bot.id, list));
  return (
    <>
      <Group help="Work it already took on still gets an answer. This shares no accounts and no memory.">
        <SwitchRow
          title="Any bot"
          sub="New ones too"
          on={anyone}
          disabled={off}
          onChange={(on) =>
            set(on ? null : chosen.filter((id) => botCanUsePlugin(state, state.bots[id]!.bot, "handoff")))
          }
        />
      </Group>
      <Problem>{problem}</Problem>
      {anyone ? null : (
        <Group>
          {senders.map((s) => {
            const on = chosen.includes(s.bot.id);
            return (
              <SwitchRow
                key={s.bot.id}
                bot={s}
                title={botName(s.bot)}
                sub={botCanUsePlugin(state, s.bot, "handoff") ? undefined : "It can't ask other bots yet"}
                on={on}
                disabled={off}
                onChange={() => set(on ? chosen.filter((id) => id !== s.bot.id) : [...chosen, s.bot.id])}
              />
            );
          })}
        </Group>
      )}
    </>
  );
}
