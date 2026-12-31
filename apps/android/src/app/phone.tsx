import { PHONE_PLUGINS, phoneApp } from "@chitti/core/phone.logic";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { AppState } from "react-native";
import { ChittiNotifications, type NativePhonePlugin } from "../../modules/chitti-notifications";
import { registerThisPhone } from "../features/notifications/notifications";
import { openSettings } from "../features/settings/pages";
import { getClient, getServer } from "../lib/store";
import { Page } from "../ui/Page";
import { ActRow, Group, Lead, Note, OpenRow, SwitchRow } from "../ui/rows";

const NEEDS: Record<NonNullable<NativePhonePlugin["needs"]>, string> = {
  permission: "Allow it in Android's prompt, or in App info if the prompt doesn't show",
  background: 'Pick "Allow all the time" so bots can ask while Chitti is closed',
  special: "Turn on Chitti in the Android settings page that opens",
};

const RESTRICTED = `If Android says a setting is restricted, open Chitti's app info, tap ⋮, then "Allow restricted settings", and try again.`;

const readPlugins = () => ChittiNotifications?.phonePlugins() ?? [];

async function enable(id: string) {
  const result = (await ChittiNotifications?.phoneEnable(id).catch(() => null)) as {
    granted?: boolean;
    canAskAgain?: boolean;
  } | null;
  if (result?.granted === false && result.canAskAgain === false) ChittiNotifications?.phoneOpenSettings(id);
}

export default function Phone() {
  const [plugins, setPlugins] = useState(readPlugins);
  const refresh = useCallback(() => {
    setPlugins(readPlugins());
    registerThisPhone(getClient(), getServer());
  }, []);
  useFocusEffect(refresh);
  useEffect(() => {
    const back = AppState.addEventListener("change", (state) => state === "active" && refresh());
    return () => back.remove();
  }, [refresh]);
  const change = async (id: string, on: boolean) => {
    if (on) await enable(id);
    else ChittiNotifications?.phoneDisable(id);
    refresh();
  };
  const unfinished = PHONE_PLUGINS.flatMap((plugin) => {
    const needs = plugins.find(({ id, state }) => id === plugin.id && state === "needs-access")?.needs;
    return needs ? [{ ...plugin, needs }] : [];
  });
  const on = plugins.filter(({ state }) => state !== "off");
  if (!ChittiNotifications)
    return (
      <Page title="This phone">
        <Group>
          <Note>This build of Chitti can't reach the phone's features.</Note>
        </Group>
      </Page>
    );
  return (
    <Page title="This phone">
      <Lead>Codes in texts and notifications stay hidden from bots.</Lead>
      {unfinished.length ? (
        <Group label="Finish turning on" help={RESTRICTED}>
          {unfinished.map(({ id, name, needs }) => (
            <ActRow key={id} brand={phoneApp(id)} title={name} bad={NEEDS[needs]} onAct={() => change(id, true)} />
          ))}
        </Group>
      ) : null}
      <Group label="What bots can use">
        {PHONE_PLUGINS.map(({ id, name, about }) => (
          <SwitchRow
            key={id}
            title={name}
            sub={about}
            on={plugins.some((plugin) => plugin.id === id && plugin.state === "on")}
            onChange={(next) => change(id, next)}
          />
        ))}
      </Group>
      {on.length ? (
        <Group label="Who may use it, and how" help="Any other bot shows you a card first.">
          {PHONE_PLUGINS.filter(({ id }) => on.some((plugin) => plugin.id === id)).map(({ id, name }) => (
            <OpenRow key={id} title={name} onOpen={() => openSettings("accounts", phoneApp(id))} />
          ))}
        </Group>
      ) : null}
    </Page>
  );
}
