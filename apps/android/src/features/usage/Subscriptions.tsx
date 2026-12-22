import type { SubscriptionAction, SubscriptionsView } from "@chitti/core/protocol";
import { folderName, type LoginView, loginLine, loginStatus, movedLogin } from "@chitti/core/subscriptions.logic";
import { usageWindowPace } from "@chitti/core/usage.logic";
import { ChevronDown } from "lucide-react-native";
import { type ReactNode, useState } from "react";
import { Linking, Pressable, Text, TextInput, View } from "react-native";
import { postPrivate, useNow } from "../../lib/store";
import { TYPE, useTheme } from "../../lib/theme";
import { Brand } from "../../ui/Brand";
import { Button, Chip, Divider, Panel, Section, T } from "../../ui/kit";

const PROVIDER = { claude: "Claude", codex: "Codex" } as const;

type Act = (action: SubscriptionAction) => Promise<boolean>;

export const reset = (at: number | null, now: number) =>
  !at
    ? ""
    : at - now < 86_400_000
      ? new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
      : new Date(at).toLocaleDateString("en-US", { weekday: "short" });

function Track({ w, now }: { w: LoginView["windows"][number]; now: number }) {
  const { c } = useTheme();
  const pace = usageWindowPace(w.resetsAt, w.label, now);
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <T v="label" style={{ fontSize: 15 }}>
          {w.label[0]!.toUpperCase() + w.label.slice(1)}
        </T>
        <T v="meta" color={c.ink3}>
          {Math.round(w.usedPercent)}%{w.resetsAt ? ` · resets ${reset(w.resetsAt, now)}` : ""}
        </T>
      </View>
      <View style={{ height: 4, borderRadius: 2, backgroundColor: c.line2 }}>
        <View
          style={{ width: `${Math.min(100, w.usedPercent)}%`, height: 4, borderRadius: 2, backgroundColor: c.ink }}
        />
        {pace !== null ? (
          <View
            style={{
              position: "absolute",
              left: `${Math.round(pace * 100)}%`,
              top: -4,
              bottom: -4,
              width: 2,
              borderRadius: 1,
              backgroundColor: c.ink3,
            }}
          />
        ) : null}
      </View>
    </View>
  );
}

function Field({
  label,
  placeholder,
  initial = "",
  secret = false,
  action,
  busy,
  onDone,
}: {
  label: string;
  placeholder?: string;
  initial?: string;
  secret?: boolean;
  action: string;
  busy: boolean;
  onDone: (value: string) => void;
}) {
  const { c } = useTheme();
  const [value, setValue] = useState(initial);
  const done = () => {
    if (secret) setValue("");
    onDone(value.trim());
  };
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <TextInput
        style={[
          TYPE.body,
          {
            flex: 1,
            minHeight: 48,
            borderRadius: 14,
            backgroundColor: c.bubble,
            paddingHorizontal: 16,
            color: c.ink,
          },
        ]}
        value={value}
        onChangeText={setValue}
        accessibilityLabel={label}
        placeholder={placeholder}
        placeholderTextColor={c.ink3}
        secureTextEntry={secret}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        maxLength={secret ? 4096 : 40}
      />
      <Button title={action} primary={secret} disabled={busy || !value.trim()} onPress={done} />
    </View>
  );
}

const Acts = ({ children }: { children: ReactNode }) => (
  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{children}</View>
);

const Body = ({ children }: { children: ReactNode }) => (
  <View style={{ gap: 14, paddingHorizontal: 16, paddingTop: 2, paddingBottom: 18 }}>{children}</View>
);

function SignInSteps({ login, act, busy }: { login: LoginView; act: Act; busy: boolean }) {
  const { c } = useTheme();
  const { url, code } = login.signIn!;
  const provider = PROVIDER[login.harness];
  return (
    <Body>
      <T color={c.ink2} style={{ fontSize: 15 }}>
        {code
          ? `Open ${provider}'s page and enter this code. This finishes by itself.`
          : `Open ${provider}'s page and sign in. It gives you a code to paste here.`}
      </T>
      {code ? (
        <Text selectable style={[TYPE.title, { color: c.ink }]}>
          {code}
        </Text>
      ) : null}
      <Acts>
        <Button title={`Open ${provider}'s page`} onPress={() => void Linking.openURL(url)} />
      </Acts>
      {code ? null : (
        <Field
          label={`Code from ${provider}`}
          placeholder="Paste the code"
          secret
          action={busy ? "Checking…" : "Finish"}
          busy={busy}
          onDone={(pasted) => void act({ type: "code", id: login.id, code: pasted })}
        />
      )}
    </Body>
  );
}

