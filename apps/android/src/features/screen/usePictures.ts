import { useState } from "react";
import { firstPicture, onceDrawn, withNewest } from "./livePage.logic";

export function usePictures<T>(newest: T, waits?: boolean) {
  const [held, setHeld] = useState(() => firstPicture(newest));
  const pictures = withNewest(held, newest, waits);
  if (pictures !== held) setHeld(pictures);
  return {
    shown: [pictures.under, pictures.top].filter((picture) => picture !== undefined),
    onDrawn: (picture: T) => setHeld((now) => onceDrawn(now, picture)),
  };
}
