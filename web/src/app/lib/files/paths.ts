export const within = (path: string, top: string) => path === top || path.startsWith(`${top}/`);
export const movedPath = (path: string, from: string, to: string) =>
  within(path, from) ? to + path.slice(from.length) : path;
