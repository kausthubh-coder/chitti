import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { Bubble } from "../../ui/bubbles";
import type { PageImage } from "./pageImages.logic";

export function showFileDialog(view: HTMLDialogElement | null) {
  if (!view) return;
  const opener = document.activeElement;
  view.showModal();
  return () => {
    view.close();
    if (opener instanceof HTMLAnchorElement && !opener.isConnected) {
      const replacement = Array.from(document.links).findLast(
        (link) => link.href === opener.href && link.textContent === opener.textContent,
      );
      replacement?.focus({ preventScroll: true });
    }
  };
}

export function ImageViewer({
  images,
  title = "Page images",
  header,
  message,
  onDismiss,
}: {
  images: PageImage[];
  title?: string;
  header?: ReactNode;
  message?: string;
  onDismiss: () => void;
}) {
  const close = useRef<HTMLButtonElement>(null);
  const description = useId();
  const [index, setIndex] = useState(0);
  const [full, setFull] = useState(false);
  const [failed, setFailed] = useState(false);
  const image = images[index];
  useLayoutEffect(() => {
    close.current?.focus({ preventScroll: true });
  }, []);
  const move = (by: number) => {
    setIndex((i) => (i + by + images.length) % images.length);
    setFull(false);
    setFailed(false);
  };
  return (
    <dialog
      ref={showFileDialog}
      className="fileview imageviewer"
      aria-label={title}
      aria-describedby={image?.caption ? description : undefined}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onDismiss();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (!full && images.length > 1 && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
          event.preventDefault();
          move(event.key === "ArrowLeft" ? -1 : 1);
        }
      }}
      onClick={(event) => {
        if (event.target instanceof Element && event.target.matches("dialog, figure, .image-stage")) onDismiss();
      }}
    >
      <div className="pvbar">
        {header ?? <b>{title}</b>}
        {header ? null : <span className="grow" />}
        {images.length > 1 ? (
          <>
            <Bubble type="button" className="btn press" onClick={() => move(-1)} aria-label="Previous image">
              <ChevronLeft className="i" />
            </Bubble>
            <span className="tnum" aria-live="polite">
              {index + 1} of {images.length}
            </span>
            <Bubble type="button" className="btn press" onClick={() => move(1)} aria-label="Next image">
              <ChevronRight className="i" />
            </Bubble>
          </>
        ) : null}
        <Bubble
          ref={close}
          type="button"
          className="btn press"
          onClick={onDismiss}
          aria-label={header ? "Close" : "Close image"}
        >
          <X className="i s" />
        </Bubble>
      </div>
      <figure>
        <div className="image-stage">
          {image && !failed ? (
            <button
              type="button"
              className={full ? "actual" : undefined}
              onClick={() => setFull((v) => !v)}
              aria-label={full ? "Fit to screen" : "Actual size"}
            >
              <img
                key={index}
                src={image.src}
                alt={image.alt}
                referrerPolicy="no-referrer"
                onError={() => setFailed(true)}
              />
            </button>
          ) : (
            <p role="status">{failed ? "This image couldn't be opened." : message}</p>
          )}
        </div>
        {image?.caption ? (
          <figcaption key={index} id={description} aria-live="polite">
            {image.caption}
          </figcaption>
        ) : null}
      </figure>
    </dialog>
  );
}
