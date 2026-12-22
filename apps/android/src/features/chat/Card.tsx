import {
  approvalOrigin,
  approvalScreen,
  checksSummary,
  meetLink,
  paymentView,
  shortLink,
  siteLabel,
} from "@chitti/core/approval.logic";
import { groupTitle } from "@chitti/core/approvalGroupView.logic";
import { acceptLabel, askTitle, declineLabel } from "@chitti/core/ask.logic";
import { nameOf } from "@chitti/core/bots.logic";
import { needsFingerprint } from "@chitti/core/chat.logic";
import type { OpenAsk } from "@chitti/core/chatRows.logic";
import { formatBytes } from "@chitti/core/files.logic";
import {
  type ApprovalCard,
  type BlockedCard,
  type CardAnswer,
  type CardState,
  type ChatItemOf,
  type LoginChoices,
  WebhookSecret,
} from "@chitti/core/protocol";
import { alwaysOffer, settled, settledTitle } from "@chitti/core/settled.logic";
import { threadAskLabel } from "@chitti/core/t3Card.logic";
import { holderLine, screenHolder } from "@chitti/core/today.logic";
import * as LocalAuthentication from "expo-local-authentication";
import { Check, ChevronDown, Clock, CreditCard, Smartphone, X } from "lucide-react-native";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Clipboard, Linking, Pressable, type StyleProp, View, type ViewStyle } from "react-native";
import { feel } from "../../lib/haptics";
import { afterPaint, useVisibleTiming } from "../../lib/paint";
import { fetchChitti, getClient, useApiResult, useChitti } from "../../lib/store";
import { FONTS, useTheme } from "../../lib/theme";
import { ChittiImage } from "../../ui/ChittiImage";
import { T } from "../../ui/kit";
import { Markdown } from "../../ui/Markdown";
import { LivePicture } from "../screen/LivePicture";
import { screens } from "../screen/screenStore";
import { useOpenScreen } from "../screen/useOpenScreen";
import { AnsweredForm, DynamicForm } from "./DynamicCard";

type CardItem = ChatItemOf<"card">;

export async function confirmWithFingerprint(reason: string) {
  const has = await LocalAuthentication.hasHardwareAsync().catch(() => false);
  const enrolled = has ? await LocalAuthentication.isEnrolledAsync().catch(() => false) : false;
  if (!enrolled) return true;
  const result = await LocalAuthentication.authenticateAsync({
    promptMessage: reason,
    cancelLabel: "Cancel",
    disableDeviceFallback: false,
  });
  return result.success;
}

export function useAnswer({ id, botId }: Pick<CardState, "id" | "botId">) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);
  const answer = async (value: CardAnswer, then?: string) => {
    if (pending.current) return;
    pending.current = true;
    feel.commit();
    setBusy(true);
    setError(null);
    let receipt = await getClient().send({ type: "card.answer", botId, itemId: id, answer: value });
    if (receipt.ok && then) receipt = await getClient().send({ type: "chat.send", botId, text: then });
    pending.current = false;
    setBusy(false);
    if (!receipt.ok) setError(receipt.error);
    else feel.success();
  };
  return { busy, error, answer };
}

function useExpired(at = Number.POSITIVE_INFINITY) {
  const [, redraw] = useState(0);
  const expired = at <= Date.now();
  useEffect(() => {
    if (expired || !Number.isFinite(at)) return;
    const timer = setTimeout(() => redraw((n) => n + 1), Math.min(at - Date.now(), 2_147_483_647));
    return () => clearTimeout(timer);
  });
  return expired;
}

export function Quiet({ children, small = false, lines }: { children: ReactNode; small?: boolean; lines?: number }) {
  const { c } = useTheme();
  return (
    <T
      v={small ? "meta" : "body"}
      color={small ? c.ink3 : c.ink2}
      lines={lines}
      style={small ? undefined : { fontSize: 15, lineHeight: 21 }}
    >
      {children}
    </T>
  );
}

export function Problem({ error }: { error: string | null }) {
  const { c } = useTheme();
  return error ? (
    <View accessibilityLiveRegion="assertive">
      <T color={c.need} style={{ fontFamily: FONTS.medium, fontSize: 15, lineHeight: 21 }}>
        {error}
      </T>
    </View>
  ) : null;
}

