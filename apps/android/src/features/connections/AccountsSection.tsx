import { canUse } from "@chitti/core/access.logic";
import { type AccountRow, accountRows, accountTitle, agoLine, HEALTH_LABEL } from "@chitti/core/connections.logic";
import { ACCOUNT_KIND_LABELS, ACCOUNT_KINDS, appRuleCommand, SAYS_CHOICES, saysFor } from "@chitti/core/rules.logic";
import { router } from "expo-router";
import { Plus, RotateCw } from "lucide-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { getClient, useChitti } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { Brand } from "../../ui/Brand";
import { Button, Divider, Panel, Section, T } from "../../ui/kit";
import { RulePicker } from "../../ui/RulePicker";
import { StoppedWatches } from "../../ui/StoppedWatches";
import { type Bot, BotChips, HealthDot } from "./AccountBits";
import {
  checkAccount,
  connectKriyan,
  openSignIn,
  reconnectAccount,
  removeAccount,
  useConnectionsView,
} from "./connectionsApi";

function AccountDetail({ row, bots }: { row: AccountRow; bots: Bot[] }) {
  const { c } = useTheme();
  const { state } = useChitti();
  const { app, account } = row;
  const [checking, setChecking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const check = async () => {
    setChecking(true);
    setNote(null);
    const result = await checkAccount(app.key, account.name);
    setChecking(false);
    if ("error" in result) setNote(result.error);
  };
  const remove = async () => {
    const failed = await removeAccount(app.key, account.name);
    setConfirming(false);
    if (failed) setNote(failed);
  };
  return (
    <View style={{ paddingHorizontal: 16, paddingBottom: 14, backgroundColor: c.hover, gap: 4 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48 }}>
        <T v="meta" color={c.ink2} style={{ flex: 1 }} lines={2}>
          {account.identity ? `Signed in as ${account.identity}` : "Signed in"} ·{" "}
          {agoLine(account.checkedAt, Date.now())}
        </T>
        <Button
          title={checking ? "Checking…" : "Check now"}
          icon={<RotateCw size={14} color={c.ink2} />}
          disabled={checking}
          onPress={check}
          style={{ paddingHorizontal: 12 }}
        />
      </View>
      {note ? <T color={c.need}>{note}</T> : null}
      <T v="cap" color={c.ink3} style={{ paddingTop: 8 }}>
        Bots that can use it
      </T>
      <BotChips bots={bots} app={app} name={account.name} />
      <T v="cap" color={c.ink3} style={{ paddingTop: 8 }}>
        Rules for {app.accounts.length > 1 ? `every ${app.name} account` : app.name}
      </T>
      {ACCOUNT_KINDS.map((g) => (
        <View key={g}>
          <RulePicker
            label={ACCOUNT_KIND_LABELS[g]}
            where={app.name}
            current={saysFor(state, app.key, g)}
            choices={
              g === "send"
                ? SAYS_CHOICES.filter(({ value }) => value === "asks" || value === saysFor(state, app.key, g))
                : SAYS_CHOICES
            }
            pick={(says) => {
              const command = appRuleCommand(state.rules, app.key, g, says);
              if (command) getClient().send(command);
            }}
          />
          {g === "read" ? <StoppedWatches app={app.key} rule={saysFor(state, app.key, g)} /> : null}
        </View>
      ))}
      <Divider />
      {confirming ? (
        <View style={{ gap: 8, paddingTop: 10 }}>
          <T v="meta" color={c.ink2}>
            Remove {accountTitle(row)}? Bots lose it right away. You can add it again later.
          </T>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button primary title="Remove" onPress={remove} style={{ backgroundColor: c.need }} />
            <Button title="Cancel" onPress={() => setConfirming(false)} />
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: "row", gap: 8, paddingTop: 10, justifyContent: "space-between" }}>
          <View />
          <Button title="Remove account" onPress={() => setConfirming(true)} />
        </View>
      )}
    </View>
  );
}

