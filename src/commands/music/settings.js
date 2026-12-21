import { InteractionContextType, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { ValidationError } from '../../core/errors.js';
import { respond } from '../../core/respond.js';
import { createEmbed } from '../../ui/embeds.js';
import { text } from '../../ui/text.js';

const data = new SlashCommandBuilder()
  .setName('settings')
  .setDescription(text.commands.settings)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((sub) =>
    sub.setName('view').setDescription(text.commands.subcommands.settings.view),
  )
  .addSubcommand((sub) =>
    sub
      .setName('default-volume')
      .setDescription(text.commands.subcommands.settings['default-volume'])
      .addIntegerOption((option) =>
        option
          .setName('level')
          .setDescription(text.commands.options.level)
          .setRequired(true)
          .setMinValue(0)
          .setMaxValue(150),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName('max-bitrate')
      .setDescription(text.commands.subcommands.settings['max-bitrate'])
      .addBooleanOption((option) =>
        option.setName('enabled').setDescription(text.commands.options.enabled).setRequired(true),
      ),
  );

function settingsFields(row, t) {
  return [
    {
      name: t.admin.djRole,
      value: row?.djRoleId ? `<@&${row.djRoleId}>` : t.admin.none,
      inline: true,
    },
    {
      name: t.admin.stay247,
      value: row?.stay247 ? t.admin.enabled : t.admin.disabled,
      inline: true,
    },
    {
      name: t.admin.stayChannel,
      value: row?.stayChannelId ? `<#${row.stayChannelId}>` : t.admin.none,
      inline: true,
    },
    {
      name: t.admin.defaultVolume,
      value: t.admin.volumeValue(Number(row?.defaultVolume) || 0),
      inline: true,
    },
    {
      name: t.admin.maxBitrate,
      value: row?.maxBitrate ? t.admin.enabled : t.admin.disabled,
      inline: true,
    },
  ];
}

export default {
  data,
  category: 'music',
  userPermissions: [PermissionFlagsBits.ManageGuild],
  ephemeral: true,
  async execute(interaction, ctx) {
    const t = ctx.text ?? text;
    const subcommand = interaction.options.getSubcommand();
    if (subcommand === 'view') {
      const row = ctx.settings.get(interaction.guildId);
      await respond(interaction, {
        embeds: [
          createEmbed({
            title: t.admin.settingsView,
            fields: settingsFields(row, t),
            color: 'primary',
          }),
        ],
      });
      return;
    }
    if (subcommand === 'default-volume') {
      const level = interaction.options.getInteger('level');
      const row = ctx.settings.update(interaction.guildId, { defaultVolume: level });
      await respond(interaction, {
        embeds: [
          createEmbed({
            title: t.admin.settingsUpdated,
            fields: settingsFields(row, t),
            color: 'success',
          }),
        ],
      });
      return;
    }
    if (subcommand === 'max-bitrate') {
      const enabled = interaction.options.getBoolean('enabled');
      const row = ctx.settings.update(interaction.guildId, { maxBitrate: enabled });
      await respond(interaction, {
        embeds: [
          createEmbed({
            title: t.admin.settingsUpdated,
            fields: settingsFields(row, t),
            color: 'success',
          }),
        ],
      });
      return;
    }
    throw new ValidationError(t.errors.notFound);
  },
};