const refused = (error: string | null) => error && `Your answer didn't go through. ${error}`;

export function CardButton({
  title,
  yes = false,
  danger = false,
  busy = false,
  off = false,
  style,
  onPress,
}: {
  title: string;
  yes?: boolean;
  danger?: boolean;
  busy?: boolean;
  off?: boolean;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
}) {
  const { c } = useTheme();
  const color = danger ? "#fff" : yes ? c.onMe : c.ink;
  return (
    <Pressable
      disabled={busy || off}
      onPress={() => {
        feel.toggle();
        onPress?.();
      }}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: off, busy }}
      style={({ pressed }) => [
        {
          minHeight: 46,
          paddingHorizontal: 12,
          paddingVertical: 6,
          borderRadius: 23,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          backgroundColor: danger ? c.decline : yes ? c.me : c.bubble2,
          opacity: off ? 0.4 : 1,
          transform: [{ scale: pressed ? 0.97 : 1 }],
        },
        style,
      ]}
    >
      {busy ? <ActivityIndicator size={16} color={color} /> : null}
      <T color={color} style={{ fontFamily: FONTS.semibold, fontSize: 15, lineHeight: 19, textAlign: "center" }}>
        {title}
      </T>
    </Pressable>
  );
}

export function Buttons({
  no,
  yes,
  busy = false,
  off = false,
  danger = false,
  onNo,
  onYes,
}: {
  no?: string;
  yes: string;
  busy?: boolean;
  off?: boolean;
  danger?: boolean;
  onNo?: () => void;
  onYes: () => void;
}) {
  return (
    <View style={{ flexDirection: "row", gap: 8, marginTop: 6 }}>
      {no && !busy ? <CardButton title={no} onPress={onNo} style={{ flex: 1 }} /> : null}
      <CardButton yes title={yes} busy={busy} off={off} danger={danger} onPress={onYes} style={{ flex: 1.35 }} />
    </View>
  );
}

export function More({
  children,
  left = false,
  off = false,
  onPress,
}: {
  children: string;
  left?: boolean;
  off?: boolean;
  onPress: () => void;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      disabled={off}
      onPress={onPress}
      accessibilityRole="button"
      hitSlop={{ top: 6, bottom: 10 }}
      style={({ pressed }) => ({ paddingVertical: 4, opacity: pressed ? 0.6 : 1 })}
    >
      <T v="cap" color={c.ink2} style={{ fontSize: 14, lineHeight: 20, textAlign: left ? "left" : "center" }}>
        {children}
      </T>
    </Pressable>
  );
}

export function Frame({ label, wide = false, children }: { label: string; wide?: boolean; children: ReactNode }) {
  const { c } = useTheme();
  return (
    <View
      accessibilityLabel={label}
      style={{
        alignSelf: "flex-start",
        width: wide ? "100%" : "92%",
        maxWidth: 420,
        marginTop: 6,
        padding: 16,
        gap: 10,
        borderRadius: 24,
        backgroundColor: c.card,
      }}
    >
      {children}
    </View>
  );
}

export function Choice({
  mark,
  title,
  note,
  on = false,
  first = false,
  role = "radio",
  off = false,
  onPress,
}: {
  mark: string;
  title: string;
  note?: string | null;
  on?: boolean;
  first?: boolean;
  role?: "radio" | "checkbox" | "button";
  off?: boolean;
  onPress: () => void;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      disabled={off}
      onPress={() => {
        feel.toggle();
        onPress();
      }}
      android_ripple={{ color: c.select }}
      accessibilityRole={role}
      accessibilityLabel={note ? `${title}. ${note}` : title}
      accessibilityState={role === "button" ? { disabled: off } : { checked: on, disabled: off }}
      style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48, paddingHorizontal: 16 }}
    >
      <View
        style={{
          width: 26,
          height: 26,
          borderRadius: 9,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: on ? c.me : c.bubble2,
        }}
      >
        {on ? (
          <Check size={15} color={c.onMe} strokeWidth={2.2} />
        ) : (
          <T v="cap" color={c.ink3} style={{ fontFamily: FONTS.semibold }}>
            {mark}
          </T>
        )}
      </View>
      <View
        style={{
          flex: 1,
          alignSelf: "stretch",
          justifyContent: "center",
          paddingVertical: 10,
          borderTopWidth: first ? 0 : 1,
          borderTopColor: c.line,
        }}
      >
        <T style={{ fontSize: 15, lineHeight: 21 }}>{title}</T>
        {note ? <Quiet small>{note}</Quiet> : null}
      </View>
    </Pressable>
  );
}

