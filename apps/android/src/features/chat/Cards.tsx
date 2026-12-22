import {
  approvalFlag,
  approvalOrigin,
  approvalScreen,
  checksSummary,
  isMeetingApproval,
  meetLink,
  previewCaption,
  ruleOffered,
  shortLink,
  siteLabel,
} from "@chitti/core/approval.logic";
import { nameOf } from "@chitti/core/bots.logic";
import { needsFingerprint } from "@chitti/core/chat.logic";
import { formatBytes } from "@chitti/core/files.logic";
import { phonePlugin } from "@chitti/core/phone.logic";
import {
  type ApprovalCard,
  type CardAnswer,
  type ChatItemOf,
  type PullRequestFacts,
  WebhookSecret,
} from "@chitti/core/protocol";
import { ruleSentence } from "@chitti/core/rules.logic";
import { whyAllowed } from "@chitti/core/settled.logic";
import { holderLine, screenHolder } from "@chitti/core/today.logic";
import * as LocalAuthentication from "expo-local-authentication";
import { router, usePathname } from "expo-router";
import {
  ExternalLink,
  FileText,
  GitMerge,
  Hand,
  Mail,
  Maximize2,
  Monitor,
  Shield,
  Smartphone,
  Video,
} from "lucide-react-native";
import { useContext, useEffect, useState } from "react";
import { Clipboard, Linking, Pressable, ScrollView, View } from "react-native";
import { feel } from "../../lib/haptics";
import { afterPaint, useVisibleTiming } from "../../lib/paint";
import { fetchChitti, getClient, useChitti } from "../../lib/store";
import { CardInset, CardSurface, FONTS, useBubbles, useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { ChittiImage } from "../../ui/ChittiImage";
import { Button, T, useCardFrame } from "../../ui/kit";
import { Markdown } from "../../ui/Markdown";
import { BrowserPreview } from "../screen/BrowserPreview";
import { screens } from "../screen/screenStore";

import { DynamicCardView } from "./DynamicCard";
import { SignInCard } from "./SignInCard";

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

export function useAnswer(item: CardItem) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const answer = async (key: string, value: CardAnswer) => {
    feel.commit();
    setBusy(key);
    setError(null);
    const receipt = await getClient().send({ type: "card.answer", botId: item.botId, itemId: item.id, answer: value });
    setBusy(null);
    if (!receipt.ok) setError(receipt.error);
    else feel.success();
  };
  return { busy, error, answer };
}

