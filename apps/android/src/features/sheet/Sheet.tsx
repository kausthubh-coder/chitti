import { router } from "expo-router";
import type { ReactNode } from "react";
import { KeyboardAvoidingView, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../../lib/theme";

export function Sheet({ children, top = false }: { children: ReactNode; top?: boolean }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, justifyContent: top ? "flex-start" : "flex-end" }}>
      <Pressable
        style={{ position: "absolute", inset: 0, backgroundColor: c.scrim }}
        onPress={() => router.back()}
        accessibilityLabel="Close"
      />
      <View
        style={{
          backgroundColor: c.field,
          borderRadius: 28,
          borderBottomLeftRadius: top ? 28 : 0,
          borderBottomRightRadius: top ? 28 : 0,
          marginTop: top ? insets.top + 12 : 0,
          marginHorizontal: top ? 12 : 0,
          maxHeight: "86%",
          paddingBottom: top ? 8 : insets.bottom + 16,
          overflow: "hidden",
        }}
      >
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: top ? 0 : 24, gap: 18 }}>
          {top ? null : (
            <View
              style={{
                alignSelf: "center",
                width: 36,
                height: 4,
                borderRadius: 2,
                backgroundColor: c.line2,
                marginTop: -12,
              }}
            />
          )}
          {children}
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  );
}
