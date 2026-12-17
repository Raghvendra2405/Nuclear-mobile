export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  return /^trackplayer:\/\/notification\.click\/?(?:[?#].*)?$/i.test(path) ? '/player' : path;
}
