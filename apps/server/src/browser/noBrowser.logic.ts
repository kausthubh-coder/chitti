export const noBrowser = (why: string) =>
  `Your Chrome is open, but Chitti can't connect to it, so nothing ran (${why}). Chitti logged the failure. Try once more, then report it and stop.`;

export const whyNoBrowser = (text: string) =>
  /^Your Chrome is open, but Chitti can't connect to it, so nothing ran \((.*?)\)\. /.exec(text)?.[1]?.slice(0, 200) ??
  null;
