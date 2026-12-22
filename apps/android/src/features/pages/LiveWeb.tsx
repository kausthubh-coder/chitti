import { FileLink, PageMessage, type PagePart } from "@chitti/core/protocol";
import { useEffect, useRef, useState } from "react";
import { Linking, View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import { fetchChitti, getServer } from "../../lib/store";
import { useTheme } from "../../lib/theme";

const DRAW_SMALL = `document.documentElement?.style.setProperty("zoom", "0.5");true;`;
const OPENABLE = /^(?:https?|mailto|tel):/i;

async function pageLink(pageId: string): Promise<string> {
  const response = await fetchChitti(`/api/pages/${pageId}/link`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-chitti": "1" },
    body: "{}",
  });
  if (!response.ok) throw new Error(`The page link failed with ${response.status}.`);
  return `${getServer().replace(/\/$/, "")}${FileLink.parse(await response.json()).url}`;
}

function usePageUrl(pageId: string, onFail?: () => void) {
  const { dark } = useTheme();
  const theme = dark ? "dark" : "light";
  const [url, setUrl] = useState<string | null>(null);
  const openedAs = useRef(theme);
  const failed = useRef(onFail);
  failed.current = onFail;
  useEffect(() => {
    let live = true;
    pageLink(pageId)
      .then((link) => live && setUrl(`${link}?theme=${openedAs.current}`))
      .catch(() => live && failed.current?.());
    return () => {
      live = false;
    };
  }, [pageId]);
  return { url, theme };
}

const tellPage = (state: Record<string, unknown>) => `window.chittiPage?.(${JSON.stringify(state)});true;`;

export function PagePreview({ pageId }: { pageId: string }) {
  const { c } = useTheme();
  const { url, theme } = usePageUrl(pageId);
  const web = useRef<WebView>(null);
  useEffect(() => web.current?.injectJavaScript(tellPage({ theme })), [theme]);
  return (
    <View pointerEvents="none" importantForAccessibility="no-hide-descendants" style={{ flex: 1 }}>
      {url ? (
        <WebView
          ref={web}
          source={{ uri: url }}
          originWhitelist={["*"]}
          onShouldStartLoadWithRequest={(request) => request.url === url}
          injectedJavaScriptBeforeContentLoaded={DRAW_SMALL}
          onLoadEnd={() => web.current?.injectJavaScript(`${DRAW_SMALL}${tellPage({ theme })}`)}
          showsVerticalScrollIndicator={false}
          style={{ flex: 1, backgroundColor: c.bg }}
        />
      ) : null}
    </View>
  );
}

export function LiveWeb({
  pageId,
  title,
  status,
  shown,
  picked,
  scroll,
  onScroll,
  onReady,
  onPick,
  onFail,
}: {
  pageId: string;
  title: string;
  status: string;
  shown: boolean;
  picked: boolean;
  scroll: () => number;
  onScroll: (y: number) => void;
  onReady: () => void;
  onPick: (part: Omit<PagePart, "pageId"> | null) => void;
  onFail: () => void;
}) {
  const { c } = useTheme();
  const { url, theme } = usePageUrl(pageId, onFail);
  const web = useRef<WebView>(null);
  const tell = (state: Record<string, unknown>) => web.current?.injectJavaScript(tellPage(state));
  useEffect(() => web.current?.injectJavaScript(tellPage({ theme, status })), [theme, status]);
  useEffect(() => {
    if (!picked) web.current?.injectJavaScript(tellPage({ clear: true }));
  }, [picked]);
  const heard = ({ nativeEvent }: WebViewMessageEvent) => {
    const { data } = PageMessage.safeParse(readJson(nativeEvent.data));
    if (data?.type === "ready") {
      tell({ theme, status, picking: true, scroll: scroll() });
      onReady();
    }
    if (data?.type === "scroll" && shown) onScroll(data.y);
    if (data?.type === "part" && shown) onPick(data.part);
  };
  return (
    <View
      pointerEvents={shown ? "auto" : "none"}
      importantForAccessibility={shown ? "auto" : "no-hide-descendants"}
      style={{ position: "absolute", inset: 0, opacity: shown ? 1 : 0 }}
    >
      {url ? (
        <WebView
          ref={web}
          source={{ uri: url }}
          accessibilityLabel={title}
          originWhitelist={["*"]}
          onShouldStartLoadWithRequest={(request) => request.url === url}
          onOpenWindow={({ nativeEvent: { targetUrl } }) => {
            if (OPENABLE.test(targetUrl)) void Linking.openURL(targetUrl).catch(() => {});
          }}
          onMessage={heard}
          onError={onFail}
          onHttpError={onFail}
          onRenderProcessGone={onFail}
          style={{ flex: 1, backgroundColor: c.bg }}
        />
      ) : null}
    </View>
  );
}

function readJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
