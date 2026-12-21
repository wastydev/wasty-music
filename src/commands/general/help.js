import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { respond } from '../../core/respond.js';
import { text } from '../../ui/text.js';
import { buildHelpEmbed } from '../../ui/views.js';

const data = new SlashCommandBuilder()
  .setName('help')
  .setDescription(text.commands.help)
  .setContexts(InteractionContextType.Guild);

export default {
  data,
  category: 'general',
  async execute(interaction, ctx) {
    const t = ctx.text ?? text;
    const embed = buildHelpEmbed({ commands: ctx.commands, text: t });
    await respond(interaction, { embeds: [embed] });
  },
};
