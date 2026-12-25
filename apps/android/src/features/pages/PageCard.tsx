import type { ChatItemOf } from "@chitti/core/protocol";
import { router } from "expo-router";
import { LayoutPanelTop } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { feel } from "../../lib/haptics";
import { useFromChitti } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { T } from "../../ui/kit";
import { PagePreview } from "./LiveWeb";

export const openPage = (pageId: string) => router.push({ pathname: "/live/[id]", params: { id: pageId } });

export function PageCard({ item }: { item: ChatItemOf<"page"> }) {
  const { c } = useTheme();
  const page = useFromChitti(({ state }) => state.pages?.[item.pageId]);
  if (!page)
    return (
      <T v="meta" color={c.ink3} style={{ alignSelf: "center", textAlign: "center", paddingVertical: 6 }}>
        The page “{item.title}” was removed.
      </T>
    );
  return (
    <Pressable
      onPress={() => {
        feel.toggle();
        openPage(page.id);
      }}
      accessibilityRole="button"
      accessibilityLabel={`Open ${page.title}, page`}
      style={({ pressed }) => ({
        width: "100%",
        maxWidth: 380,
        marginTop: 10,
        borderRadius: 18,
        borderWidth: 1,
        borderColor: c.line,
        overflow: "hidden",
        backgroundColor: c.card,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <View style={{ height: 176, overflow: "hidden" }}>
        <PagePreview key={page.version} pageId={page.id} />
      </View>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          paddingHorizontal: 14,
          paddingTop: 10,
          paddingBottom: 12,
          borderTopWidth: 1,
          borderTopColor: c.line,
        }}
      >
        <LayoutPanelTop size={20} color={c.ink3} strokeWidth={1.75} />
        <View style={{ flex: 1 }}>
          <T v="label" lines={1}>
            {page.title}
          </T>
          <T v="meta" color={c.ink3}>
            Page
          </T>
        </View>
      </View>
    </Pressable>
  );
}
