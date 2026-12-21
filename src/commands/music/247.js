import { InteractionContextType, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { VoiceError } from '../../core/errors.js';
import { respond } from '../../core/respond.js';
import { createEmbed } from '../../ui/embeds.js';
import { text } from '../../ui/text.js';

const data = new SlashCommandBuilder()
  .setName('247')
  .setDescription(text.commands['247'])
  .setContexts(InteractionContextType.Guild)
  .addBooleanOption((option) =>
    option.setName('off').setDescription(text.commands.options.off).setRequired(false),
  );

export default {
  data,
  category: 'music',
  userPermissions: [PermissionFlagsBits.ManageGuild],
  ephemeral: true,
  async execute(interaction, ctx) {
    const t = ctx.text ?? text;
    const off = interaction.options.getBoolean('off') === true;
    if (off) {
      await ctx.music.set247({ guild: interaction.guild, enabled: false });
      await respond(interaction, {
        embeds: [createEmbed({ description: t.admin.stayOff, color: 'success' })],
      });
      return;
    }
    const channel = interaction.member?.voice?.channel;
    if (!channel) {
      throw new VoiceError(t.errors.notInVoice);
    }
    await ctx.music.set247({
      guild: interaction.guild,
      channelId: channel.id,
      enabled: true,
    });
    await respond(interaction, {
      embeds: [createEmbed({ description: t.admin.stayOn(channel.id), color: 'success' })],
    });
  },
};
