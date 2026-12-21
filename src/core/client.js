import { Client, GatewayIntentBits } from 'discord.js';

export const CLIENT_INTENTS = GatewayIntentBits.Guilds | GatewayIntentBits.GuildVoiceStates;

export function createDiscordClient() {
  return new Client({ intents: CLIENT_INTENTS });
}
