import 'dotenv/config';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { REST } from 'discord.js';
import { loadConfig } from '../src/config/config.js';
import { loadCommands } from '../src/handlers/commandHandler.js';
import { deployCommands } from '../src/handlers/deployCommands.js';

const COMMANDS_DIR = fileURLToPath(new URL('../src/commands', import.meta.url));

async function main() {
  const config = loadConfig();
  const commands = await loadCommands(COMMANDS_DIR);
  const rest = new REST({ version: '10' }).setToken(config.discordToken);
  const count = await deployCommands({
    rest,
    clientId: config.clientId,
    commands,
    devGuildId: config.devGuildId,
  });
  console.log(`Komutlar deploy edildi: ${count}`);
}

const isCli = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isCli) {
  await main();
}
