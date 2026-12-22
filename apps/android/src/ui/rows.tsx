import { avatarFace } from "@chitti/core/avatar.logic";
import type { Bot, BotState } from "@chitti/core/protocol";
import { summarize } from "@chitti/core/state.logic";
import { Check, ChevronRight, ChevronsUpDown, type LucideIcon } from "lucide-react-native";
import { type ComponentProps, type ReactNode, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, TextInput, type TextInputProps, View } from "react-native";
import Animated from "react-native-reanimated";
import { feel } from "../lib/haptics";
import { FONTS, TYPE, useTheme } from "../lib/theme";
import { Avatar } from "./Avatar";
import { Brand } from "./Brand";
import { SwitchMark, T, useFloat, usePill, usePress } from "./kit";
import { ModalSheet, SHEET_SLIDE_MS } from "./Sheet";

const SquishPressable = Animated.createAnimatedComponent(Pressable);

export function Group({
  label,
  aside,
  help,
  children,
}: {
  label?: string;
  aside?: ReactNode;
  help?: ReactNode;
  children: ReactNode;
}) {
  const { c } = useTheme();
  return (
    <View>
      {label ? (
        <View
          style={{ flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 16, paddingBottom: 8 }}
        >
          <View accessibilityRole="header">
            <T v="cap" color={c.ink3}>
              {label}
            </T>
          </View>
          {aside}
        </View>
      ) : null}
      <View
        style={{ borderRadius: 20, backgroundColor: c.card, borderWidth: 1, borderColor: c.line, overflow: "hidden" }}
      >
        <View style={{ marginTop: -1 }}>{children}</View>
      </View>
      {help ? <Help>{help}</Help> : null}
    </View>
  );
}

export function Help({ children, bad = false }: { children: ReactNode; bad?: boolean }) {
  const { c } = useTheme();
  return (
    <T v="meta" color={bad ? c.bad : c.ink3} style={{ paddingHorizontal: 16, paddingTop: 8 }}>
      {children}
    </T>
  );
}

export const Problem = ({ children }: { children: ReactNode }) =>
  children ? (
    <View accessibilityLiveRegion="assertive" style={{ marginTop: -18 }}>
      <Help bad>{children}</Help>
    </View>
  ) : null;

export function Line({ inset = 16 }: { inset?: number }) {
  const { c } = useTheme();
  return (
    <View
      pointerEvents="none"
      style={{ position: "absolute", top: 0, left: inset, right: 0, height: 1, backgroundColor: c.line }}
    />
  );
}

export function Note({ children }: { children: ReactNode }) {
  const { c } = useTheme();
  return (
    <View>
      <Line />
      <T color={c.ink3} style={{ fontSize: 15, lineHeight: 21, paddingHorizontal: 16, paddingVertical: 15 }}>
        {children}
      </T>
    </View>
  );
}

export function TextButton({ title, onPress, off = false }: { title: string; onPress: () => void; off?: boolean }) {
  const { c } = useTheme();
  return (
    <Pressable onPress={onPress} disabled={off} accessibilityRole="button" hitSlop={13}>
      <T v="cap" color={off ? c.ink3 : c.ink2} style={{ textDecorationLine: "underline" }}>
        {title}
      </T>
    </Pressable>
  );
}

export type RowLook = {
  icon?: LucideIcon;
  brand?: string;
  fetchLogo?: boolean;
  bot?: BotState;
  title: string;
  sub?: ReactNode;
  bad?: string | null;
  value?: ReactNode;
};

const insetOf = ({ icon, brand, bot }: RowLook) => (brand || bot ? 62 : icon ? 50 : 16);

