import { nameOf } from "@chitti/core/bots.logic";
import { movedTo, type PlanWindow, resetLabel, windowWords } from "@chitti/core/plans.logic";
import type { SubscriptionAction, SubscriptionsView } from "@chitti/core/protocol";
import { folderName, type LoginView, loginLine, loginStatus } from "@chitti/core/subscriptions.logic";
import type { Tokens } from "@chitti/core/tokens.gen";
import { GripVertical, Plus } from "lucide-react-native";
import { useMemo, useRef, useState } from "react";
import { Linking, Pressable, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { feel } from "../../lib/haptics";
import { postPrivate, useApi, useApiResult, useChitti, useNow } from "../../lib/store";
import { FONTS, useTheme } from "../../lib/theme";
import { Alert } from "../../ui/Alert";
import { Brand } from "../../ui/Brand";
import { T } from "../../ui/kit";
import { Page } from "../../ui/Page";
import { ActRow, Big, Field, Group, Lead, Line, Problem, Row, Small } from "../../ui/rows";
import { ModalSheet } from "../../ui/Sheet";

type UsageView = {
  codex: {
    windows: PlanWindow[];
    share: { mine: number; friend: number; unknown: number; parts: { who: string; pct: number }[] } | null;
  };
};
type Part = { name: string; color: keyof Tokens; percent: number };
type Act = (action: SubscriptionAction) => Promise<boolean>;

const PROVIDER = { claude: "Claude", codex: "ChatGPT" } as const;
const PLACE = ["First", "Next"];
const GAP = 14;

export const usePlans = () => useApiResult<SubscriptionsView>("/api/subscriptions");

export function UsagePage() {
  const { state } = useChitti();
  const now = useNow(60_000);
  const { data, failed, retry } = usePlans();
  const usage = useApi<UsageView>("/api/usage");
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const heights = useRef(new Map<string, number>());
  const plans = data?.subscriptions ?? [];
  const ids = plans.map(({ id }) => id);
  const act: Act = async (action) => {
    setBusy(true);
    setProblem(null);
    const wrong = await postPrivate("/api/subscriptions", action, "That didn't work. Try again.");
    setBusy(false);
    setProblem(wrong);
    return !wrong;
  };
  const move = (id: string, to: number) => {
    const next = movedTo(ids, id, to);
    if (next.join() !== ids.join()) void act({ type: "order", ids: next });
  };
  const drop = (id: string, by: number) => {
    const tall = (other: string) => (heights.current.get(other) ?? 0) + GAP;
    const top = (at: number) => ids.slice(0, at).reduce((sum, other) => sum + tall(other), 0);
    const from = ids.indexOf(id);
    const centre = top(from) + tall(id) / 2 + by;
    move(id, ids.filter((other, at) => other !== id && top(at) + tall(other) / 2 < centre).length);
  };
  const share = usage?.codex.share;
  const main = usage?.codex.windows[0];
  const partsOf = (plan: LoginView, window: PlanWindow): Part[] | null => {
    if (plan.id !== "codex" || window.id !== main?.id || !share) return null;
    const mine = share.parts.map(
      ({ who, pct }): Part => ({
        name: nameOf(state, who),
        color: state.bots[who]?.bot.color ?? "ink2",
        percent: pct,
      }),
    );
    const known = mine.reduce((sum, { percent }) => sum + percent, 0);
    const rest = Math.max(0, window.usedPercent - known);
    return rest >= 1 ? [...mine, { name: "Everyone else", color: "ink3", percent: rest }] : mine;
  };
  return (
    <Page title="Usage">
      <Lead>
        {`Bots use the first plan until it runs out, then the next.${plans.length > 1 ? " Drag to change the order." : ""}`}
      </Lead>
      {plans.length ? (
        <View style={{ gap: GAP }}>
          {plans.map((plan, index) => (
            <Plan
              key={plan.id}
              plan={plan}
              place={plans.length > 1 ? (PLACE[index] ?? "Then") : null}
              now={now}
              busy={busy}
              partsOf={partsOf}
              act={act}
              onHeight={(height) => heights.current.set(plan.id, height)}
              onNudge={(by) => move(plan.id, index + by)}
              onDrop={(by) => drop(plan.id, by)}
            />
          ))}
        </View>
      ) : null}
      {failed && !data ? (
        <Group>
          <ActRow title="Couldn't load your plans. Try again" onAct={retry} />
        </Group>
      ) : null}
      <Problem>{problem}</Problem>
      <Group help={share ? "What each bot used is an estimate. Your own coding threads count too." : undefined}>
        <ActRow icon={Plus} title="Add a plan" disabled={!data} onAct={() => setAdding(true)} />
      </Group>
      {adding && data ? (
        <AddPlan
          found={data.found}
          busy={busy}
          problem={problem}
          onClose={() => setAdding(false)}
          onAdd={async (action) => {
            if (await act(action)) setAdding(false);
          }}
        />
      ) : null}
    </Page>
  );
}

function Grip({
  name,
  by,
  onNudge,
  onDrop,
}: {
  name: string;
  by: { value: number };
  onNudge: (by: -1 | 1) => void;
  onDrop: (by: number) => void;
}) {
  const { c } = useTheme();
  const drop = useRef(onDrop);
  drop.current = onDrop;
  const pull = useMemo(() => {
    const picked = () => feel.toggle();
    const dropped = (moved: number) => {
      by.value = 0;
      if (Math.abs(moved) > 8) drop.current(moved);
    };
    return Gesture.Pan()
      .activateAfterLongPress(120)
      .onStart(() => {
        scheduleOnRN(picked);
      })
      .onUpdate((event) => {
        by.value = event.translationY;
      })
      .onFinalize((event) => {
        scheduleOnRN(dropped, event.translationY);
      });
  }, [by]);
  return (
    <GestureDetector gesture={pull}>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={`Move ${name}`}
        accessibilityActions={[
          { name: "decrement", label: "Move up" },
          { name: "increment", label: "Move down" },
        ]}
        onAccessibilityAction={({ nativeEvent }) => onNudge(nativeEvent.actionName === "decrement" ? -1 : 1)}
        style={{ width: 44, minHeight: 54, alignSelf: "stretch", alignItems: "center", justifyContent: "center" }}
      >
        <GripVertical size={20} color={c.ink3} strokeWidth={1.75} />
      </View>
    </GestureDetector>
  );
}

function Plan({
  plan,
  place,
  now,
  busy,
  partsOf,
  act,
  onHeight,
  onNudge,
  onDrop,
}: {
  plan: LoginView;
  place: string | null;
  now: number;
  busy: boolean;
  partsOf: (plan: LoginView, window: PlanWindow) => Part[] | null;
  act: Act;
  onHeight: (height: number) => void;
  onNudge: (by: -1 | 1) => void;
  onDrop: (by: number) => void;
}) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const by = useSharedValue(0);
  const held = useAnimatedStyle(() => ({
    transform: [{ translateY: by.value }],
    zIndex: by.value ? 3 : 0,
    boxShadow: by.value ? "0 8px 24px rgba(0,0,0,0.18)" : "0 0 0 rgba(0,0,0,0)",
  }));
  const status = loginStatus(plan, (at) => resetLabel(at, now));
  const line = loginLine(plan) || (plan.name === PROVIDER[plan.harness] ? null : PROVIDER[plan.harness]);
  return (
    <Animated.View
      onLayout={(event) => onHeight(event.nativeEvent.layout.height)}
      style={[{ borderRadius: 20, backgroundColor: c.card, borderWidth: 1, borderColor: c.line }, held]}
    >
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Pressable
          onPress={() => setOpen(!open)}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          style={{
            flex: 1,
            flexDirection: "row",
            alignItems: "center",
            gap: 14,
            minHeight: 54,
            paddingVertical: 11,
            paddingLeft: 16,
            paddingRight: place ? 4 : 16,
          }}
        >
          <Brand name={plan.harness} />
          <View style={{ flex: 1 }}>
            <T v="label">{plan.name}</T>
            {status || line ? (
              <T v="meta" color={status ? c.bad : c.ink3}>
                {status ?? line}
              </T>
            ) : null}
          </View>
          {place ? (
            <T color={c.ink3} style={{ fontSize: 15, lineHeight: 21 }}>
              {place}
            </T>
          ) : null}
        </Pressable>
        {place ? <Grip name={plan.name} by={by} onNudge={onNudge} onDrop={onDrop} /> : null}
      </View>
      {plan.signIn ? <SignInSteps plan={plan} act={act} busy={busy} /> : null}
      {plan.windows.map((window) => (
        <Meter key={window.id} window={window} parts={partsOf(plan, window)} now={now} />
      ))}
      {open || (plan.signedIn === false && !plan.signIn) ? (
        <ActRow title="Sign in again" disabled={busy} onAct={() => act({ type: "sign-in", id: plan.id })} />
      ) : null}
      {open && place ? <ActRow title="Remove this plan" disabled={busy} onAct={() => setRemoving(true)} /> : null}
      {removing ? (
        <Alert
          art={<Brand name={plan.harness} size={44} />}
          title={`Remove ${plan.name}?`}
          act="Remove"
          busy={busy}
          onClose={() => setRemoving(false)}
          onAct={async () => {
            if (await act({ type: "remove", id: plan.id })) setRemoving(false);
          }}
        >
          Bots stop using it. It stays signed in on the Mac, so you can add it back.
        </Alert>
      ) : null}
    </Animated.View>
  );
}

