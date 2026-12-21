import { Routes } from 'discord.js';
import { buildCommandPayloads } from './commandHandler.js';

export async function deployCommands({ rest, clientId, commands, devGuildId = null }) {
  const body = buildCommandPayloads(commands);
  const route = devGuildId
    ? Routes.applicationGuildCommands(clientId, devGuildId)
    : Routes.applicationCommands(clientId);
  await rest.put(route, { body });
  return body.length;
}
