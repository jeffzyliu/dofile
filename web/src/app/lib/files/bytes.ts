export const fromBase64 = (base64: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

export function formatSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  // from 999.5 KB on, rounding would say "1000 KB"
  if (bytes < 999_500) return `${Math.round(bytes / 1000)} KB`;
  if (bytes < 999_500_000) return `${(bytes / 1e6).toFixed(bytes < 9_950_000 ? 1 : 0)} MB`;
  return `${(bytes / 1e9).toFixed(1)} GB`;
}

export function binarySize(n: number): string {
  const unit = (value: number, name: string) => `${value >= 10 ? Math.round(value) : Number(value.toFixed(1))} ${name}`;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return unit(n / 1024, "KB");
  if (n < 1024 ** 3) return unit(n / 1024 ** 2, "MB");
  return unit(n / 1024 ** 3, "GB");
}

export const megabytes = (bytes: number, digits: number): string => (bytes / 1e6).toFixed(digits);
