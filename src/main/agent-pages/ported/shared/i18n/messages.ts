// The words the copied browser rules take from Infinitary's message catalog
// (MIT, see ../../LICENSE; src/shared/i18n/messages/en at commit 205dcebba),
// under the catalog's own names. English only, and in Pomade's words.

type Site = { site: string };
type Count = { count: number; number: string };

export const cardBrowserAddressListener = ({ site }: Site): string =>
  `Pomade did not open ${site}: that is where a server listens. Type localhost and its port instead.`;
export const cardBrowserAddressNoHttps = ({ site }: Site): string =>
  `${site} did not answer over https. Over plain http, anyone on the network between can read or change the page.`;
export const cardBrowserAddressPrivate = ({ site }: Site): string =>
  `Pomade did not open ${site}, an address on a private network. An agent's browser reaches a private site only by its name, once you allow that name.`;
export const cardBrowserAddressWords = (): string =>
  "Type a web address, such as example.com or localhost:5173.";

export const cardBrowserBlockedInsecure = ({ site }: Site): string =>
  `Pomade blocked ${site}: agents' browsers open websites over https only.`;
export const cardBrowserBlockedInsecureHeld = ({ site }: Site): string =>
  `Pomade blocked ${site}, a website over plain http, which anyone on the network between can read or change.`;
export const cardBrowserBlockedLocal = ({ site }: Site): string =>
  `Pomade blocked ${site}, a program on this Mac that the agent has not opened.`;
export const cardBrowserBlockedLocalHeld = ({ site }: Site): string =>
  `Pomade blocked ${site}, a program on this Mac. Return control, and the agent can let the page reach it.`;
export const cardBrowserBlockedPrivate = ({ site }: Site): string =>
  `Pomade blocked ${site}, an address on a private network. An agent's browser reaches a private site only by its name, once you allow that name.`;

export const cardBrowserDialogFirst = (): string => "Answer the page's dialog first.";
export const cardBrowserDialogGone = (): string => "The page no longer shows that dialog.";

export const cardBrowserFullOpen = ({ count, number }: Count): string =>
  count === 1
    ? "One agent's browser is already open on this Mac. Stop it, then open this again."
    : `${number} agents' browsers are already open on this Mac. Stop one, then open this again.`;

export const cardBrowserGoogleRefused = (): string =>
  "Google refuses sign-in in browsers built into apps. Look for another way to sign in to the site.";
export const cardBrowserGoogleRefusedHeld = (): string =>
  "Google refuses sign-in in browsers built into apps. Sign in to the site another way, or return control without it.";

export const cardBrowserQuitLead = (): string => "This browser stopped when Pomade quit.";
export const cardBrowserUnansweredAsked = ({ site }: Site): string =>
  `Nothing answers at ${site}, so its agent was asked to start it again. The page shows here once it answers.`;
export const cardBrowserUnansweredWorking = ({ site }: Site): string =>
  `Nothing answers at ${site}, and its agent is working now. The page shows here once it answers.`;

export const taskBrowserDriverCaptain = (): string => "you have control";
export const taskBrowserDriverCrewmate = (): string => "the agent is driving";
export const taskBrowserDriverNobody = (): string => "nobody is driving";
export const taskBrowserDriverTaking = (): string => "you are taking control";
export const taskBrowserDriverWaiting = (): string => "paused for your help";

export const taskBrowserStoppedCaptain = (): string => "you stopped it";
export const taskBrowserStoppedCrewmate = (): string => "the agent closed it";
export const taskBrowserStoppedGone = (): string => "its page stopped working";
export const taskBrowserStoppedIdle = (): string => "stopped after 30 minutes unused";
export const taskBrowserStoppedQuit = (): string => "stopped when Pomade quit";
export const taskBrowserStoppedTaskClosed = (): string => "stopped when the task closed";
