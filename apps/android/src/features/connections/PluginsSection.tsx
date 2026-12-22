import { botName } from "@chitti/core/bots.logic";
import {
  botMayUsePlugin,
  PLUGINS,
  pluginApp,
  pluginKinds,
  pluginOn,
  togglePluginApp,
} from "@chitti/core/plugins.logic";
import { appRuleCommand, SAYS_CHOICES, saysFor } from "@chitti/core/rules.logic";
import { Activity, ArrowLeftRight, Code2, ServerCog } from "lucide-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { feel } from "../../lib/haptics";
import { getClient, useChitti } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { GlassSwitch } from "../../ui/Glass";
import { Divider, Panel, Section, T } from "../../ui/kit";
import { RulePicker } from "../../ui/RulePicker";

const PLUGIN_ICONS = { handoff: ArrowLeftRight, t3: Code2, cto: ServerCog, health: Activity };

export function PluginsSection() {
  const { c } = useTheme();
  const { state } = useChitti();
  const bots = Object.values(state.bots).map((s) => s.bot);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Section title="Plugins">
      <Panel>
        {PLUGINS.map((plugin, i) => {
          const Icon = PLUGIN_ICONS[plugin.id];
          const on = pluginOn(state, plugin.id);
          const users = bots.filter((b) => botMayUsePlugin(b.apps, plugin.id));
          const expanded = open === plugin.id;
          return (
            <View key={plugin.id}>
              {i ? <Divider /> : null}
              <Pressable
                onPress={() => setOpen(expanded ? null : plugin.id)}
                android_ripple={{ color: c.select }}
                accessibilityState={{ expanded }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 12,
                  minHeight: 62,
                  paddingHorizontal: 16,
                  backgroundColor: expanded ? c.hover : "transparent",
                }}
              >
                <View
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 9,
                    backgroundColor: "#fff",
                    alignItems: "center",
                    justifyContent: "center",
                    borderWidth: 1,
                    borderColor: "rgba(0,0,0,0.08)",
                  }}
                >
                  <Icon size={18} color="#333" strokeWidth={1.75} />
                </View>
                <View style={{ flex: 1 }}>
                  <T v="label" style={{ fontSize: 15 }}>
                    {plugin.name}
                  </T>
                  <T v="meta" color={c.ink3} lines={2}>
                    {plugin.about}
                  </T>
                </View>
                <View style={{ flexDirection: "row" }}>
                  {users.slice(0, 3).map((b, j) => (
                    <View key={b.id} style={{ marginLeft: j ? -6 : 0 }}>
                      <Avatar bot={b} face="resting" size={22} />
                    </View>
                  ))}
                </View>
                <GlassSwitch
                  on={on}
                  label={`${plugin.name} on`}
                  onChange={(next) => getClient().send({ type: "plugin.set", plugin: plugin.id, on: next })}
                />
              </Pressable>
              {expanded ? (
                <View style={{ paddingHorizontal: 16, paddingBottom: 14, backgroundColor: c.hover, gap: 4 }}>
                  <T v="cap" color={c.ink3} style={{ paddingTop: 8 }}>
                    Bots that can use it
                  </T>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingVertical: 6 }}>
                    {bots.map((b) => {
                      const allowed = botMayUsePlugin(b.apps, plugin.id);
                      return (
                        <Pressable
                          key={b.id}
                          onPress={() => {
                            feel.toggle();
                            getClient().send({
                              type: "bot.update",
                              botId: b.id,
                              patch: { apps: togglePluginApp(b.apps, plugin.id) },
                            });
                          }}
                          accessibilityRole="switch"
                          accessibilityState={{ checked: allowed }}
                          accessibilityLabel={`${botName(b)} may use ${plugin.name}`}
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 6,
                            height: 36,
                            paddingHorizontal: 12,
                            borderRadius: 18,
                            backgroundColor: allowed ? c.ink : c.bubble,
                          }}
                        >
                          <Avatar bot={b} face="resting" size={18} />
                          <T v="cap" color={allowed ? c.bg : c.ink2}>
                            {botName(b)}
                          </T>
                        </Pressable>
                      );
                    })}
                  </View>
                  <T v="cap" color={c.ink3} style={{ paddingTop: 8 }}>
                    Rules for every bot
                  </T>
                  {pluginKinds(plugin).map((g) => (
                    <RulePicker
                      key={g}
                      label={plugin.kinds[g]!}
                      where={plugin.name}
                      current={saysFor(state, pluginApp(plugin.id), g)}
                      choices={SAYS_CHOICES}
                      pick={(says) => {
                        const command = appRuleCommand(state.rules, pluginApp(plugin.id), g, says);
                        if (command) getClient().send(command);
                      }}
                    />
                  ))}
                </View>
              ) : null}
            </View>
          );
        })}
      </Panel>
    </Section>
  );
}
