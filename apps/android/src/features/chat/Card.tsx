import {
  approvalOrigin,
  approvalScreen,
  approveWith,
  checksSummary,
  hisWording,
  paymentView,
} from "@chitti/core/approval.logic";
import { groupTitle } from "@chitti/core/approvalGroupView.logic";
import { acceptLabel, askTitle, declineLabel } from "@chitti/core/ask.logic";
import { nameOf } from "@chitti/core/bots.logic";
import { foldAbout } from "@chitti/core/cardFacts.logic";
import { cardAsked, needsFingerprint } from "@chitti/core/chat.logic";
import type { ChatRow, OpenAsk } from "@chitti/core/chatRows.logic";
import { answerAll } from "@chitti/core/emailEdit.logic";
import { formatBytes } from "@chitti/core/files.logic";
import {
  type ApprovalCard,
  type BlockedCard,
  type CardState,
  type ChatItemOf,
  type LoginChoices,
  type PrivateBox,
  WebhookSecret,
} from "@chitti/core/protocol";
import { alwaysOffer, thingLine, thingTitle } from "@chitti/core/settled.logic";
import { threadAskLabel } from "@chitti/core/t3Card.logic";
import { holderLine, screenHolder } from "@chitti/core/today.logic";
import { Check, ChevronDown, CreditCard, Smartphone } from "lucide-react-native";
import { type ReactNode, useEffect, useState } from "react";
import {
  Clipboard,
  Keyboard,
  Linking,
  Pressable,
  ScrollView,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { feel } from "../../lib/haptics";
import { afterPaint, useVisibleTiming } from "../../lib/paint";
import { fetchChitti, getClient, postPrivate, useApiResult, useChitti } from "../../lib/store";
import { BUBBLE_PADDING, bubbleCorners, bubbleWidth, FONTS, TYPE, useTheme } from "../../lib/theme";
import { ChittiImage } from "../../ui/ChittiImage";
import { T } from "../../ui/kit";
import { Markdown } from "../../ui/Markdown";
import { useTypingBar, useTypingInCard } from "../../ui/TypingBar";
import { BookedFace } from "../bookings/BookedFace";
import { RuleSheet } from "../rules/RuleSheet";
import { LivePicture } from "../screen/LivePicture";
import { screens } from "../screen/screenStore";
import { useOpenScreen } from "../screen/useOpenScreen";
import { Clip, MoreFacts, ShownFacts } from "./CardFacts";
import { ConnectAsk } from "./ConnectCard";
import { Buttons, Choice, Choices, confirmWithFingerprint, Frame, More, Problem, Quiet, useAnswer } from "./cardParts";
import { DynamicForm } from "./DynamicCard";
import { EmailBody, type EmailEditor, EmailHead, EmailRows, useEmailEditor } from "./EmailCard";
import { ChangeAnswers, WrittenAnswers } from "./WrittenAnswers";

type CardItem = ChatItemOf<"card">;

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

const refused = (error: string | null) => error && `Your answer didn't go through. ${error}`;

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

function ApprovalButtons({ asked, card, email }: { asked: CardState; card: ApprovalCard; email?: EmailEditor }) {
  const { state } = useChitti();
  const { busy, error, answer } = useAnswer(asked);
  const expired = useExpired(card.execution?.expiresAt);
  const [changing, setChanging] = useState(false);
  const [texts, setTexts] = useState<string[] | null>(null);
  const { payment, written = [] } = card;
  const warnings = (
    <>
      {expired ? (
        <Problem error={`This waited too long to use. Say no, then ask ${nameOf(state, asked.botId)} to try again.`} />
      ) : null}
      <Problem error={email?.problem ?? refused(error)} />
    </>
  );
  const buttons = (
    <Buttons
      no={email?.text ? "Cancel" : declineLabel(card)}
      yes={acceptLabel(card)}
      busy={busy}
      off={expired || texts?.some((text) => !text.trim())}
      danger={card.action === "delete"}
      edit={email?.start}
      onNo={() => (email?.text ? email.cancel() : answer({ type: "decline" }))}
      onYes={async () => {
        if (payment?.pageTotal)
          return answer(
            { type: "decline" },
            `The page says ${payment.pageTotal}, not ${payment.amount}. Check the total, then ask me again with the right amount.`,
          );
        const yes = email ? email.ready() : approveWith(card, texts);
        if (yes && (!needsFingerprint(card) || (await confirmWithFingerprint(card.title)))) await answer(yes);
      }}
    />
  );
  const typing = email?.typing ?? false;
  useTypingBar(
    typing ? (
      <>
        {warnings}
        {buttons}
      </>
    ) : null,
  );
  const screen = approvalScreen(card);
  if (screen && screenHolder(state, asked.botId, screen)?.kind === "you") return <Held card={asked} screen={screen} />;
  return (
    <>
      {texts ? (
        <ChangeAnswers answers={written} texts={texts} onChange={setTexts} />
      ) : (
        <WrittenAnswers card={card} botId={asked.botId} />
      )}
      <MoreFacts card={card} open />
      {typing ? null : (
        <>
          {warnings}
          {buttons}
        </>
      )}
      {card.ruleChange?.draft && !busy ? <More onPress={() => setChanging(true)}>Change it first</More> : null}
      {changing && card.ruleChange?.draft ? (
        <RuleSheet
          start={card.ruleChange.draft}
          command={(rule) => ({
            type: "card.answer",
            botId: asked.botId,
            itemId: asked.id,
            answer: { type: "approve", rule },
          })}
          onClose={() => setChanging(false)}
        />
      ) : null}
      {written.length && !texts && !busy ? (
        <More onPress={() => setTexts(written.map(({ text }) => text))}>
          {written.length === 1 ? "Change the answer" : "Change the answers"}
        </More>
      ) : null}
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

function BoxButtons({ asked, card }: { asked: CardState; card: BlockedCard & { box: PrivateBox } }) {
  const { c } = useTheme();
  const { busy, error, answer } = useAnswer(asked);
  const [value, setValue] = useState("");
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const label = card.box.kind === "password" ? "Password" : "Code";
  const enter = async () => {
    if (!value || sending) return;
    setValue("");
    setSending(true);
    setProblem(null);
    setProblem(await postPrivate("/api/sign-in/enter", { card: asked.id, value }, "Couldn't type it. Try again."));
    setSending(false);
  };
  return (
    <>
      <View style={{ gap: 8 }}>
        <T v="sub">{label}</T>
        <TextInput
          value={value}
          onChangeText={setValue}
          onSubmitEditing={enter}
          editable={!sending}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete={card.box.kind === "code" ? "sms-otp" : "off"}
          maxLength={4096}
          accessibilityLabel={label}
          cursorColor={c.ink}
          selectionHandleColor={c.ink}
          style={[
            TYPE.body,
            { minHeight: 44, borderRadius: 14, paddingHorizontal: 14, backgroundColor: c.bubble2, color: c.ink },
          ]}
        />
      </View>
      <Problem error={problem ?? refused(error)} />
      <Buttons
        no="Not now"
        yes="Enter"
        busy={busy || sending}
        off={!value}
        onNo={() => answer({ type: "dismissed" })}
        onYes={enter}
      />
    </>
  );
}

const hasBox = (card: BlockedCard): card is BlockedCard & { box: PrivateBox } => Boolean(card.box);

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

function EmailAsk({ asked, card }: { asked: CardState; card: ApprovalCard }) {
  const openScreen = useOpenScreen(asked.botId);
  const email = useEmailEditor(asked);
  return (
    <>
      <EmailHead card={card} />
      <ApprovalBody card={card} email={email} onShot={() => openScreen("watch", "tab", asked.id)} />
      <ApprovalButtons asked={asked} card={card} email={email} />
    </>
  );
}

function CardButtons({ asked }: { asked: CardState }) {
  const { card } = asked;
  switch (card.type) {
    case "approval":
      return <ApprovalButtons asked={asked} card={card} />;
    case "blocked":
      return hasBox(card) ? <BoxButtons asked={asked} card={card} /> : <TurnButtons asked={asked} card={card} />;
    case "phone-access":
      return <AccessButtons asked={asked} />;
    case "login-permission":
      return card.choices ? <LoginPicker asked={asked} saved={Boolean(card.saved)} /> : <AccessButtons asked={asked} />;
    default:
      return null;
  }
}

function Question({ asked, card }: { asked: CardState; card: Extract<CardState["card"], { type: "question" }> }) {
  const { c } = useTheme();
  const { busy, error, answer } = useAnswer(asked);
  const [picked, setPicked] = useState<string | null>(null);
  return (
    <>
      <T v="sub">{card.prompt}</T>
      {card.body ? (
        <Clip text={card.body}>
          <Markdown text={card.body} color={c.ink} botId={asked.botId} />
        </Clip>
      ) : null}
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
    case "connect":
      return <ConnectAsk asked={asked} card={card} />;
    case "approval":
      return (
        <>
          <ApprovalHead card={card} />
          <ApprovalBody card={card} onShot={() => openScreen("watch", "tab", id)} />
          {card.action === "pay" ? <Problem error={paymentView(card).warning} /> : null}
        </>
      );
    case "blocked":
      if (card.box)
        return (
          <IconHead
            icon={
              <T color={c.ink2} style={{ fontFamily: FONTS.bold, fontSize: 18 }}>
                {(card.target ?? "").slice(0, 1).toUpperCase()}
              </T>
            }
            title={askTitle(card)}
            lines={[card.goal, `It goes straight to the page. ${name} never sees it.`]}
          />
        );
      return (
        <>
          <LivePicture
            botId={botId}
            itemId={id}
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
          {card.type === "approval" && card.about?.kind === "email" ? (
            <EmailAsk asked={asked} card={card} />
          ) : (
            <>
              <CardBody asked={asked} />
              <CardButtons asked={asked} />
            </>
          )}
        </Frame>
      )}
    </View>
  );
}

function ListItem({
  asked,
  card,
  on,
  bar,
  onToggle,
  onChange,
}: {
  asked: CardState;
  card: ApprovalCard;
  on: boolean;
  bar: ReactNode;
  onToggle: () => void;
  onChange: () => void;
}) {
  const { c } = useTheme();
  const { botId, id } = asked;
  const openScreen = useOpenScreen(botId);
  const email = useEmailEditor(asked);
  useTypingBar(email.typing ? bar : null);
  return (
    <View
      style={{
        marginHorizontal: -14,
        paddingHorizontal: 14,
        paddingTop: 10,
        gap: 6,
        borderTopWidth: 1,
        borderTopColor: c.line,
      }}
    >
      <Pressable
        onPress={() => {
          feel.toggle();
          onToggle();
        }}
        accessibilityRole="checkbox"
        accessibilityLabel={card.title}
        accessibilityState={{ checked: on }}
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
            backgroundColor: on ? c.me : "transparent",
            borderWidth: on ? 0 : 1.5,
            borderColor: c.line2,
          }}
        >
          {on ? <Check size={15} color={c.onMe} strokeWidth={2.2} /> : null}
        </View>
      </Pressable>
      <View style={{ gap: 6, opacity: on ? 1 : 0.5 }}>
        <WhoAsked asked={asked} />
        <ApprovalBody
          card={card}
          email={{
            ...email,
            change: (text) => {
              email.change(text);
              onChange();
            },
          }}
          onShot={() => openScreen("watch", "tab", id)}
        />
        <WrittenAnswers card={card} botId={botId} />
        <MoreFacts card={card} open />
        {email.start || email.text ? (
          <More
            left
            onPress={() => {
              onChange();
              (email.start ?? email.cancel)();
            }}
          >
            {email.start ? "Edit" : "Undo my changes"}
          </More>
        ) : null}
      </View>
    </View>
  );
}

