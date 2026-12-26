type NavigatorFacts = Pick<Navigator, "userAgent" | "maxTouchPoints"> & {
  userAgentData?: { mobile?: boolean };
  deviceMemory?: number;
};

interface Cap {
  mib: number; // 0: no cap
  why: string;
}

// Above the restored heap (130 MB) and below where an iPhone died (1.1 GB). The heap is 3.5 to 6 times the data, as
// generate and replace copy a column, so this holds about 150 to 250 MB of data.
export const PHONE_CAP_MIB = 750;

export interface DeviceFacts {
  userAgent: string;
  maxTouchPoints: number;
  // these two in Chromium only; deviceMemory is in GB, and at most 8
  mobile?: boolean;
  deviceMemory?: number;
}

export const factsOf = (nav: NavigatorFacts): DeviceFacts => ({
  userAgent: nav.userAgent,
  maxTouchPoints: nav.maxTouchPoints,
  mobile: nav.userAgentData?.mobile,
  deviceMemory: nav.deviceMemory,
});

// by device, not by layout width: a narrow desktop window has the memory of its machine
export function chooseCap({ userAgent, maxTouchPoints, mobile, deviceMemory }: DeviceFacts, flag: string | null): Cap {
  let ignored = "";
  if (flag !== null) {
    if (/^\d+$/.test(flag)) return { mib: Number(flag), why: `?memcap=${flag}` };
    ignored = ` (?memcap=${flag} ignored: it must be a number of MB, 0 for none)`;
  }

  // an iPad says Macintosh when it asks for the desktop site, but a Mac has no touch screen
  const ios = /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
  if (ios) return { mib: PHONE_CAP_MIB, why: `iOS or iPadOS${ignored}` };
  if (mobile === true) return { mib: PHONE_CAP_MIB, why: `a mobile browser (userAgentData.mobile)${ignored}` };
  if (deviceMemory !== undefined && deviceMemory <= 4)
    return { mib: PHONE_CAP_MIB, why: `deviceMemory ${deviceMemory} GB (4 or less)${ignored}` };
  return { mib: 0, why: `not iOS, not a mobile browser, deviceMemory ${deviceMemory ?? "n/a"}${ignored}` };
}

export const capLine = ({ mib, why }: Cap): string =>
  `[dofile] engine memory cap: ${mib ? `${mib} MB` : "none (the browser's own limit)"}, ${why}`;

export const MIB = 1024 * 1024;