function RowBody({ look, danger = false }: { look: RowLook; danger?: boolean }) {
  const { c } = useTheme();
  const { icon: Icon, brand, fetchLogo, bot, title, sub, bad, value } = look;
  return (
    <>
      <Line inset={insetOf(look)} />
      {Icon ? <Icon size={20} color={c.ink2} strokeWidth={1.75} /> : null}
      {brand ? <Brand name={brand} fetchLogo={fetchLogo} /> : null}
      {bot ? <Avatar bot={bot.bot} face={avatarFace(bot, summarize(bot))} size={32} /> : null}
      <View style={{ flex: 1 }}>
        <T v="label" color={danger ? c.bad : c.ink}>
          {title}
        </T>
        {sub && typeof sub === "string" ? (
          <T v="meta" color={c.ink3}>
            {sub}
          </T>
        ) : (
          sub
        )}
        {bad ? (
          <T v="meta" color={c.bad}>
            {bad}
          </T>
        ) : null}
      </View>
      {typeof value === "string" ? (
        <T color={c.ink3} lines={1} style={{ maxWidth: "56%", fontSize: 15, lineHeight: 21 }}>
          {value}
        </T>
      ) : (
        value
      )}
    </>
  );
}

const ROW = {
  minHeight: 54,
  flexDirection: "row",
  alignItems: "center",
  gap: 14,
  paddingVertical: 9,
  paddingHorizontal: 16,
} as const;

export function Row({ end, ...look }: RowLook & { end?: ReactNode }) {
  return (
    <View style={ROW}>
      <RowBody look={look} />
      {end}
    </View>
  );
}

function PressRow({
  onPress,
  disabled = false,
  children,
  ...a11y
}: {
  onPress: () => void;
  disabled?: boolean;
  children: ReactNode;
} & Pick<
  ComponentProps<typeof Pressable>,
  "accessibilityRole" | "accessibilityLabel" | "accessibilityState" | "accessibilityValue"
>) {
  const { c } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      {...a11y}
      onPress={onPress}
      disabled={disabled}
      android_ripple={{ color: c.select }}
      style={[ROW, disabled ? { opacity: 0.5 } : null]}
    >
      {children}
    </Pressable>
  );
}

export function OpenRow({ onOpen, ...look }: RowLook & { onOpen: () => void }) {
  const { c } = useTheme();
  return (
    <PressRow onPress={onOpen}>
      <RowBody look={look} />
      <ChevronRight size={17} color={c.ink3} strokeWidth={2} style={{ marginLeft: -6, opacity: 0.7 }} />
    </PressRow>
  );
}

export function ActRow({
  onAct,
  danger,
  disabled,
  pressed,
  expanded,
  ...look
}: RowLook & { onAct: () => void; danger?: boolean; disabled?: boolean; pressed?: boolean; expanded?: boolean }) {
  const { c } = useTheme();
  return (
    <PressRow onPress={onAct} disabled={disabled} accessibilityState={{ selected: pressed, expanded, disabled }}>
      <RowBody look={look} danger={danger} />
      {pressed ? <Check size={20} color={c.ink} strokeWidth={2.5} /> : null}
    </PressRow>
  );
}

export function SwitchRow({
  on,
  onChange,
  disabled,
  name,
  ...look
}: RowLook & { on: boolean; onChange: (on: boolean) => void; disabled?: boolean; name?: string }) {
  return (
    <PressRow
      onPress={() => {
        feel.toggle();
        onChange(!on);
      }}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityLabel={name}
      accessibilityState={{ checked: on, disabled }}
    >
      <RowBody look={look} />
      <SwitchMark on={on} />
    </PressRow>
  );
}

export function PickRow({
  name,
  options,
  picked,
  onPick,
  disabled,
  ...look
}: Omit<RowLook, "value"> & {
  name: string;
  options: readonly { value: string; label: string }[];
  picked: string;
  onPick: (value: string) => void;
  disabled?: boolean;
}) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const label = options.find((o) => o.value === picked)?.label;
  if (options.length < 2) return <Row {...look} value={options[0]?.label} />;
  return (
    <>
      <PressRow
        onPress={() => setOpen(true)}
        disabled={disabled}
        accessibilityLabel={name}
        accessibilityValue={{ text: label }}
      >
        <RowBody look={{ ...look, value: label }} />
        <ChevronsUpDown size={17} color={c.ink3} strokeWidth={2} style={{ marginLeft: -8 }} />
      </PressRow>
      {open ? (
        <ModalSheet title={name} onClose={() => setOpen(false)}>
          <Group>
            {options.map((o) => (
              <ActRow
                key={o.value}
                title={o.label}
                pressed={o.value === picked}
                onAct={() => {
                  setOpen(false);
                  if (o.value !== picked) onPick(o.value);
                }}
              />
            ))}
          </Group>
        </ModalSheet>
      ) : null}
    </>
  );
}

