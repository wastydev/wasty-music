import { InteractionContextType, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { respond } from '../../core/respond.js';
import { createEmbed } from '../../ui/embeds.js';
import { text } from '../../ui/text.js';

const data = new SlashCommandBuilder()
  .setName('dj')
  .setDescription(text.commands.dj)
  .setContexts(InteractionContextType.Guild)
  .addRoleOption((option) =>
    option.setName('role').setDescription(text.commands.options.role).setRequired(false),
  );

export default {
  data,
  category: 'music',
  userPermissions: [PermissionFlagsBits.ManageGuild],
  ephemeral: true,
  async execute(interaction, ctx) {
    const t = ctx.text ?? text;
    const role = interaction.options.getRole?.('role') ?? null;
    ctx.settings.update(interaction.guildId, { djRoleId: role?.id ?? null });
    await respond(interaction, {
      embeds: [
        createEmbed({
          description: role ? t.admin.djSet(role.id) : t.admin.djCleared,
          color: 'success',
        }),
      ],
    });
  },
};