export const Choices = ({ label, last, children }: { label: string; last?: boolean; children: ReactNode }) => (
  <View
    accessibilityLabel={label}
    style={{
      marginHorizontal: -16,
      ...(last
        ? { marginBottom: -16, borderBottomLeftRadius: 24, borderBottomRightRadius: 24, overflow: "hidden" }
        : {}),
    }}
  >
    {children}
  </View>
);

function Held({ card, screen }: { card: CardState; screen: "tab" | "desktop" }) {
  const { state } = useChitti();
  const openScreen = useOpenScreen(card.botId);
  return (
    <>
      <Quiet>You have the screen. {nameOf(state, card.botId)} waits until you hand it back.</Quiet>
      <Buttons
        no={screen === "tab" ? "Open screen" : undefined}
        yes={screen === "tab" ? "Hand back" : "Open screen"}
        onNo={() => openScreen("watch", screen, card.id)}
        onYes={() => (screen === "tab" ? void screens.give(false, card.botId) : openScreen("watch", screen, card.id))}
      />
    </>
  );
}

function ApprovalButtons({ asked, card }: { asked: CardState; card: ApprovalCard }) {
  const { state } = useChitti();
  const { busy, error, answer } = useAnswer(asked);
  const expired = useExpired(card.execution?.expiresAt);
  const screen = approvalScreen(card);
  if (screen && screenHolder(state, asked.botId, screen)?.kind === "you") return <Held card={asked} screen={screen} />;
  const { payment } = card;
  return (
    <>
      {expired ? (
        <Problem error={`This waited too long to use. Say no, then ask ${nameOf(state, asked.botId)} to try again.`} />
      ) : null}
      <Problem error={refused(error)} />
      <Buttons
        no={declineLabel(card)}
        yes={acceptLabel(card)}
        busy={busy}
        off={expired}
        danger={card.action === "delete"}
        onNo={() => answer({ type: "decline" })}
        onYes={async () => {
          if (payment?.pageTotal)
            await answer(
              { type: "decline" },
              `The page says ${payment.pageTotal}, not ${payment.amount}. Check the total, then ask me again with the right amount.`,
            );
          else if (!needsFingerprint(card) || (await confirmWithFingerprint(card.title)))
            await answer({ type: "approve" });
        }}
      />
    </>
  );
}

function TurnButtons({ asked, card }: { asked: CardState; card: BlockedCard }) {
  const { state } = useChitti();
  const { busy, error, answer } = useAnswer(asked);
  const openScreen = useOpenScreen(asked.botId);
  const holder = screenHolder(state, asked.botId, card.screen);
  if (holder?.kind === "you") return <Held card={asked} screen={card.screen} />;
  return (
    <>
      {holder?.kind === "other" ? <Quiet>{holderLine(state, holder)}</Quiet> : null}
      <Problem error={refused(error)} />
      <Buttons
        no="Skip"
        yes="Take over"
        busy={busy}
        onNo={() => answer({ type: "dismissed" })}
        onYes={() => openScreen("take", card.screen, asked.id)}
      />
      {busy ? null : (
        <More onPress={() => answer({ type: "handled", how: "approved-elsewhere", heldMs: 0 })}>I already did it</More>
      )}
    </>
  );
}

