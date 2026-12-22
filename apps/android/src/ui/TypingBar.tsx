import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Keyboard, TextInput, useWindowDimensions, View } from "react-native";
import { KeyboardStickyView, useFocusedInputHandler, useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { FONTS, useTheme } from "../lib/theme";

type Bar = { id: string; node: ReactNode };

const ROOM_ABOVE = 72;
const ROOM_AROUND = 16;
const LINE = 24;

let bar: Bar | null = null;
let height = 56;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const show = (next: Bar | null) => {
  bar = next;
  for (const listener of listeners) listener();
};

export const useTypingInCard = () => useSyncExternalStore(subscribe, () => bar !== null);

export function useTypingBar(node: ReactNode | null) {
  const id = useId();
  useEffect(() => {
    if (node) show({ id, node });
    else if (bar?.id === id) show(null);
  });
  useEffect(
    () => () => {
      if (bar?.id === id) show(null);
    },
    [id],
  );
}

export function TypingBar() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const shown = useSyncExternalStore(subscribe, () => bar);
  return shown ? (
    <KeyboardStickyView
      offset={{ closed: 0, opened: insets.bottom }}
      style={{ position: "absolute", left: 0, right: 0, bottom: 0 }}
    >
      <View
        onLayout={(e) => {
          height = e.nativeEvent.layout.height - insets.bottom;
        }}
        style={{
          gap: 8,
          paddingHorizontal: 16,
          paddingTop: 7,
          paddingBottom: insets.bottom + 11,
          backgroundColor: c.bg,
          borderTopWidth: 1,
          borderTopColor: c.line,
        }}
      >
        {shown.node}
      </View>
    </KeyboardStickyView>
  ) : null;
}

export const ScrollBy = createContext<(dy: number) => void>(() => {});

export function useTypingHere() {
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    if (!typing) return;
    const hidden = Keyboard.addListener("keyboardDidHide", () => {
      Keyboard.dismiss();
      setTyping(false);
    });
    return () => hidden.remove();
  }, [typing]);
  return { typing, start: () => setTyping(true) };
}

export function TypingField({
  name,
  value,
  limit,
  oneLine = false,
  address = false,
  focus = false,
  onChange,
  onTyping,
}: {
  name: string;
  value: string;
  limit: number;
  oneLine?: boolean;
  address?: boolean;
  focus?: boolean;
  onChange: (value: string) => void;
  onTyping: () => void;
}) {
  const { c } = useTheme();
  const input = useRef<TextInput>(null);
  const caret = useRef(0);
  const scrollBy = useContext(ScrollBy);
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const keyboard = useKeyboardState();
  const reveal = (to = caret.current) => {
    caret.current = to;
    if (!keyboard.isVisible || !input.current?.isFocused()) return;
    input.current.measureInWindow((_x, y, _width, tall) => {
      const line = y + Math.min(to, tall);
      const top = insets.top + ROOM_ABOVE;
      const bottom = window.height - keyboard.height - height - ROOM_AROUND;
      if (line > bottom) scrollBy(line - bottom);
      else if (line - LINE < top) scrollBy(line - LINE - top);
    });
  };
  const latest = useRef(reveal);
  latest.current = reveal;
  const moved = useCallback((to: number) => latest.current(to), []);
  useFocusedInputHandler(
    {
      onSelectionChange: ({ selection }) => {
        "worklet";
        scheduleOnRN(moved, selection.end.y);
      },
    },
    [moved],
  );
  useEffect(() => {
    if (!keyboard.isVisible) return;
    const settled = setTimeout(() => latest.current(), 60);
    return () => clearTimeout(settled);
  }, [keyboard.isVisible]);
  return (
    <TextInput
      ref={input}
      value={value}
      onChangeText={(text) => onChange(oneLine ? text.replace(/\s*\n\s*/g, " ") : text)}
      onFocus={onTyping}
      autoFocus={focus}
      multiline
      submitBehavior={oneLine ? "submit" : "newline"}
      maxLength={limit}
      autoCapitalize={address ? "none" : "sentences"}
      autoCorrect={!address}
      keyboardType={address ? "email-address" : "default"}
      accessibilityLabel={name}
      cursorColor={c.ink}
      selectionHandleColor={c.ink}
      style={{
        fontFamily: FONTS.regular,
        fontSize: 15,
        lineHeight: 21,
        marginHorizontal: -10,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 10,
        backgroundColor: c.bubble2,
        color: c.ink,
        textAlignVertical: "top",
        includeFontPadding: false,
      }}
    />
  );
}
