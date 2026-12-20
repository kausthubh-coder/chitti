import { Images } from "lucide-react";
import { useEffect, useState } from "react";
import { Bubble } from "../../ui/bubbles";
import { ImageViewer } from "./ImageViewer";
import { localImage, type PageImage } from "./pageImages.logic";

function readImages(botId: string, page: URL, html: string): PageImage[] {
  const template = document.createElement("template");
  template.innerHTML = html;
  const source = template.content;
  for (const node of source.querySelectorAll("script, style, noscript, [hidden]")) node.remove();
  const base = URL.parse(source.querySelector("base[href]")?.getAttribute("href") ?? "", page);
  if (!base) return [];
  const images: PageImage[] = [];
  for (const img of source.querySelectorAll("img[src]")) {
    const src = localImage(botId, page, img.getAttribute("src")!.trim(), base);
    if (!src) continue;
    const figure = img.closest("figure");
    const caption =
      figure?.querySelector(":scope > figcaption")?.textContent?.trim() || img.getAttribute("title")?.trim();
    images.push({ src, alt: img.getAttribute("alt") ?? "", caption });
  }
  return images;
}

export function PageImages({ botId, src }: { botId: string; src: string }) {
  const [open, setOpen] = useState(false);
  const [images, setImages] = useState<PageImage[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!open || images) return;
    const request = new AbortController();
    const page = new URL(src, location.origin);
    setFailed(false);
    fetch(page, { signal: request.signal, mode: "same-origin", redirect: "error" })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const html = await response.text();
        if (!request.signal.aborted) setImages(readImages(botId, page, html));
      })
      .catch(() => {
        if (!request.signal.aborted) setFailed(true);
      });
    return () => request.abort();
  }, [open, images, botId, src]);
  return (
    <>
      <Bubble
        type="button"
        className="btn press page-images"
        aria-label="View page images"
        title="View page images"
        aria-haspopup="dialog"
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          setOpen(true);
        }}
      >
        <Images className="i" />
        <span>Images</span>
      </Bubble>
      {open ? (
        <ImageViewer
          images={images ?? []}
          message={
            failed ? "Couldn't read this page." : images ? "This page has no local images." : "Looking for images…"
          }
          onDismiss={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

export function InlineImage({ image, onOpen }: { image: PageImage; onOpen: (image: PageImage) => void }) {
  return (
    <button
      type="button"
      className="page-image"
      aria-label={image.alt || image.caption ? `View image · ${image.alt || image.caption}` : "View image"}
      aria-haspopup="dialog"
      onClick={(event) => {
        event.currentTarget.focus({ preventScroll: true });
        onOpen(image);
      }}
    >
      <img src={image.src} alt={image.alt} referrerPolicy="no-referrer" />
      {image.caption ? <span>{image.caption}</span> : null}
    </button>
  );
}