export function Segments<V extends string>({
  label,
  options,
  picked,
  onPick,
  wide = false,
}: {
  label: string;
  options: readonly { value: V; label: string }[];
  picked: V;
  onPick: (value: V) => void;
  wide?: boolean;
}) {
  const { c, dark } = useTheme();
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
      style={{ flexDirection: "row", padding: 3, borderRadius: 12, backgroundColor: c.bubble }}
    >
      {options.map((o) => {
        const on = o.value === picked;
        return (
          <Pressable
            key={o.value}
            onPress={() => {
              feel.toggle();
              onPick(o.value);
            }}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            hitSlop={{ top: 8, bottom: 8 }}
            style={{
              paddingVertical: 7,
              paddingHorizontal: 12,
              borderRadius: 9,
              flexGrow: wide ? 1 : 0,
              flexBasis: wide ? 0 : "auto",
              alignItems: "center",
              backgroundColor: on ? (dark ? c.line2 : c.field) : "transparent",
              boxShadow: on ? "0 1px 3px rgba(0,0,0,0.12)" : undefined,
            }}
          >
            <T v="cap" color={on ? c.ink : c.ink2} style={{ fontSize: 14, lineHeight: 20 }}>
              {o.label}
            </T>
          </Pressable>
        );
      })}
    </View>
  );
}

export function DoneChip({ children }: { children: string }) {
  const { c } = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        height: 28,
        paddingHorizontal: 11,
        borderRadius: 14,
        backgroundColor: `${c.ok}29`,
      }}
    >
      <Check size={14} color={c.good} strokeWidth={2.5} />
      <T v="cap" color={c.good} style={{ fontFamily: FONTS.semibold }}>
        {children}
      </T>
    </View>
  );
}

export function Field({ label, style, autoFocus, ...input }: { label: string } & TextInputProps) {
  const { c } = useTheme();
  const box = useRef<TextInput>(null);
  useEffect(() => {
    if (!autoFocus) return;
    const slidIn = setTimeout(() => box.current?.focus(), SHEET_SLIDE_MS + 60);
    return () => clearTimeout(slidIn);
  }, [autoFocus]);
  return (
    <Pressable
      accessible={false}
      onPress={() => box.current?.focus()}
      style={{ paddingHorizontal: 16, paddingTop: 11, paddingBottom: 4 }}
    >
      <Line />
      <T v="cap" color={c.ink3}>
        {label}
      </T>
      <TextInput
        ref={box}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect={false}
        placeholderTextColor={c.ink3}
        cursorColor={c.ink}
        selectionHandleColor={c.ink}
        accessibilityLabel={label}
        {...input}
        style={[TYPE.body, { color: c.ink, minHeight: 36, paddingVertical: 4, paddingHorizontal: 0 }, style]}
      />
    </Pressable>
  );
}

export function Faces({ bots }: { bots: Bot[] }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      {bots.slice(0, 4).map((bot, i) => (
        <View key={bot.id} style={{ marginLeft: i ? -5 : 0 }}>
          <Avatar bot={bot} face="resting" size={24} />
        </View>
      ))}
      {bots.length > 4 ? (
        <T v="meta" style={{ marginLeft: 5 }}>
          +{bots.length - 4}
        </T>
      ) : null}
    </View>
  );
}

export function ItemHead({ art, title, sub, done }: { art: ReactNode; title: string; sub?: string; done?: string }) {
  const { c } = useTheme();
  return (
    <View style={{ alignItems: "center", gap: 4, paddingTop: 2, paddingHorizontal: 12 }}>
      <View style={{ marginBottom: 8 }}>{art}</View>
      <View accessibilityRole="header">
        <T style={{ fontFamily: FONTS.bold, fontSize: 26, lineHeight: 32, letterSpacing: -0.5, textAlign: "center" }}>
          {title}
        </T>
      </View>
      {sub ? (
        <T color={c.ink3} style={{ fontSize: 15, lineHeight: 21, textAlign: "center" }}>
          {sub}
        </T>
      ) : null}
      {done ? (
        <View style={{ marginTop: 8 }}>
          <DoneChip>{done}</DoneChip>
        </View>
      ) : null}
    </View>
  );
}

