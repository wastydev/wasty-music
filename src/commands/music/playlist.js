import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { QueueEmptyError, NotFoundError, ValidationError } from '../../core/errors.js';
import { respond } from '../../core/respond.js';
import { createEmbed } from '../../ui/embeds.js';
import { text } from '../../ui/text.js';
import { formatTrackLabel } from '../../ui/views.js';

const MAX_LIST_ROWS = 20;
const MAX_AUTOCOMPLETE = 25;

function nameOption(option, { autocomplete = false } = {}) {
  option
    .setName('name')
    .setDescription(text.commands.options.name)
    .setRequired(true)
    .setMinLength(1);
  if (autocomplete) {
    option.setAutocomplete(true);
  }
  return option;
}

const data = new SlashCommandBuilder()
  .setName('playlist')
  .setDescription(text.commands.playlist)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((sub) =>
    sub
      .setName('save')
      .setDescription(text.commands.subcommands.playlist.save)
      .addStringOption((option) => nameOption(option)),
  )
  .addSubcommand((sub) =>
    sub
      .setName('play')
      .setDescription(text.commands.subcommands.playlist.play)
      .addStringOption((option) => nameOption(option, { autocomplete: true })),
  )
  .addSubcommand((sub) =>
    sub.setName('list').setDescription(text.commands.subcommands.playlist.list),
  )
  .addSubcommand((sub) =>
    sub
      .setName('delete')
      .setDescription(text.commands.subcommands.playlist.delete)
      .addStringOption((option) => nameOption(option, { autocomplete: true })),
  );

async function handleSave(interaction, ctx, t, name) {
  const guildId = interaction.guildId;
  const snapshot = ctx.music.getSnapshot(guildId);
  const upcoming = Array.isArray(snapshot?.upcoming) ? snapshot.upcoming : [];
  const tracks = [snapshot?.current, ...upcoming].filter(Boolean);
  if (tracks.length === 0) {
    throw new QueueEmptyError(t.errors.queueEmpty);
  }
  const result = ctx.playlists.saveTracks({
    userId: interaction.user.id,
    guildId,
    name,
    tracks,
  });
  const playlist = result?.playlist ?? {};
  const truncated = Number(result?.truncated) || 0;
  const fields = [];
  if (truncated > 0) {
    fields.push({ name: t.common.info, value: t.playlist.truncated(truncated) });
  }
  await respond(interaction, {
    embeds: [
      createEmbed({
        title: t.playlist.saveTitle,
        description: t.playlist.saved(playlist.name ?? name, Number(playlist.trackCount) || 0),
        fields,
        color: truncated > 0 ? 'warning' : 'success',
      }),
    ],
  });
}

async function handlePlay(interaction, ctx, t, name) {
  const result = await ctx.music.playPlaylist({
    guild: interaction.guild,
    member: interaction.member,
    textChannelId: interaction.channelId,
    name,
  });
  const playlistName = result?.name ?? name;
  const added = Number(result?.added) || 0;
  const skipped = Number(result?.skipped) || 0;
  const failed = Number(result?.failed) || 0;
  const startedTrack = result?.startedTrack ?? null;
  const fields = [
    { name: t.playlist.added, value: String(added), inline: true },
    { name: t.playlist.skipped, value: String(skipped), inline: true },
    { name: t.playlist.failed, value: String(failed), inline: true },
  ];
  if (failed > 0) {
    fields.push({ name: t.common.info, value: t.playlist.failedWarning(failed) });
  }
  const description = startedTrack
    ? t.playlist.playStartedDescription(
        playlistName,
        formatTrackLabel(startedTrack, t.music.unknownTitle),
      )
    : t.playlist.playQueuedDescription(playlistName, added);
  await respond(interaction, {
    embeds: [
      createEmbed({
        title: startedTrack ? t.playlist.playStarted : t.playlist.playQueued,
        description,
        fields,
        color: failed > 0 || skipped > 0 ? 'warning' : 'success',
      }),
    ],
  });
}

async function handleList(interaction, ctx, t) {
  const rows = ctx.playlists.list({
    userId: interaction.user.id,
    guildId: interaction.guildId,
  });
  const list = Array.isArray(rows) ? rows : [];
  if (list.length === 0) {
    await respond(interaction, {
      embeds: [
        createEmbed({
          title: t.playlist.listTitle,
          description: t.playlist.listEmpty,
          color: 'info',
        }),
      ],
    });
    return;
  }
  const lines = list
    .slice(0, MAX_LIST_ROWS)
    .map((row) => t.playlist.listLine(row.name, Number(row.trackCount) || 0));
  await respond(interaction, {
    embeds: [
      createEmbed({
        title: t.playlist.listTitle,
        description: lines.join('\n'),
        color: 'primary',
      }),
    ],
  });
}

async function handleDelete(interaction, ctx, t, name) {
  const removed = ctx.playlists.remove({
    userId: interaction.user.id,
    guildId: interaction.guildId,
    name,
  });
  if (!removed) {
    throw new NotFoundError(t.errors.playlistNotFound);
  }
  await respond(interaction, {
    embeds: [
      createEmbed({
        title: t.playlist.deleteTitle,
        description: t.playlist.deleted(name),
        color: 'success',
      }),
    ],
  });
}

export default {
  data,
  category: 'music',
  defer: true,
  async execute(interaction, ctx) {
    const t = ctx.text ?? text;
    const subcommand = interaction.options.getSubcommand();
    if (subcommand === 'save') {
      await handleSave(interaction, ctx, t, interaction.options.getString('name'));
      return;
    }
    if (subcommand === 'play') {
      await handlePlay(interaction, ctx, t, interaction.options.getString('name'));
      return;
    }
    if (subcommand === 'list') {
      await handleList(interaction, ctx, t);
      return;
    }
    if (subcommand === 'delete') {
      await handleDelete(interaction, ctx, t, interaction.options.getString('name'));
      return;
    }
    throw new ValidationError(t.errors.notFound);
  },
  async autocomplete(interaction, ctx) {
    const focused = interaction.options.getFocused(true);
    const value =
      typeof focused === 'object' && focused !== null ? (focused.value ?? '') : (focused ?? '');
    const names = ctx.playlists.searchNames({
      userId: interaction.user.id,
      guildId: interaction.guildId,
      query: value,
      limit: MAX_AUTOCOMPLETE,
    });
    const list = Array.isArray(names) ? names : [];
    await interaction.respond(
      list.slice(0, MAX_AUTOCOMPLETE).map((name) => ({ name, value: name })),
    );
  },
};
