import { Search } from "lucide-react-native";
import { TextInput, View } from "react-native";
import { TYPE, useTheme } from "../lib/theme";
import { useFloat } from "./kit";

export function SearchBox({
  label,
  placeholder = label,
  query,
  onQuery,
}: {
  label: string;
  placeholder?: string;
  query: string;
  onQuery: (query: string) => void;
}) {
  const { c } = useTheme();
  const float = useFloat();
  return (
    <View
      style={[
        {
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          minHeight: 44,
          paddingHorizontal: 16,
          borderRadius: 22,
          backgroundColor: c.field,
        },
        float,
      ]}
    >
      <Search size={18} color={c.ink3} strokeWidth={2} />
      <TextInput
        value={query}
        onChangeText={onQuery}
        placeholder={placeholder}
        placeholderTextColor={c.ink3}
        cursorColor={c.ink}
        selectionHandleColor={c.ink}
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        style={[TYPE.body, { flex: 1, color: c.ink, paddingVertical: 8 }]}
      />
    </View>
  );
}