export function Lead({ children }: { children: ReactNode }) {
  const { c } = useTheme();
  return (
    <T color={c.ink2} style={{ marginTop: -8, paddingHorizontal: 4 }}>
      {children}
    </T>
  );
}

export function EmptyPage({ art, title, children }: { art?: ReactNode; title: string; children: string }) {
  const { c } = useTheme();
  return (
    <View style={{ alignItems: "center", gap: 8, paddingTop: 60, paddingHorizontal: 16 }}>
      {art}
      <T v="title" style={{ marginTop: 14, fontFamily: FONTS.bold, fontSize: 23, textAlign: "center" }}>
        {title}
      </T>
      <T color={c.ink2} style={{ maxWidth: 340, textAlign: "center" }}>
        {children}
      </T>
    </View>
  );
}

export function Big({
  title,
  onPress,
  look = "main",
  icon: Icon,
  disabled = false,
  busy = false,
  low = false,
}: {
  title: string;
  onPress: () => void;
  look?: "main" | "quiet" | "danger";
  icon?: LucideIcon;
  disabled?: boolean;
  busy?: boolean;
  low?: boolean;
}) {
  const { c } = useTheme();
  const float = useFloat();
  const squish = usePress();
  const off = disabled || busy;
  const color = off ? c.ink3 : look === "main" ? c.onMe : look === "danger" ? "#fff" : c.ink;
  const ground = off ? c.bubble : look === "main" ? c.me : look === "danger" ? c.decline : c.field;
  return (
    <SquishPressable
      onPress={() => {
        feel.toggle();
        onPress();
      }}
      onPressIn={squish.onPressIn}
      onPressOut={squish.onPressOut}
      disabled={off}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: off, busy }}
      style={[
        {
          flexGrow: 1,
          minHeight: low ? 48 : 54,
          paddingHorizontal: 18,
          borderRadius: 27,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 10,
          backgroundColor: ground,
        },
        look === "quiet" && !off ? float : null,
        squish.style,
      ]}
    >
      {busy ? <ActivityIndicator size="small" color={color} /> : null}
      {Icon ? <Icon size={18} color={color} strokeWidth={2} /> : null}
      <T color={color} style={{ fontFamily: FONTS.semibold, fontSize: low ? 16 : 17, textAlign: "center" }}>
        {title}
      </T>
    </SquishPressable>
  );
}

export function Small({
  title,
  onPress,
  main = false,
  disabled = false,
  label,
}: {
  title: string;
  onPress: () => void;
  main?: boolean;
  disabled?: boolean;
  label?: string;
}) {
  const { c } = useTheme();
  const pill = usePill();
  const squish = usePress();
  return (
    <SquishPressable
      onPress={() => {
        feel.toggle();
        onPress();
      }}
      onPressIn={squish.onPressIn}
      onPressOut={squish.onPressOut}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label ?? title}
      hitSlop={6}
      style={[
        {
          minHeight: 36,
          paddingHorizontal: 15,
          borderRadius: 18,
          justifyContent: "center",
        },
        main ? { backgroundColor: c.me } : pill,
        squish.style,
      ]}
    >
      <T
        color={main ? c.onMe : disabled ? c.ink3 : c.ink}
        style={{ fontFamily: FONTS.semibold, fontSize: 14, lineHeight: 20 }}
      >
        {title}
      </T>
    </SquishPressable>
  );
}

export function QuietButton({
  title,
  onPress,
  danger = false,
  disabled = false,
}: {
  title: string;
  onPress: () => void;
  danger?: boolean;
  disabled?: boolean;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      style={({ pressed }) => ({
        minHeight: 44,
        alignSelf: "center",
        justifyContent: "center",
        paddingHorizontal: 20,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <T v="label" color={danger ? c.bad : c.ink2}>
        {title}
      </T>
    </Pressable>
  );
}
