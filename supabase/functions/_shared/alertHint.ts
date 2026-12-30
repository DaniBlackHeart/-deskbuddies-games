// One plain-words hint for a failure alert, chosen from Discord's error codes (as stored by sendDiscordMessage).
// Pure function, so it can be tested without Discord.
export function channelHint(codes: string[]): string {
  const has = (c: string) => codes.includes(c);
  if (has("http_404")) return "The channel id may be wrong, or the channel was deleted.";
  if (has("http_403")) return "Check that Debbie can View Channel, Send Messages and Embed Links there.";
  if (has("no_channel")) return "No channel is set for it in the settings.";
  if (has("network")) return "Discord could not be reached. It will not retry on its own after 5 tries.";
  return "Check the channel settings and Debbie's permission in the log channels.";
}