function AccessButtons({ asked, choice }: { asked: CardState; choice?: string }) {
  const { busy, error, answer } = useAnswer(asked);
  const { card } = asked;
  const expired = useExpired("execution" in card ? card.execution?.expiresAt : undefined);
  const login = card.type === "login-permission";
  const decide = (decision: "once" | "no") =>
    answer(
      login
        ? { type: "login-permission", decision, ...(choice && decision === "once" ? { choice } : {}) }
        : { type: "access", decision },
    );
  return (
    <>
      <Problem error={expired ? "This waited too long to use." : refused(error)} />
      <Buttons
        no="Not now"
        yes={login ? "Use it" : "Allow"}
        busy={busy}
        off={expired || choice === ""}
        onNo={() => decide("no")}
        onYes={() => decide("once")}
      />
    </>
  );
}

function CardButtons({ asked }: { asked: CardState }) {
  const { card } = asked;
  switch (card.type) {
    case "approval":
      return <ApprovalButtons asked={asked} card={card} />;
    case "blocked":
      return <TurnButtons asked={asked} card={card} />;
    case "phone-access":
      return <AccessButtons asked={asked} />;
    case "login-permission":
      return card.choices ? <LoginPicker asked={asked} saved={Boolean(card.saved)} /> : <AccessButtons asked={asked} />;
    default:
      return null;
  }
}

function Question({ asked, card }: { asked: CardState; card: Extract<CardState["card"], { type: "question" }> }) {
  const { busy, error, answer } = useAnswer(asked);
  const [picked, setPicked] = useState<string | null>(null);
  return (
    <>
      <T v="sub">{card.prompt}</T>
      <Problem error={refused(error)} />
      <Choices last label={card.prompt}>
        {card.options.map((option, i) => (
          <Choice
            key={option.key}
            role="button"
            mark={option.key}
            title={option.label}
            first={!i}
            on={picked === option.key && !error}
            off={busy}
            onPress={() => {
              setPicked(option.key);
              void answer({ type: "option", key: option.key });
            }}
          />
        ))}
      </Choices>
    </>
  );
}

function LoginPicker({ asked, saved }: { asked: CardState; saved: boolean }) {
  const { data, failed, retry } = useApiResult<LoginChoices>(
    `/api/sign-in/choices?card=${encodeURIComponent(asked.id)}`,
  );
  const [choice, setChoice] = useState("");
  const things = saved ? "cards" : "logins";
  return (
    <>
      {failed ? (
        <More onPress={retry}>{`Couldn't load your ${things}. Try again`}</More>
      ) : data?.length ? (
        <Choices label={`Your ${things}`}>
          {data.map(({ ref, title, account }, i) => (
            <Choice
              key={ref}
              mark=""
              title={title}
              note={account && account !== title ? (saved ? `Ends in ${account}` : account) : null}
              first={!i}
              on={choice === ref}
              onPress={() => setChoice(ref)}
            />
          ))}
        </Choices>
      ) : (
        <Quiet>{data ? `You have no ${things} saved for this.` : `Loading your ${things}`}</Quiet>
      )}
      <AccessButtons asked={asked} choice={data?.some((login) => login.ref === choice) ? choice : ""} />
    </>
  );
}

function IconHead({ icon, title, lines }: { icon: ReactNode; title: string; lines: (string | null | undefined)[] }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", gap: 12 }}>
      <View
        style={{
          width: 42,
          height: 42,
          borderRadius: 12,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: c.bubble2,
        }}
      >
        {icon}
      </View>
      <View style={{ flex: 1, gap: 3 }}>
        <T v="sub">{title}</T>
        {lines.map((line) => (line ? <Quiet key={line}>{line}</Quiet> : null))}
      </View>
    </View>
  );
}

