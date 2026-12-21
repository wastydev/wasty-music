import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { respond } from '../../core/respond.js';
import { createEmbed } from '../../ui/embeds.js';
import { text } from '../../ui/text.js';
import { formatDuration } from '../../utils/format.js';

const data = new SlashCommandBuilder()
  .setName('ping')
  .setDescription(text.commands.ping)
  .setContexts(InteractionContextType.Guild);

function safeNumber(value) {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

export default {
  data,
  category: 'general',
  async execute(interaction, ctx) {
    const t = ctx.text ?? text;
    const ping = Math.max(0, Math.trunc(safeNumber(interaction.client?.ws?.ping)));
    const uptime = Math.max(0, Math.floor(safeNumber(interaction.client?.uptime)));
    await respond(interaction, {
      embeds: [
        createEmbed({
          title: t.ping.title,
          description: `${t.ping.latency(ping)}\n${t.ping.uptime(formatDuration(uptime))}`,
          color: 'primary',
        }),
      ],
    });
  },
};
