import { TOKENS, type Tokens } from "@chitti/core/tokens.gen";
import { createContext, useContext } from "react";
import { type TextStyle, useColorScheme } from "react-native";

export type ThemeChoice = "light" | "dark" | "system";

export const FONTS = {
  regular: "Figtree_400Regular",
  medium: "Figtree_500Medium",
  semibold: "Figtree_600SemiBold",
  bold: "Figtree_700Bold",
};

export const MSG_FONTS = {
  regular: "Inter_400Regular",
  medium: "Inter_500Medium",
  semibold: "Inter_600SemiBold",
};

export const TYPE = {
  body: { fontFamily: FONTS.regular, fontSize: 16, lineHeight: 23 },
  msg: { fontFamily: MSG_FONTS.regular, fontSize: 17, lineHeight: 22, letterSpacing: -0.19, includeFontPadding: false },
  msgMeta: { fontFamily: MSG_FONTS.regular, fontSize: 13, lineHeight: 18, includeFontPadding: false },
  label: { fontFamily: FONTS.medium, fontSize: 16, lineHeight: 22 },
  meta: { fontFamily: FONTS.regular, fontSize: 13, lineHeight: 18 },
  cap: { fontFamily: FONTS.medium, fontSize: 13, lineHeight: 18 },
  sub: { fontFamily: FONTS.semibold, fontSize: 17, lineHeight: 22 },
  title: { fontFamily: FONTS.semibold, fontSize: 22, lineHeight: 28, letterSpacing: -0.3 },
  head: { fontFamily: FONTS.semibold, fontSize: 28, lineHeight: 34, letterSpacing: -0.5 },
  large: { fontFamily: FONTS.bold, fontSize: 32, lineHeight: 38, letterSpacing: -0.6 },
  big: { fontFamily: FONTS.semibold, fontSize: 34, lineHeight: 38, letterSpacing: -1 },
} satisfies Record<string, TextStyle>;

export type Theme = { c: Tokens; dark: boolean };

export const ThemeChoiceContext = createContext<{ choice: ThemeChoice; setChoice: (c: ThemeChoice) => void }>({
  choice: "light",
  setChoice: () => {},
});

export const GlassContext = createContext<{ bubbles: boolean; setBubbles: (on: boolean) => void }>({
  bubbles: false,
  setBubbles: () => {},
});

export function useBubbles() {
  return useContext(GlassContext).bubbles;
}

export const CardSurface = createContext(false);

export const CardInset = createContext(false);

const CARD_TOKENS = {
  light: { ...TOKENS.light, bubble: TOKENS.light.bubble2, bubble2: TOKENS.light.bubble },
  dark: { ...TOKENS.dark, bubble: TOKENS.dark.bubble2, bubble2: TOKENS.dark.bubble },
};

export function useTheme(): Theme {
  const system = useColorScheme();
  const { choice } = useContext(ThemeChoiceContext);
  const inCard = useContext(CardSurface);
  const dark = choice === "system" ? system === "dark" : choice === "dark";
  const tokens = inCard ? CARD_TOKENS : TOKENS;
  return { c: dark ? tokens.dark : tokens.light, dark };
}

export const BOT_COLORS = ["blue", "teal", "orange", "purple", "green", "pink", "olive"] as const;