function CardBody({ asked }: { asked: CardState }) {
  const { c } = useTheme();
  const { state } = useChitti();
  const { card, botId, id } = asked;
  const openScreen = useOpenScreen(botId);
  const name = nameOf(state, botId);
  switch (card.type) {
    case "question":
      return <Question asked={asked} card={card} />;
    case "approval":
      return (
        <>
          <ApprovalHead card={card} />
          <ApprovalBody card={card} onShot={() => openScreen("watch", "tab", id)} />
          {card.action === "pay" ? <Problem error={paymentView(card).warning} /> : null}
        </>
      );
    case "blocked":
      return (
        <>
          <LivePicture
            botId={botId}
            screen={card.screen}
            name={name}
            onPress={() => openScreen("watch", card.screen, id)}
          />
          <T v="sub">{card.reason}</T>
          {screenHolder(state, botId, card.screen)?.kind === "you" ? null : (
            <Quiet>{card.goal ?? `${name} keeps going after that.`}</Quiet>
          )}
          {card.link ? <More onPress={() => Linking.openURL(card.link!.url)}>{card.link.label}</More> : null}
        </>
      );
    case "phone-access":
      return (
        <IconHead
          icon={<Smartphone size={20} color={c.ink2} strokeWidth={1.75} />}
          title={askTitle(card)}
          lines={[
            `${name} wants to ${card.action}. A yes lasts 10 minutes.`,
            card.reason,
            card.reviewBeforeSend ? "You see the text before it goes out." : null,
          ]}
        />
      );
    case "login-permission":
      return (
        <IconHead
          icon={
            card.saved ? (
              <CreditCard size={20} color={c.ink2} strokeWidth={1.75} />
            ) : (
              <T color={c.ink2} style={{ fontFamily: FONTS.bold, fontSize: 18 }}>
                {card.site.slice(0, 1).toUpperCase()}
              </T>
            )
          }
          title={askTitle(card)}
          lines={[
            card.reason,
            card.host !== card.site && !card.choices ? `It signs in on ${card.host}.` : null,
            card.owner ? `Saved by ${nameOf(state, card.owner)}.` : null,
            card.frames ? `The card form on this page is from ${card.frames.join(" and ")}.` : null,
            card.saved
              ? `It only fills in the card. ${name} never sees the number, and asks again before it pays.`
              : `${name} never sees the password.`,
          ]}
        />
      );
    default:
      return null;
  }
}

function WhoAsked({ asked }: { asked: CardState }) {
  const { state } = useChitti();
  const { card, fromThread, botId } = asked;
  const line = fromThread
    ? threadAskLabel(fromThread.title, nameOf(state, botId))
    : "origin" in card
      ? approvalOrigin(card.origin, state)
      : null;
  return line ? <Quiet small>{line}</Quiet> : null;
}

const shownAsks = new Set<string>();

function useShown(ids: string) {
  useEffect(() => {
    for (const id of ids.split(" ")) shownAsks.add(id);
  }, [ids]);
}

function useApprovalTimings({ card, botId, id }: CardState) {
  const approval = card.type === "approval";
  useEffect(() => {
    if (!approval) return;
    const openedWith = getClient();
    return () => {
      const item = openedWith.getSnapshot().state.bots[botId]?.items.find((entry) => entry.id === id);
      if (item?.kind === "card" && item.answer) afterPaint(() => openedWith.approvalClosed(id));
    };
  }, [approval, botId, id]);
  return useVisibleTiming(approval, () => getClient().approvalShown(id));
}

export function OpenCard({ card: asked, wide }: { card: CardState; wide?: boolean }) {
  const { card, id } = asked;
  useShown(id);
  const timing = useApprovalTimings(asked);
  return (
    <View collapsable={false} {...timing}>
      {card.type === "dynamic" ? (
        <DynamicForm asked={asked} card={card} wide={wide} />
      ) : (
        <Frame label={askTitle(card)} wide={wide}>
          <WhoAsked asked={asked} />
          <CardBody asked={asked} />
          <CardButtons asked={asked} />
        </Frame>
      )}
    </View>
  );
}

