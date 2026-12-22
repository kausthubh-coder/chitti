import { watch } from "./screenStore";
import { useBrowserStream } from "./useBrowserStream";
import { useSnapshot } from "./useSnapshot";

export function LivePicture({
  botId,
  screen,
  itemId,
  name,
}: {
  botId: string;
  screen: "tab" | "desktop";
  itemId: string;
  name: string;
}) {
  const browser = useBrowserStream(botId, itemId, 640, screen === "tab");
  const mac = useSnapshot(1500, screen === "desktop");
  const src = screen === "desktop" ? mac.src : browser.frame && `data:image/jpeg;base64,${browser.frame.data}`;
  return (
    <button
      type="button"
      className="cshot"
      aria-label={`See ${name}'s screen`}
      onClick={() => watch(botId, screen, itemId)}
      ref={(el) => {
        browser.ref.current = el;
        mac.ref.current = el;
      }}
    >
      {src ? (
        <img src={src} alt={`${name}'s screen right now`} />
      ) : (
        <span>
          {mac.failed ? "Can't show the screen right now" : screen === "tab" ? browser.message : "Connecting"}
        </span>
      )}
    </button>
  );
}