function AccountItem({
  row,
  bots,
  expanded,
  onToggle,
}: {
  row: AccountRow;
  bots: Bot[];
  expanded: boolean;
  onToggle: (open: boolean) => void;
}) {
  const { c } = useTheme();
  const { app, account } = row;
  const [note, setNote] = useState<{ text: string; health: string } | null>(null);
  const shown = note?.health === account.health ? note.text : null;
  const users = bots.filter((b) => canUse(b.apps, app.key, account.name));
  const reconnect = async () => {
    const result = await openSignIn(reconnectAccount(app.key, account.name));
    setNote({
      text: result.url
        ? `Finish signing in to ${app.name} in the browser.`
        : result.connected
          ? `${app.name} is back.`
          : (result.error ?? "That didn't work. Try again."),
      health: account.health,
    });
  };
  return (
    <View>
      <Pressable
        onPress={() => onToggle(!expanded)}
        android_ripple={{ color: c.select }}
        accessibilityState={{ expanded }}
        accessibilityLabel={`${accountTitle(row)}, ${HEALTH_LABEL[account.health]}`}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          minHeight: 64,
          paddingHorizontal: 16,
          paddingVertical: 10,
          backgroundColor: expanded ? c.hover : "transparent",
        }}
      >
        <Brand name={app.key} />
        <View style={{ flex: 1, gap: 2 }}>
          <T v="label" style={{ fontSize: 15 }} lines={2}>
            {accountTitle(row)}
          </T>
          <T v="meta" color={account.health === "working" || shown ? c.ink3 : c.need} lines={3}>
            {shown ??
              account.problem ??
              (account.health === "working" ? (account.identity ?? "Connected") : HEALTH_LABEL[account.health])}
          </T>
        </View>
        {account.health === "working" ? (
          <>
            <View style={{ flexDirection: "row" }}>
              {users.slice(0, 3).map((b, j) => (
                <View key={b.id} style={{ marginLeft: j ? -6 : 0 }}>
                  <Avatar bot={b} face="resting" size={22} />
                </View>
              ))}
            </View>
            <HealthDot health="working" />
          </>
        ) : (
          <Button title="Reconnect" onPress={reconnect} style={{ paddingHorizontal: 14 }} />
        )}
      </Pressable>
      {expanded ? <AccountDetail row={row} bots={bots} /> : null}
    </View>
  );
}

export function AccountsSection() {
  const { c } = useTheme();
  const { state } = useChitti();
  const v = useConnectionsView();
  const [open, setOpen] = useState<string | null>(null);
  const [kriyanNote, setKriyanNote] = useState<string | null>(null);
  const bots = Object.values(state.bots).map((s) => s.bot);
  const rows = accountRows(v?.apps ?? []);
  return (
    <Section title="Accounts" aside={v?.accountsError ?? undefined}>
      <Panel>
        {rows.map((row, i) => {
          const key = `${row.app.key}/${row.account.name}`;
          return (
            <View key={key}>
              {i ? <Divider /> : null}
              <AccountItem
                row={row}
                bots={bots}
                expanded={open === key}
                onToggle={(next) => setOpen(next ? key : null)}
              />
            </View>
          );
        })}
        {v?.kriyan ? (
          <View>
            {rows.length ? <Divider /> : null}
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 64, paddingHorizontal: 16 }}>
              <Brand name="kriyan" />
              <View style={{ flex: 1 }}>
                <T v="label" style={{ fontSize: 15 }}>
                  Kriyan
                </T>
                <T v="meta" color={c.ink3} lines={2}>
                  {kriyanNote ??
                    (v.kriyan.connected
                      ? "Assignments, classes and exams for the school bot"
                      : "Not connected. The school bot's planner uses it.")}
                </T>
              </View>
              {v.kriyan.connected ? (
                <HealthDot health="working" />
              ) : (
                <Button
                  title="Connect"
                  onPress={async () => {
                    const result = await openSignIn(connectKriyan());
                    setKriyanNote(result.url ? "Finish signing in to Kriyan in the browser." : (result.error ?? null));
                  }}
                  style={{ paddingHorizontal: 14 }}
                />
              )}
            </View>
          </View>
        ) : null}
        <Divider />
        <Pressable
          onPress={() => router.push("/add-connection")}
          android_ripple={{ color: c.select }}
          accessibilityRole="button"
          style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 64, paddingHorizontal: 16 }}
        >
          <View
            style={{
              width: 36,
              height: 36,
              borderRadius: 10,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: c.bubble,
            }}
          >
            <Plus size={18} color={c.ink2} />
          </View>
          <View style={{ flex: 1 }}>
            <T v="label" style={{ fontSize: 15 }}>
              Add a connection
            </T>
            <T v="meta" color={c.ink3} lines={1}>
              Gmail, GitHub, Cloudflare and more
            </T>
          </View>
        </Pressable>
      </Panel>
    </Section>
  );
}