export function ListCard({ ask }: { ask: OpenAsk & { key: string } }) {
  const { c } = useTheme();
  const { state } = useChitti();
  const openScreen = useOpenScreen(ask.cards[0]?.botId ?? "");
  const { cards, key } = ask;
  const [on, setOn] = useState(() => {
    const ids = cards.map((card) => card.id);
    return ids.some((id) => shownAsks.has(id)) ? ids.filter((id) => shownAsks.has(id)) : ids;
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useShown(cards.map((card) => card.id).join(" "));
  const chosen = cards.filter((card) => on.includes(card.id));
  const soonest = Math.min(
    ...chosen.map(({ card }) => (card.type === "approval" && card.execution?.expiresAt) || Number.POSITIVE_INFINITY),
  );
  const expired = useExpired(soonest);
  const [first] = cards;
  if (!first) return null;
  const { botId } = first;
  const title = groupTitle(cards, nameOf(state, botId));
  const send = async (list: readonly CardState[], answer: "approve" | "decline") => {
    feel.commit();
    setBusy(true);
    setError(null);
    const itemIds = list.map((card) => card.id);
    const receipt = await getClient().send(
      itemIds.length > 1
        ? { type: "card.answerGroup", botId, key, itemIds, answer, via: "android" }
        : { type: "card.answer", botId, itemId: itemIds[0]!, answer: { type: answer } },
    );
    setBusy(false);
    if (!receipt.ok) setError(receipt.error);
    else feel.success();
  };
  const verbs = new Set(cards.map(({ card }) => (card.type === "approval" ? card.confirm : "")));
  const verb = verbs.size === 1 ? [...verbs][0] : "Approve";
  return (
    <Frame label={title}>
      <T v="sub">{title}</T>
      {cards.map((asked) => {
        const { id, card } = asked;
        if (card.type !== "approval") return null;
        const checked = on.includes(id);
        return (
          <View
            key={id}
            style={{
              marginHorizontal: -16,
              paddingHorizontal: 16,
              paddingTop: 10,
              gap: 6,
              borderTopWidth: 1,
              borderTopColor: c.line,
            }}
          >
            <Pressable
              onPress={() => {
                feel.toggle();
                setOn(checked ? on.filter((other) => other !== id) : [...on, id]);
              }}
              accessibilityRole="checkbox"
              accessibilityLabel={card.title}
              accessibilityState={{ checked }}
              hitSlop={10}
              style={{ flexDirection: "row", gap: 12 }}
            >
              <T style={{ flex: 1, fontFamily: FONTS.semibold, fontSize: 15, lineHeight: 21 }}>{card.title}</T>
              <View
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 12,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: checked ? c.me : "transparent",
                  borderWidth: checked ? 0 : 1.5,
                  borderColor: c.line2,
                }}
              >
                {checked ? <Check size={15} color={c.onMe} strokeWidth={2.2} /> : null}
              </View>
            </Pressable>
            <View style={{ gap: 6, opacity: checked ? 1 : 0.5 }}>
              <WhoAsked asked={asked} />
              <ApprovalBody card={card} onShot={() => openScreen("watch", "tab", id)} />
            </View>
          </View>
        );
      })}
      <Problem error={refused(error)} />
      <Buttons
        no={first.card.type === "approval" ? declineLabel(first.card) : "Not now"}
        yes={`${verb} ${chosen.length}`}
        busy={busy}
        off={!chosen.length || expired}
        danger={cards.some(({ card }) => card.type === "approval" && card.action === "delete")}
        onNo={() => send(cards, "decline")}
        onYes={() => send(chosen, "approve")}
      />
    </Frame>
  );
}

function RowValue({ value }: { value: string }) {
  const meet = meetLink(value);
  const link = meet ? { href: meet.href, text: `Google Meet, ${meet.code}` } : shortLink(value);
  return (
    <T
      style={{
        flex: 1,
        fontSize: 15,
        lineHeight: 21,
        textAlign: "right",
        textDecorationLine: link ? "underline" : "none",
      }}
    >
      {link ? (
        <T onPress={() => Linking.openURL(link.href)} style={{ fontSize: 15, lineHeight: 21 }}>
          {link.text}
        </T>
      ) : (
        value
      )}
    </T>
  );
}

export function Rows({ rows }: { rows: readonly (readonly [string, string])[] }) {
  const { c } = useTheme();
  return rows.length ? (
    <View style={{ gap: 4 }}>
      {rows.map(([label, value], i) => (
        <View key={`${label}-${i}`} style={{ flexDirection: "row", gap: 16 }}>
          <T color={c.ink3} style={{ maxWidth: "50%", fontSize: 15, lineHeight: 21 }}>
            {label}
          </T>
          <RowValue value={value} />
        </View>
      ))}
    </View>
  ) : null;
}