export function LiveScreen({
  label,
  onPress,
  botId,
  screen = "tab",
  holder,
}: {
  label: string;
  onPress: () => void;
  botId?: string;
  screen?: "tab" | "desktop";
  holder?: { text: string; dot: string } | null;
}) {
  const { c } = useTheme();
  const inset = useContext(CardInset);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 2000);
    return () => clearInterval(t);
  }, []);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Live screen: ${label.toLowerCase()}`}
      style={{ borderRadius: 14, overflow: "hidden", backgroundColor: inset ? c.bubble : c.sunken }}
    >
      {screen === "tab" && botId ? (
        <BrowserPreview botId={botId} />
      ) : (
        <ChittiImage
          path={`/api/screen.jpg?t=${tick}`}
          style={{ width: "100%", aspectRatio: 16 / 10 }}
          resizeMode="cover"
          fadeDuration={0}
        />
      )}
      <View
        style={{
          position: "absolute",
          left: 10,
          top: 10,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          height: 24,
          paddingHorizontal: 9,
          borderRadius: 12,
          backgroundColor: "rgba(20,18,16,0.78)",
        }}
      >
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: "#e5484d" }} />
        <T v="cap" color="#f7f6f3">
          Live
        </T>
      </View>
      {holder ? (
        <View
          style={{
            position: "absolute",
            right: 10,
            top: 10,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            height: 24,
            paddingHorizontal: 9,
            borderRadius: 12,
            backgroundColor: "rgba(20,18,16,0.78)",
          }}
        >
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: holder.dot }} />
          <T v="cap" color="#f7f6f3" lines={1}>
            {holder.text}
          </T>
        </View>
      ) : null}
      <View
        style={{
          position: "absolute",
          right: 10,
          bottom: 10,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          height: 32,
          paddingHorizontal: 12,
          borderRadius: 16,
          backgroundColor: "rgba(20,18,16,0.82)",
        }}
      >
        <Maximize2 size={15} color="#f7f6f3" strokeWidth={1.75} />
        <T v="cap" color="#f7f6f3">
          {label}
        </T>
      </View>
    </Pressable>
  );
}

type CardProps = { item: CardItem; working: boolean; wide?: boolean };

export function Card(props: CardProps) {
  return (
    <CardSurface value={useBubbles()}>
      <CardBody {...props} />
    </CardSurface>
  );
}

function CardBody({ item, working, wide = false }: CardProps) {
  const { c } = useTheme();
  const frame = useCardFrame();
  const { busy, error, answer } = useAnswer(item);
  const { state } = useChitti();
  const [lasting, setLasting] = useState(false);
  const card = item.card;
  const path = usePathname();
  const openScreen = (mode: "watch" | "take") => {
    const screen =
      card.type === "blocked" || card.type === "watch"
        ? card.screen
        : (card.type === "approval" && approvalScreen(card)) || "tab";
    const id = item.botId;
    const target = card.type === "watch" ? undefined : item.id;
    if (screen === "desktop" || path !== `/b/${id}`) {
      router.push({ pathname: "/screen/[id]", params: { id, mode, screen, ...(target ? { item: target } : {}) } });
    } else if (mode === "take") void screens.take(id, target);
    else screens.watch(id, target);
  };
  const approval = useVisibleTiming(card.type === "approval" && !item.answer, () => getClient().approvalShown(item.id));
  useEffect(() => {
    if (card.type !== "approval" || item.answer) return;
    const openedWith = getClient();
    return () => {
      const closed = openedWith.getSnapshot().state.bots[item.botId]?.items.find((entry) => entry.id === item.id);
      if (closed?.kind === "card" && closed.answer) afterPaint(() => openedWith.approvalClosed(item.id));
    };
  }, [card.type, item.answer, item.botId, item.id]);
  const box = {
    alignSelf: "flex-start" as const,
    width: wide ? ("100%" as const) : ("92%" as const),
    gap: 12,
    ...frame,
  };
  const err = error ? (
    <T v="meta" color={c.need}>
      {error}
    </T>
  ) : null;
  if (card.type === "webhook-secret") return <WebhookSetupCard id={item.id} url={card.url} claimed={!!item.answer} />;
  if (card.type === "watch") {
    if (!working) return null;
    return (
      <View style={box}>
        <LiveScreen botId={item.botId} screen={card.screen} label="Watch" onPress={() => openScreen("watch")} />
        <T color={c.ink2}>{card.note}</T>
      </View>
    );
  }
  if (card.type === "dynamic")
    return <DynamicCardView item={item} card={card} busy={busy} error={error} answer={answer} wide={wide} />;
  if (item.answer) return card.type === "approval" && card.allowedBy ? <WentAhead card={card} /> : null;
  if (card.type === "login-permission")
    return <SignInCard item={item} busy={busy} error={error} answer={answer} wide={wide} />;
  if (card.type === "question")
    return (
      <View style={box}>
        <T v="sub">{card.prompt}</T>
        <View
          style={{
            borderRadius: 14,
            backgroundColor: c.bubble2,
            borderWidth: 1,
            borderColor: c.line,
            overflow: "hidden",
          }}
        >
          {card.options.map((o, i) => (
            <Pressable
              key={o.key}
              disabled={Boolean(busy)}
              onPress={() => answer(o.key, { type: "option", key: o.key })}
              android_ripple={{ color: c.select }}
              accessibilityRole="button"
              accessibilityLabel={`${o.key}. ${o.label}`}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                minHeight: 50,
                paddingHorizontal: 14,
                borderTopWidth: i ? 1 : 0,
                borderTopColor: c.line,
              }}
            >
              <View
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: 8,
                  backgroundColor: c.bubble,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <T v="cap" color={c.ink3}>
                  {o.key}
                </T>
              </View>
              <T style={{ flex: 1 }}>{o.label}</T>
            </Pressable>
          ))}
        </View>
        {err}
      </View>
    );
  if (card.type === "approval") {
    const always = ruleOffered(card, item.botId);
    const screen = approvalScreen(card);
    const shot = () => openScreen("watch");
    if (screen && screenHolder(state, item.botId, screen)?.kind === "you")
      return (
        <View style={box} collapsable={false} {...approval}>
          <ApprovalBody card={card} onShot={shot} />
          <T color={c.ink2}>{nameOf(state, item.botId)} can't use this screen until you give it back.</T>
          <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
            {screen === "tab" ? (
              <Button primary title="I'm done" onPress={() => void screens.give(false, item.botId)} />
            ) : null}
            <Button title="Open screen" onPress={shot} />
          </View>
          {err}
        </View>
      );
    if (always && lasting)
      return (
        <View style={box} collapsable={false} {...approval}>
          <ApprovalBody card={card} onShot={shot} />
          <T v="sub">Always allow {nameOf(state, item.botId)}?</T>
          <T color={c.ink2}>{ruleSentence(always, (id) => nameOf(state, id))}</T>
          <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
            <Button title="Back" disabled={Boolean(busy)} onPress={() => setLasting(false)} />
            <Button
              primary
              title={busy === "always" ? "Confirming…" : "Always allow"}
              disabled={Boolean(busy)}
              onPress={async () => {
                if (await confirmWithFingerprint(`Always allow ${nameOf(state, item.botId)}`))
                  answer("always", { type: "approve", always: true });
              }}
            />
          </View>
          {err}
        </View>
      );
    return (
      <View style={box} collapsable={false} {...approval}>
        <ApprovalBody card={card} onShot={shot} />
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          <Button
            primary
            title={busy === "yes" ? "Approving…" : card.confirm}
            disabled={Boolean(busy)}
            onPress={async () => {
              if (!needsFingerprint(card) || (await confirmWithFingerprint(card.title)))
                answer("yes", { type: "approve" });
            }}
          />
          {always ? <Button title="Always allow" disabled={Boolean(busy)} onPress={() => setLasting(true)} /> : null}
          <Button title={card.decline} disabled={Boolean(busy)} onPress={() => answer("no", { type: "decline" })} />
          {screen ? (
            <Button
              quiet
              title="Take over"
              icon={<Hand size={15} color={c.ink2} strokeWidth={1.75} />}
              disabled={Boolean(busy)}
              onPress={() => openScreen("take")}
            />
          ) : null}
          {card.about?.kind === "pr" ? (
            <Button
              title="GitHub"
              icon={<ExternalLink size={15} color={c.ink2} strokeWidth={1.75} />}
              onPress={() => Linking.openURL(card.about?.kind === "pr" ? card.about.pr.url : "")}
            />
          ) : null}
        </View>
        {err}
      </View>
    );
  }
  if (card.type === "phone-access")
    return (
      <View style={box}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Smartphone size={15} color={c.need} strokeWidth={1.75} />
          <T v="cap" color={c.need}>
            On this phone
          </T>
        </View>
        <T v="sub">
          Let "{nameOf(state, item.botId)}" use {phonePlugin(card.plugin)?.name ?? card.plugin}?
        </T>
        <T color={c.ink2}>It wants to {card.action}.</T>
        {card.reason ? <T color={c.ink2}>Goal · {card.reason}</T> : null}
        {card.reviewBeforeSend ? <T color={c.ink2}>You’ll review the text before it goes out.</T> : null}
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          {(["no", "once", "always"] as const).map((decision) => (
            <Button
              key={decision}
              title={decision === "no" ? "No" : decision === "once" ? "10 min" : "Always"}
              primary={decision === "always"}
              disabled={Boolean(busy)}
              onPress={() => answer(decision, { type: "access", decision })}
            />
          ))}
        </View>
        {err}
      </View>
    );
  const bot = state.bots[item.botId]?.bot;
  const holder = screenHolder(state, item.botId, card.screen);
  const holderDot = !holder ? c.ok : holder.kind === "you" ? c.need : holder.kind === "bot" ? c.ok : c.ink3;
  return (
    <View style={box}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        {bot ? <Avatar bot={bot} face="need" size={22} /> : <Hand size={15} color={c.need} />}
        <T v="cap" style={{ fontFamily: FONTS.semibold, fontSize: 14 }} lines={1}>
          {nameOf(state, item.botId)}
        </T>
        <T v="cap" color={c.ink2} style={{ fontSize: 14, flexShrink: 1 }} lines={1}>
          · {card.target ?? (card.screen === "desktop" ? "Mac" : "Chrome")}
        </T>
      </View>
      <LiveScreen
        botId={item.botId}
        screen={card.screen}
        label="Open"
        onPress={() => openScreen("watch")}
        holder={holder ? { text: holderLine(state, holder), dot: holderDot } : null}
      />
      <T color={c.ink2}>{card.reason}</T>
      {card.goal ? <T color={c.ink2}>{card.goal}</T> : null}
      <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
        {holder?.kind === "you" ? (
          <>
            {card.screen === "tab" ? (
              <Button small primary title="I'm done" onPress={() => void screens.give(false, item.botId)} />
            ) : null}
            <Button small title="Open screen" onPress={() => openScreen("watch")} />
          </>
        ) : holder?.kind === "other" ? (
          <>
            <Button
              small
              title="Watch"
              icon={<Monitor size={15} color={c.ink} strokeWidth={1.75} />}
              onPress={() => openScreen("watch")}
            />
            <Button small quiet title="Take over anyway" onPress={() => openScreen("take")} />
          </>
        ) : (
          <>
            <Button
              small
              primary
              title="Take over"
              icon={<Hand size={15} color={c.onInk} strokeWidth={1.75} />}
              onPress={() => openScreen("take")}
            />
            {card.link ? (
              <Button small title={card.link.label} onPress={() => Linking.openURL(card.link!.url)} />
            ) : null}
            <Button
              small
              title="I did it"
              disabled={Boolean(busy)}
              onPress={() => answer("ok", { type: "handled", how: "approved-elsewhere", heldMs: 0 })}
            />
            <Button
              small
              quiet
              title="Not now"
              disabled={Boolean(busy)}
              onPress={() => answer("dismiss", { type: "dismissed" })}
            />
          </>
        )}
      </View>
      {err}
    </View>
  );
}

function WentAhead({ card }: { card: ApprovalCard }) {
  const { c } = useTheme();
  const box = useCardFrame();
  const [open, setOpen] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={{ alignSelf: "center", justifyContent: "center", minHeight: 44, paddingHorizontal: 16 }}
      >
        <T v="meta" color={c.ink3} style={{ textAlign: "center" }}>
          {whyAllowed(card)}
        </T>
      </Pressable>
      {open ? (
        <View style={box}>
          <ApprovalBody card={card} />
        </View>
      ) : null}
    </View>
  );
}

function RowValue({ value }: { value: string }) {
  const { c } = useTheme();
  const meet = meetLink(value);
  const link = meet ? { href: meet.href, text: `Google Meet · ${meet.code}` } : shortLink(value);
  if (!link) return <T style={{ flex: 1, fontSize: 15 }}>{value}</T>;
  const LinkIcon = meet ? Video : ExternalLink;
  return (
    <Pressable
      onPress={() => Linking.openURL(link.href)}
      accessibilityRole="link"
      accessibilityLabel={link.text}
      hitSlop={6}
      style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 6 }}
    >
      <LinkIcon size={15} color={c.ink3} strokeWidth={1.75} />
      <T lines={1} style={{ flex: 1, fontSize: 15, textDecorationLine: "underline", textDecorationColor: c.line2 }}>
        {link.text}
      </T>
    </Pressable>
  );
}

export function ApprovalBody({
  card,
  number,
  heading = true,
  onShot,
}: {
  card: ApprovalCard;
  number?: number;
  onShot?: () => void;
  heading?: boolean;
}) {
  const { c } = useTheme();
  const { state } = useChitti();
  const origin = approvalOrigin(card.origin, state);
  const about = card.about;
  const Icon = isMeetingApproval(card)
    ? Video
    : card.action === "merge"
      ? GitMerge
      : about?.kind === "email"
        ? Mail
        : Shield;
  const panel = { borderRadius: 14, backgroundColor: c.bubble2, borderWidth: 1, borderColor: c.line };
  const facts = card.rows;
  const kv = (rows: [string, string][]) =>
    rows.map(([k, v]) => (
      <View key={k} style={{ flexDirection: "row", gap: 10 }}>
        <T color={c.ink3} style={{ width: 76, fontSize: 15 }}>
          {k}
        </T>
        <RowValue value={v} />
      </View>
    ));
  return (
    <>
      {!heading ? null : number === undefined ? (
        <>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Icon size={15} color={c.need} strokeWidth={1.75} />
            <T v="cap" color={c.need}>
              {approvalFlag(card)}
            </T>
            {card.site ? (
              <T v="cap" color={c.ink3} lines={1} style={{ flexShrink: 1 }}>
                {siteLabel(card.site)}
              </T>
            ) : null}
          </View>
          <T v="sub">{card.title}</T>
        </>
      ) : (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <View
            style={{
              width: 24,
              height: 24,
              borderRadius: 8,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: c.bubble2,
              borderWidth: 1,
              borderColor: c.line,
            }}
          >
            <T v="cap" color={c.ink3}>
              {number}
            </T>
          </View>
          <T style={{ flex: 1, fontFamily: FONTS.semibold }}>{card.title}</T>
        </View>
      )}
      {card.shot ? (
        <Pressable
          disabled={!onShot}
          onPress={onShot}
          accessibilityRole="button"
          accessibilityLabel={`Open ${card.site ? siteLabel(card.site) : "the page"} live`}
          style={{ ...panel, overflow: "hidden" }}
        >
          <ChittiImage path={card.shot} resizeMode="cover" style={{ width: "100%", aspectRatio: 16 / 10 }} />
        </Pressable>
      ) : null}
      {card.goal ? <T color={c.ink2}>{card.goal}</T> : null}
      {origin ? (
        <T v="meta" color={c.ink3}>
          {origin}
        </T>
      ) : null}
      {about?.kind === "email" ? (
        <View style={{ ...panel, overflow: "hidden" }}>
          <View style={{ padding: 14, gap: 6 }}>
            {kv([
              ...(about.email.from ? [["From", about.email.from] as [string, string]] : []),
              ["To", about.email.to.join(", ")],
              ...(about.email.cc.length ? [["Cc", about.email.cc.join(", ")] as [string, string]] : []),
              ...(about.email.bcc?.length ? [["Bcc", about.email.bcc.join(", ")] as [string, string]] : []),
            ])}
          </View>
          <ScrollView
            nestedScrollEnabled
            style={{ maxHeight: 320, borderTopWidth: 1, borderTopColor: c.line }}
            contentContainerStyle={{ padding: 14, gap: 8 }}
          >
            <T style={{ fontFamily: FONTS.semibold }}>{about.email.subject || "(no subject)"}</T>
            <T color={c.ink2}>{about.email.body}</T>
          </ScrollView>
        </View>
      ) : null}
      {about?.kind === "pr" ? <PullRequest pr={about.pr} /> : null}
      {facts.length ? <View style={{ ...panel, padding: 14, gap: 6 }}>{kv(facts)}</View> : null}
      {card.file ? (
        <View style={{ ...panel, padding: 12, flexDirection: "row", alignItems: "center", gap: 10 }}>
          <FileText size={18} color={c.ink3} strokeWidth={1.75} />
          <View style={{ flex: 1 }}>
            <T style={{ fontSize: 15 }}>{card.file.name}</T>
            <T v="meta" color={c.ink3}>
              {formatBytes(card.file.size)}
            </T>
          </View>
        </View>
      ) : null}
      {card.preview ? (
        <ScrollView
          nestedScrollEnabled
          style={{ ...panel, maxHeight: 320 }}
          contentContainerStyle={{ padding: 14, gap: 6 }}
        >
          <T color={c.ink3} style={{ fontSize: 13 }}>
            {previewCaption(card)}
          </T>
          {card.action === "send" ? <T>{card.preview}</T> : <Markdown text={card.preview} color={c.ink} />}
        </ScrollView>
      ) : null}
    </>
  );
}

function PullRequest({ pr }: { pr: PullRequestFacts }) {
  const { c } = useTheme();
  const checks = checksSummary(pr.checks);
  const tone = checks.tone === "good" ? c.ok : checks.tone === "bad" ? c.need : c.ink3;
  const branch = (name: string) => (
    <View
      style={{ flexShrink: 1, paddingHorizontal: 6, paddingVertical: 1, borderRadius: 6, backgroundColor: c.bubble }}
    >
      <T v="meta" color={c.ink2} lines={1} style={{ fontFamily: "monospace", fontSize: 12 }}>
        {name}
      </T>
    </View>
  );
  return (
    <View style={{ borderRadius: 14, backgroundColor: c.bubble2, borderWidth: 1, borderColor: c.line }}>
      <View style={{ padding: 14, gap: 4 }}>
        <T v="meta" color={c.ink3}>
          {pr.repo} #{pr.number}
        </T>
        <T style={{ fontFamily: FONTS.semibold }}>{pr.title}</T>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {branch(pr.head)}
          <T v="meta" color={c.ink3}>
            →
          </T>
          {branch(pr.base)}
        </View>
      </View>
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 12,
          paddingHorizontal: 14,
          paddingVertical: 10,
          borderTopWidth: 1,
          borderTopColor: c.line,
        }}
      >
        <T v="meta" color={c.ok}>
          +{pr.additions.toLocaleString()}
        </T>
        <T v="meta" color={c.need}>
          −{pr.deletions.toLocaleString()}
        </T>
        <T v="meta" color={c.ink2}>
          {pr.files} {pr.files === 1 ? "file" : "files"}
        </T>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginLeft: "auto" }}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: tone }} />
          <T v="meta" color={checks.tone === "bad" ? c.need : c.ink2}>
            {checks.text}
          </T>
        </View>
      </View>
    </View>
  );
}

function WebhookSetupCard({ id, url, claimed }: { id: string; url: string; claimed: boolean }) {
  const [status, setStatus] = useState("");
  const [copying, setCopying] = useState(false);
  async function copy() {
    setCopying(true);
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
    } finally {
      setCopying(false);
    }
  }
  return (
    <View>
      <T>Webhook setup</T>
      <T>{url}</T>
      {claimed ? null : <Button disabled={copying} onPress={copy} title="Copy signing secret" />}
      {status ? <T>{status}</T> : null}
    </View>
  );
}
