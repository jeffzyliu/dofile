const args = process.argv.slice(2);
export const arg = <T>(name: string, fallback: T): string | T =>
  args.includes(name) ? args[args.indexOf(name) + 1] : fallback;
export const hasFlag = (name: string) => args.includes(name);