function ApprovalHead({ card }: { card: ApprovalCard }) {
  const pay = card.action === "pay" ? paymentView(card) : null;
  return (
    <View style={{ gap: 4 }}>
      {pay?.amount ? (
        <T
          style={{
            fontFamily: FONTS.semibold,
            fontSize: 38,
            lineHeight: 44,
            letterSpacing: -1.1,
            fontVariant: ["tabular-nums"],
          }}
        >
          {pay.amount}
        </T>
      ) : null}
      <T v="sub">{pay?.title ?? card.title}</T>
    </View>
  );
}

function FullText({ children }: { children: ReactNode }) {
  const { c } = useTheme();
  return <View style={{ paddingTop: 10, borderTopWidth: 1, borderTopColor: c.line }}>{children}</View>;
}

export function ApprovalBody({ card, onShot }: { card: ApprovalCard; onShot?: () => void }) {
  const { c } = useTheme();
  const { about } = card;
  const pay = card.action === "pay" ? paymentView(card) : null;
  const on: [string, string][] = pay ? pay.rows : card.site && !about ? [["On", siteLabel(card.site)]] : [];
  return (
    <>
      {card.goal ? <Quiet>{card.goal}</Quiet> : null}
      {card.shot ? (
        <Pressable
          disabled={!onShot}
          onPress={onShot}
          accessibilityRole="button"
          accessibilityLabel="The page when it asked"
          style={{ borderRadius: 14, overflow: "hidden", backgroundColor: c.sunken }}
        >
          <ChittiImage path={card.shot} resizeMode="cover" style={{ width: "100%", aspectRatio: 16 / 9 }} />
        </Pressable>
      ) : null}
      {about?.kind === "email" ? (
        <>
          <Quiet>
            {[
              `To ${about.email.to.join(", ")}`,
              about.email.cc.length ? `Cc ${about.email.cc.join(", ")}` : "",
              about.email.bcc?.length ? `Bcc ${about.email.bcc.join(", ")}` : "",
              about.email.from ? `From ${about.email.from}` : "",
              about.email.subject || "No subject",
            ]
              .filter(Boolean)
              .join("\n")}
          </Quiet>
          <FullText>
            <T style={{ fontSize: 15, lineHeight: 21 }}>{about.email.body}</T>
          </FullText>
        </>
      ) : null}
      {about?.kind === "pr" ? (
        <Quiet>
          <T
            color={c.ink}
            onPress={() => Linking.openURL(about.pr.url)}
            style={{ fontSize: 15, lineHeight: 21, textDecorationLine: "underline" }}
          >
            {`${about.pr.repo}, pull request ${about.pr.number}`}
          </T>
          {`\n${about.pr.title}\n${about.pr.head} into ${about.pr.base}. ${about.pr.files} ${about.pr.files === 1 ? "file" : "files"}, +${about.pr.additions} −${about.pr.deletions}. ${checksSummary(about.pr.checks).text}.`}
        </Quiet>
      ) : null}
      <Rows rows={[...on, ...card.rows]} />
      {card.file ? (
        <View style={{ paddingVertical: 10, paddingHorizontal: 14, borderRadius: 16, backgroundColor: c.bubble2 }}>
          <T style={{ fontFamily: FONTS.medium, fontSize: 15, lineHeight: 21 }}>{card.file.name}</T>
          <Quiet small>{formatBytes(card.file.size)}</Quiet>
        </View>
      ) : null}
      {card.preview ? (
        <FullText>
          {card.action === "send" ? (
            <T style={{ fontSize: 15, lineHeight: 21 }}>{card.preview}</T>
          ) : (
            <Markdown text={card.preview} color={c.ink} />
          )}
        </FullText>
      ) : null}
    </>
  );
}

const UNDER = { paddingLeft: 41, paddingRight: 14, paddingBottom: 12, gap: 10 };

function Always({ item }: { item: CardItem }) {
  const { state } = useChitti();
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const offer = alwaysOffer(state, state.cards[item.id]);
  const grant = state.bots[item.botId]?.grants?.some(({ cardId }) => cardId === item.id);
  if (saved || grant)
    return (
      <View style={UNDER}>
        <Quiet small>Allowed from now on. You can change it in the bot's settings.</Quiet>
      </View>
    );
  if (!offer) return null;
  return (
    <View style={UNDER}>
      <More
        left
        onPress={async () => {
          if (offer.kind === "grant" && !(await confirmWithFingerprint(offer.label))) return;
          feel.commit();
          const receipt = await getClient().send({ type: "card.always", botId: item.botId, itemId: item.id });
          if (receipt.ok) setSaved(true);
          else setError(receipt.error);
        }}
      >
        {error || offer.label}
      </More>
    </View>
  );
}