function Meter({ window, parts, now }: { window: PlanWindow; parts: Part[] | null; now: number }) {
  const { c } = useTheme();
  const used = Math.round(window.usedPercent);
  const reset = resetLabel(window.resetsAt, now);
  const bars: Part[] = parts ?? [{ name: "used", color: "ink2", percent: Math.min(100, used) }];
  return (
    <View style={{ paddingHorizontal: 16, paddingTop: 13, paddingBottom: 15 }}>
      <Line />
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" }}>
        <T style={{ fontFamily: FONTS.medium, fontSize: 15, lineHeight: 21, fontVariant: ["tabular-nums"] }}>
          {`${used}% ${windowWords(window.label)}`}
        </T>
        {reset ? <T v="meta" color={c.ink3}>{`Resets ${reset}`}</T> : null}
      </View>
      <View
        importantForAccessibility="no-hide-descendants"
        style={{
          flexDirection: "row",
          gap: 2,
          height: 10,
          marginTop: 9,
          borderRadius: 5,
          backgroundColor: c.bubble,
          overflow: "hidden",
        }}
      >
        {bars.map(({ name, color, percent }) => (
          <View key={name} style={{ width: `${percent}%`, backgroundColor: c[color] }} />
        ))}
      </View>
      {parts ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 14, rowGap: 6, marginTop: 11 }}>
          {parts.map(({ name, color, percent }) => (
            <View key={name} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <View style={{ width: 9, height: 9, borderRadius: 3, backgroundColor: c[color] }} />
              <T v="meta" color={c.ink2}>{`${name} ${Math.round(percent)}%`}</T>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function SignInSteps({ plan, act, busy }: { plan: LoginView; act: Act; busy: boolean }) {
  const { c } = useTheme();
  const { url, code } = plan.signIn!;
  const provider = PROVIDER[plan.harness];
  const [pasted, setPasted] = useState("");
  const finish = () => {
    const secret = pasted.trim();
    setPasted("");
    if (secret) void act({ type: "code", id: plan.id, code: secret });
  };
  return (
    <View style={{ gap: 12, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 16 }}>
      <Line />
      <T>
        {code
          ? `Open ${provider}'s page and enter this code. This finishes by itself.`
          : `Open ${provider}'s page and sign in. It gives you a code to paste here.`}
      </T>
      {code ? (
        <Text
          selectable
          style={{
            color: c.ink,
            fontFamily: FONTS.semibold,
            fontSize: 26,
            lineHeight: 34,
            letterSpacing: 1.6,
            textAlign: "center",
          }}
        >
          {code}
        </Text>
      ) : null}
      <Big low look="quiet" title={`Open ${provider}'s page`} onPress={() => Linking.openURL(url)} />
      {code ? null : (
        <>
          <View style={{ borderRadius: 16, backgroundColor: c.field, overflow: "hidden" }}>
            <Field
              label={`Code from ${provider}`}
              value={pasted}
              onChangeText={setPasted}
              onSubmitEditing={finish}
              secureTextEntry
              maxLength={4096}
            />
          </View>
          <Big low title={busy ? "Checking…" : "Finish"} disabled={busy || !pasted.trim()} onPress={finish} />
        </>
      )}
    </View>
  );
}

function AddPlan({
  found,
  busy,
  problem,
  onAdd,
  onClose,
}: {
  found: SubscriptionsView["found"];
  busy: boolean;
  problem: string | null;
  onAdd: (action: SubscriptionAction) => void;
  onClose: () => void;
}) {
  const row = (harness: LoginView["harness"], title: string, sub: string, label: string, folder?: string) => (
    <Row
      key={folder ?? harness}
      brand={harness}
      title={title}
      sub={sub}
      end={
        <Small
          title={label}
          label={`${label}: ${title}`}
          disabled={busy}
          onPress={() => onAdd({ type: "add", harness, ...(folder ? { folder } : {}) })}
        />
      }
    />
  );
  return (
    <ModalSheet title="Add a plan" onClose={onClose}>
      <Group help="Each sign-in stays in its own folder on the Mac. Chitti never shows its token.">
        {found.map(({ harness, folder }) =>
          row(harness, folderName(folder), "Already signed in on this Mac", "Use it", folder),
        )}
        {row("claude", "Claude", "Pro, Max or Team", "Sign in")}
        {row("codex", "ChatGPT", "Plus or Pro", "Sign in")}
      </Group>
      <Problem>{problem}</Problem>
    </ModalSheet>
  );
}