export function ListCard({ ask }: { ask: OpenAsk & { key: string } }) {
  const { state } = useChitti();
  const { cards, key } = ask;
  const typing = useTypingInCard();
  const [on, setOn] = useState(() => {
    const ids = cards.map((card) => card.id);
    return ids.some((id) => shownAsks.has(id)) ? ids.filter((id) => shownAsks.has(id)) : ids;
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wrong, setWrong] = useState<string | null>(null);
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
    const { command, problem } = answerAll({ botId, key }, list, answer, getClient().emails.read);
    setWrong(problem);
    if (problem) return;
    Keyboard.dismiss();
    feel.commit();
    setBusy(true);
    setError(null);
    const receipt = await getClient().send(
      command.type === "card.answerGroup" ? { ...command, via: "android" } : command,
    );
    setBusy(false);
    if (!receipt.ok) setError(receipt.error);
    else feel.success();
  };
  const verbs = new Set(cards.map(({ card }) => (card.type === "approval" ? card.confirm : "")));
  const verb = verbs.size === 1 ? [...verbs][0] : "Approve";
  const warnings = <Problem error={wrong ?? refused(error)} />;
  const buttons = (no: string, onNo: () => void) => (
    <Buttons
      no={no}
      yes={`${verb} ${chosen.length}`}
      busy={busy}
      off={!chosen.length || expired}
      danger={cards.some(({ card }) => card.type === "approval" && card.action === "delete")}
      onNo={onNo}
      onYes={() => send(chosen, "approve")}
    />
  );
  return (
    <Frame label={title}>
      <T v="sub">{title}</T>
      {cards.map((asked) => {
        const { id, card } = asked;
        if (card.type !== "approval") return null;
        const checked = on.includes(id);
        return (
          <ListItem
            key={id}
            asked={asked}
            card={card}
            on={checked}
            bar={
              <>
                {warnings}
                {buttons("Done", () => Keyboard.dismiss())}
              </>
            }
            onToggle={() => setOn(checked ? on.filter((other) => other !== id) : [...on, id])}
            onChange={() => setWrong(null)}
          />
        );
      })}
      {typing ? null : (
        <>
          {warnings}
          {buttons(first.card.type === "approval" ? declineLabel(first.card) : "Not now", () => send(cards, "decline"))}
        </>
      )}
    </Frame>
  );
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

function WholeShot({ path }: { path: string }) {
  const { c } = useTheme();
  const [shape, setShape] = useState(16 / 9);
  return (
    <ScrollView
      nestedScrollEnabled
      style={{ maxHeight: 340, borderRadius: 14, backgroundColor: c.sunken }}
      accessibilityLabel="What becomes public"
    >
      <ChittiImage
        path={path}
        resizeMode="cover"
        accessibilityLabel="The page as anyone with the link will see it"
        onLoad={({ nativeEvent: { source } }) => setShape(source.width / source.height)}
        style={{ width: "100%", aspectRatio: shape }}
      />
    </ScrollView>
  );
}

export function ApprovalBody({
  card,
  email,
  onShot,
}: {
  card: ApprovalCard;
  email?: EmailEditor;
  onShot?: () => void;
}) {
  const { c } = useTheme();
  const { about } = card;
  return (
    <>
      {card.goal ? <Quiet>{card.goal}</Quiet> : null}
      {card.shot && card.wholeShot ? (
        <WholeShot path={card.shot} />
      ) : card.shot ? (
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
      <EmailRows card={card} editor={email} />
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
      {card.booking ? <BookedFace block={card.booking} /> : null}
      <ShownFacts card={card} open={Boolean(onShot)} />
      <EmailBody card={card} editor={email} />
      {card.file ? (
        <View style={{ paddingVertical: 10, paddingHorizontal: 14, borderRadius: 16, backgroundColor: c.bubble2 }}>
          <T style={{ fontFamily: FONTS.medium, fontSize: 15, lineHeight: 21 }}>{card.file.name}</T>
          <Quiet small>{formatBytes(card.file.size)}</Quiet>
        </View>
      ) : null}
      {card.preview ? (
        <FullText>
          <Clip text={card.preview} about={foldAbout(card)}>
            {card.action === "send" ? (
              <T style={{ fontSize: 15, lineHeight: 21 }}>{card.preview}</T>
            ) : (
              <Markdown text={card.preview} color={c.ink} />
            )}
          </Clip>
        </FullText>
      ) : null}
    </>
  );
}

type RowOf<T extends ChatRow["type"]> = Extract<ChatRow, { type: T }>;

function UnderLink({ children, off, onPress }: { children: string; off?: boolean; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Pressable
      disabled={off}
      onPress={onPress}
      accessibilityRole="button"
      hitSlop={{ top: 8, bottom: 14, left: 12, right: 12 }}
      style={({ pressed }) => ({ marginTop: 5, marginHorizontal: 4, opacity: pressed ? 0.6 : 1 })}
    >
      <T v="msgMeta" color={c.ink} style={{ fontFamily: FONTS.medium }}>
        {children}
      </T>
    </Pressable>
  );
}

function Always({ item }: { item: CardItem }) {
  const { state } = useChitti();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [changing, setChanging] = useState(false);
  const offer = alwaysOffer(state, state.cards[item.id]);
  if (!offer) return null;
  const command = { type: "card.always", botId: item.botId, itemId: item.id } as const;
  return (
    <>
      <UnderLink
        off={busy}
        onPress={async () => {
          feel.commit();
          if (offer.kind === "rule") return setChanging(true);
          setBusy(true);
          const receipt = await getClient().send(command);
          setBusy(false);
          if (!receipt.ok) setError(receipt.error);
        }}
      >
        {error || "Always allow this"}
      </UnderLink>
      {changing && offer.kind === "rule" ? (
        <RuleSheet
          title="Always allow"
          start={offer.rule}
          command={(rule) => ({ ...command, rule })}
          onClose={() => setChanging(false)}
        />
      ) : null}
    </>
  );
}

function Late({ item }: { item: CardItem }) {
  return (
    <UnderLink
      onPress={() =>
        getClient().send({ type: "chat.send", botId: item.botId, text: `Ask me again: ${cardAsked(item.card)}` })
      }
    >
      No answer in time. Ask me again
    </UnderLink>
  );
}

const FOLDS_AFTER = 70;

function SaidBubble({ text, mine, last }: { text: string; mine: boolean; last: boolean }) {
  const { c } = useTheme();
  const screen = useWindowDimensions();
  const [open, setOpen] = useState(false);
  const long = text.length > FOLDS_AFTER || text.includes("\n");
  return (
    <Pressable
      disabled={!long}
      onPress={() => {
        feel.toggle();
        setOpen(!open);
      }}
      accessibilityRole={long ? "button" : "text"}
      accessibilityState={long ? { expanded: open } : undefined}
      style={{
        maxWidth: bubbleWidth(screen.width),
        paddingHorizontal: BUBBLE_PADDING,
        paddingVertical: 8,
        backgroundColor: mine ? c.me : c.bubble,
        ...bubbleCorners(mine, last),
      }}
    >
      <T v="msg" color={mine ? c.onMe : c.ink} lines={open ? undefined : 2}>
        {text}
      </T>
    </Pressable>
  );
}

export function AskedBubble({ row }: { row: RowOf<"asked"> }) {
  return (
    <View style={{ alignItems: "flex-start", marginTop: row.first ? 4 : -4 }}>
      <SaidBubble text={row.text} mine={false} last={row.last} />
      {row.late ? <Late item={row.item} /> : null}
    </View>
  );
}

export function ReplyBubble({ row }: { row: RowOf<"reply"> }) {
  return (
    <View style={{ alignItems: "flex-end", marginTop: row.first ? 4 : -4 }}>
      <SaidBubble text={row.text} mine last={row.last} />
      {row.newest && row.items.length === 1 ? <Always item={row.items[0]!} /> : null}
    </View>
  );
}

export function ThingCard({ row }: { row: RowOf<"thing"> }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const things = row.items.flatMap(({ card, ...item }) => (card.type === "approval" ? [{ ...item, card }] : []));
  return (
    <Frame label={things.map(({ card }) => thingTitle(card)).join(", ")}>
      <Pressable
        onPress={() => {
          feel.toggle();
          setOpen(!open);
        }}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        hitSlop={12}
        style={{ flexDirection: "row", gap: 9 }}
      >
        <View style={{ flex: 1, gap: 8 }}>
          {things.map(({ id, card }) => (
            <View key={id}>
              <T style={{ fontFamily: FONTS.semibold, fontSize: 15, lineHeight: 20 }}>{thingTitle(card)}</T>
              <T v="meta" color={c.ink2} lines={1} style={{ fontSize: 14, lineHeight: 19 }}>
                {thingLine(card)}
              </T>
            </View>
          ))}
        </View>
        <ChevronDown
          size={16}
          color={c.ink3}
          strokeWidth={2.1}
          style={{ marginTop: 2, transform: [{ rotate: open ? "180deg" : "0deg" }] }}
        />
      </Pressable>
      {open
        ? things.map(({ id, botId, card, answer }) => (
            <View key={id} style={{ gap: 6 }}>
              <ApprovalBody card={card} />
              <WrittenAnswers card={card} botId={botId} written={hisWording(answer)} />
              <MoreFacts card={card} />
            </View>
          ))
        : null}
      {row.late ? <Late item={row.items[0]!} /> : null}
    </Frame>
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
