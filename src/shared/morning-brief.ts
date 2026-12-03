export const scheduleDefaultKeys = ['first-brief', 'morning-brief'] as const;
export type ScheduleDefaultKey = (typeof scheduleDefaultKeys)[number];

export const morningBriefCron = '0 8 * * *';

export const firstBrief = {
  title: 'Your first morning brief',
  prompt:
    "Give me a short morning brief from my connected apps, the way a sharp chief of staff would: tell me only what I would regret missing. Look at what came in since yesterday morning, and at older threads only when someone is still waiting on me or a deadline is near. A point earns its place only if a person is waiting on my answer, or missing it soon would cost me money, access or a deadline. Automated notices, such as bot updates, CI results, security alerts, receipts and newsletters, count only when they need me to act and would cost me if missed. Before you include anything, look for a newer message about it, such as my reply or a paid, merged, closed or cancelled notice, and leave it out if it's done. Put the one that matters most first: a person waiting on me comes before an automated notice, and the nearer deadline comes first. Then at most two more, and one is fine. Write each point as one or two short sentences: what it is and what I should do, with the deadline in bold. Say why it matters only when that isn't obvious, and when it's a decision, suggest the answer. Make the few key words a link to the place where I can act on it; never add a separate \"open\" link or link a whole sentence. Re-check the source before you state a date or status. Don't open with a summary of my day, a list of the apps you checked or a count of what you left out, and don't add caveats about what you couldn't verify; name an app only if you couldn't read it. If nothing needs me, say so in one line. Never act for me. This is a one-time brief. End with one short question offering to send me this brief every morning at 8:00.",
};
