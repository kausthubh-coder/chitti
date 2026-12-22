export type Pictures<T> = { under?: T; top: T; drawn: boolean };

export const firstPicture = <T>(top: T): Pictures<T> => ({ top, drawn: false });

export function withNewest<T>(pictures: Pictures<T>, newest: T): Pictures<T> {
  if (!pictures.drawn || pictures.top === newest) return pictures;
  return { under: pictures.top, top: newest, drawn: false };
}

export function onceDrawn<T>(pictures: Pictures<T>, picture: T): Pictures<T> {
  return pictures.top === picture ? { top: picture, drawn: true } : pictures;
}
