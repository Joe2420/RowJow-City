/**
 * Who the channel is for and how it sounds (joe, 30 Dec 2026: "Lets include them", from a post on running a faceless
 * channel with AI: one identity page, one series that can run for 50 episodes). Every writer of the channel reads it:
 * the topic picker, the script writer and the post texts. Change it here; it is not public text.
 */
export const CHANNEL = {
  audience: "people from 16 to 35 who spend long days on screens and want small fixes for everyday habits they can try today: sleep, mornings, focus, eyes, phone, moving, drinking water",
  tone: ["warm", "playful", "sharp"],
  avoid: "preachy or lecturing, medical advice, hustle-guru hype, shaming the viewer",
  series: {
    name: "One Tiny Fix",
    format: "every episode is one everyday problem nearly everyone knows, why it happens in plain words, and one tiny fix that takes under a minute and can be tried today",
  },
};

export const IDENTITY = `The channel is for ${CHANNEL.audience}. Its tone is ${CHANNEL.tone.join(", ")}; never ${CHANNEL.avoid}.
Every video is an episode of the series "${CHANNEL.series.name}": ${CHANNEL.series.format}.`;