function Manage({ login, ids, act, busy }: { login: LoginView; ids: string[]; act: Act; busy: boolean }) {
  const { c } = useTheme();
  const [removing, setRemoving] = useState(false);
  const at = ids.indexOf(login.id);
  if (removing)
    return (
      <Body>
        <T color={c.ink2} style={{ fontSize: 15 }}>
          Remove {login.name}? Bots stop using it. It stays signed in on the Mac, so you can add it back.
        </T>
        <Acts>
          <Button title="Cancel" disabled={busy} onPress={() => setRemoving(false)} />
          <Button
            title="Remove"
            primary
            disabled={busy}
            onPress={() => act({ type: "remove", id: login.id }).then((done) => done || setRemoving(false))}
          />
        </Acts>
      </Body>
    );
  return (
    <Body>
      <Field
        key={login.name}
        label={`Name for ${login.name}`}
        initial={login.name}
        action="Rename"
        busy={busy}
        onDone={(name) => void act({ type: "rename", id: login.id, name })}
      />
      <Acts>
        <Button
          title="Move up"
          disabled={busy || at === 0}
          onPress={() => void act({ type: "order", ids: movedLogin(ids, login.id, -1) })}
        />
        <Button
          title="Move down"
          disabled={busy || at === ids.length - 1}
          onPress={() => void act({ type: "order", ids: movedLogin(ids, login.id, 1) })}
        />
        <Button title="Sign in again" disabled={busy} onPress={() => void act({ type: "sign-in", id: login.id })} />
        {ids.length > 1 ? <Button title="Remove" quiet disabled={busy} onPress={() => setRemoving(true)} /> : null}
      </Acts>
    </Body>
  );
}

function Head({
  harness,
  title,
  line,
  children,
}: {
  harness: LoginView["harness"];
  title: string;
  line: string;
  children: ReactNode;
}) {
  const { c } = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        minHeight: 56,
        paddingHorizontal: 16,
        paddingVertical: 12,
      }}
    >
      <Brand name={harness} />
      <View style={{ flex: 1 }}>
        <T v="label">{title}</T>
        <T v="meta" color={c.ink3}>
          {line}
        </T>
      </View>
      {children}
    </View>
  );
}

export function Subscriptions({ view }: { view: SubscriptionsView | null }) {
  const { c } = useTheme();
  const now = useNow();
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!view) return null;
  const logins = view.subscriptions;
  const ids = logins.map(({ id }) => id);
  const act: Act = async (action) => {
    setBusy(true);
    const failed = await postPrivate("/api/subscriptions", action, "That didn't work. Try again.");
    setBusy(false);
    setError(failed);
    return failed === null;
  };
  return (
    <>
      <Section title="Used in this order" aside="the line is an even pace">
        <Panel>
          {logins.map((login, i) => {
            const expanded = open === login.id;
            const status = loginStatus(login, (at) => reset(at, now));
            const title = `${i + 1}. ${login.name}`;
            return (
              <View key={login.id}>
                {i ? <Divider /> : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={status ? `${title}, ${status}` : title}
                  accessibilityState={{ expanded }}
                  android_ripple={{ color: c.line2 }}
                  onPress={() => setOpen(expanded ? null : login.id)}
                >
                  <Head harness={login.harness} title={title} line={loginLine(login) || PROVIDER[login.harness]}>
                    {status ? <Chip need>{status}</Chip> : null}
                    <ChevronDown
                      size={18}
                      color={c.ink3}
                      strokeWidth={1.75}
                      style={{ transform: [{ rotate: expanded ? "180deg" : "0deg" }] }}
                    />
                  </Head>
                </Pressable>
                {login.signIn ? <SignInSteps login={login} act={act} busy={busy} /> : null}
                {login.windows.length ? (
                  <Body>
                    {login.windows.map((w) => (
                      <Track key={w.id} w={w} now={now} />
                    ))}
                  </Body>
                ) : null}
                {login.signedIn === false && !login.signIn && !expanded ? (
                  <Body>
                    <Acts>
                      <Button
                        title="Sign in"
                        primary
                        disabled={busy}
                        onPress={() => void act({ type: "sign-in", id: login.id })}
                      />
                    </Acts>
                  </Body>
                ) : null}
                {expanded ? <Manage login={login} ids={ids} act={act} busy={busy} /> : null}
              </View>
            );
          })}
        </Panel>
        {error ? (
          <T v="meta" color={c.need}>
            {error}
          </T>
        ) : null}
      </Section>
      <Section title="Add another">
        <Panel>
          {view.found.map(({ harness, folder }) => (
            <View key={folder}>
              <Head harness={harness} title={folderName(folder)} line="Already signed in on this Mac">
                <Button
                  small
                  title="Use it"
                  accessibilityLabel={`Use ${folderName(folder)}`}
                  disabled={busy}
                  onPress={() => void act({ type: "add", harness, folder })}
                />
              </Head>
              <Divider />
            </View>
          ))}
          {(["claude", "codex"] as const).map((harness, i) => (
            <View key={harness}>
              {i ? <Divider /> : null}
              <Head
                harness={harness}
                title={PROVIDER[harness]}
                line={harness === "claude" ? "Pro, Max or Team plan" : "A ChatGPT plan"}
              >
                <Button
                  small
                  title="Sign in"
                  accessibilityLabel={`Sign in to another ${PROVIDER[harness]}`}
                  disabled={busy}
                  onPress={() => void act({ type: "add", harness })}
                />
              </Head>
            </View>
          ))}
        </Panel>
        <T v="meta" color={c.ink3}>
          Each sign-in stays in its own folder on the Mac. Chitti never shows or logs its token.
        </T>
      </Section>
    </>
  );
}