const TONE = { yes: Check, no: X, late: Clock };

export function SettledCard({ items, newest }: { items: CardItem[]; newest: boolean }) {
  const { c } = useTheme();
  const { state } = useChitti();
  const [open, setOpen] = useState(false);
  const [item] = items;
  const name = item ? nameOf(state, item.botId) : "";
  const result = item && settled(item, name);
  if (!item || !result) return null;
  const several = items.length > 1;
  const opens = several || item.card.type === "approval" || item.card.type === "dynamic";
  const asked = several ? groupTitle(items, name) : result.asked;
  const Icon = TONE[result.tone];
  return (
    <View style={{ alignSelf: "flex-start", maxWidth: "92%", marginTop: 6, borderRadius: 22, backgroundColor: c.card }}>
      <Pressable
        disabled={!opens}
        onPress={() => {
          feel.toggle();
          setOpen(!open);
        }}
        accessibilityRole={opens ? "button" : "text"}
        accessibilityLabel={`${asked}. ${result.text}`}
        accessibilityState={opens ? { expanded: open } : undefined}
        style={{ flexDirection: "row", gap: 9, paddingHorizontal: 14, paddingVertical: 12 }}
      >
        <Icon size={18} color={result.tone === "yes" ? c.good : c.ink3} strokeWidth={2.1} style={{ marginTop: 1 }} />
        <View style={{ flexShrink: 1 }}>
          <T color={c.ink3} style={{ fontSize: 15, lineHeight: 20 }}>
            {asked}
          </T>
          <T style={{ fontSize: 15, lineHeight: 20 }}>{result.text}</T>
        </View>
        {opens ? (
          <ChevronDown
            size={16}
            color={c.ink3}
            strokeWidth={2.1}
            style={{ marginTop: 2, transform: [{ rotate: open ? "180deg" : "0deg" }] }}
          />
        ) : null}
      </Pressable>
      {open ? (
        <View style={UNDER}>
          {items.map((each) => (
            <View key={each.id} style={{ gap: 6 }}>
              {several ? (
                <T style={{ fontFamily: FONTS.semibold, fontSize: 15, lineHeight: 21 }}>{settledTitle(each)}</T>
              ) : null}
              {each.card.type === "approval" ? <ApprovalBody card={each.card} /> : null}
              {each.card.type === "dynamic" ? <AnsweredForm item={each} card={each.card} /> : null}
            </View>
          ))}
        </View>
      ) : null}
      {newest || open ? items.map((each) => <Always key={each.id} item={each} />) : null}
      {(newest || open) && result.tone === "late" ? (
        <View style={UNDER}>
          <More
            left
            onPress={() =>
              getClient().send({ type: "chat.send", botId: item.botId, text: `Ask me again: ${settledTitle(item)}` })
            }
          >
            Ask me again
          </More>
        </View>
      ) : null}
    </View>
  );
}

export function WebhookCard({ id, url, claimed }: { id: string; url: string; claimed: boolean }) {
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const copy = async () => {
    setBusy(true);
    try {
      const response = await fetchChitti(`/api/routines/webhook-secret/${encodeURIComponent(id)}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-chitti": "1" },
        body: "{}",
      });
      if (!response.ok) throw new Error();
      Clipboard.setString(WebhookSecret.parse(await response.json()).secret);
      setStatus("Secret copied.");
    } catch {
      setStatus("The secret is unavailable.");
    }
    setBusy(false);
  };
  return (
    <Frame label="Webhook">
      <T v="sub">Webhook</T>
      <Quiet>{url}</Quiet>
      {status ? <Quiet small>{status}</Quiet> : null}
      {claimed ? null : <Buttons yes="Copy signing secret" busy={busy} onYes={copy} />}
    </Frame>
  );
}
