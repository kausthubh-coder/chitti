import type { Ref } from "react";
import { TextInput, type TextInputProps } from "react-native";
import { FONTS, useTheme } from "../../lib/theme";

export function NameField({ input, ...props }: { input?: Ref<TextInput> } & TextInputProps) {
  const { c } = useTheme();
  return (
    <TextInput
      ref={input}
      accessibilityLabel="Name"
      autoCorrect={false}
      returnKeyType="done"
      placeholderTextColor={c.ink3}
      cursorColor={c.ink}
      selectionHandleColor={c.ink}
      {...props}
      style={{
        alignSelf: "stretch",
        minHeight: 52,
        marginTop: 14,
        padding: 0,
        color: c.ink,
        textAlign: "center",
        fontFamily: FONTS.bold,
        fontSize: 30,
        letterSpacing: -0.66,
      }}
    />
  );
}
