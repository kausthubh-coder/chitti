import { meetLink, shortLink } from "@chitti/core/approval.logic";
import { cardFacts, type Fact, factsOf, showAll } from "@chitti/core/cardFacts.logic";
import type { ApprovalCard } from "@chitti/core/protocol";
import { type ReactNode, useState } from "react";
import { Linking, ScrollView, View } from "react-native";
import { feel } from "../../lib/haptics";
import { useChitti } from "../../lib/store";
import { FONTS, useTheme } from "../../lib/theme";
import { EdgeFade } from "../../ui/EdgeFade";
import { T } from "../../ui/kit";
import { Markdown } from "../../ui/Markdown";
import { More } from "./cardParts";

const TEXT = { fontSize: 15, lineHeight: 21 };
const FOLDED = TEXT.lineHeight * 5;

export function Clip({ text, about, children }: { text: string; about?: string; children: ReactNode }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  return (
    <View style={{ gap: 4 }}>
      <View>
        <ScrollView
          scrollEnabled={false}
          showsVerticalScrollIndicator={false}
          onContentSizeChange={(_, height) => setLong(height > FOLDED + 2)}
          style={{ flexGrow: 0, maxHeight: open ? undefined : FOLDED }}
        >
          {children}
        </ScrollView>
        {long && !open ? (
          <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, bottom: 0 }}>
            <EdgeFade edge="bottom" color={c.card} />
          </View>
        ) : null}
      </View>
      {long ? (
        <More
          left
          onPress={() => {
            feel.toggle();
            setOpen(!open);
          }}
        >
          {open ? "Show less" : showAll(text, about)}
        </More>
      ) : null}
    </View>
  );
}

function Value({ value, right }: { value: string; right: boolean }) {
  const meet = meetLink(value);
  const link = meet ? { href: meet.href, text: `Google Meet, ${meet.code}` } : shortLink(value);
  return (
    <T
      onPress={link ? () => Linking.openURL(link.href) : undefined}
      role={link ? "link" : undefined}
      style={[
        TEXT,
        right && { flex: 1, textAlign: "right", fontFamily: FONTS.medium },
        link && { textDecorationLine: "underline" },
      ]}
    >
      {link ? link.text : value}
    </T>
  );
}

function Facts({ facts, left = false }: { facts: readonly Fact[]; left?: boolean }) {
  const { c } = useTheme();
  return facts.length ? (
    <View style={{ gap: 6 }}>
      {facts.map(({ label, value, long }, i) => (
        <View key={`${label}-${i}`} style={long ? { gap: 1 } : { flexDirection: "row", gap: left ? 18 : 16 }}>
          <T color={c.ink2} style={[TEXT, left && { minWidth: 54 }]}>
            {label}
          </T>
          {long && !shortLink(value) ? (
            <Clip text={value} about={label}>
              <Markdown text={value} color={c.ink} />
            </Clip>
          ) : (
            <Value value={value} right={!long && !left} />
          )}
        </View>
      ))}
    </View>
  ) : null;
}

export const Rows = ({ rows }: { rows: readonly (readonly [string, string])[] }) => <Facts facts={factsOf(rows)} />;

export function ShownFacts({ card, open }: { card: ApprovalCard; open: boolean }) {
  const { state } = useChitti();
  return <Facts facts={cardFacts(card, open ? state : null).shown} left={card.about?.kind === "email"} />;
}

export function MoreFacts({ card, open = false }: { card: ApprovalCard; open?: boolean }) {
  const { state } = useChitti();
  const [unfolded, setUnfolded] = useState(false);
  const { folded, more } = cardFacts(card, open ? state : null);
  return folded.length ? (
    <>
      <More
        left
        expanded={unfolded}
        onPress={() => {
          feel.toggle();
          setUnfolded(!unfolded);
        }}
      >
        {more}
      </More>
      {unfolded ? <Facts facts={folded} /> : null}
    </>
  ) : null;
}
