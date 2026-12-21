import { MessageFlags } from 'discord.js';
import { UserError, ValidationError, PermissionError } from '../core/errors.js';
import { respond } from '../core/respond.js';
import { createEmbed } from '../ui/embeds.js';
import { findComponent } from './componentHandler.js';
import { assertCanControl } from '../utils/permissions.js';

export { findComponent };
export { buildCommandPayloads } from './commandHandler.js';

function isAutocomplete(interaction) {
  return typeof interaction.isAutocomplete === 'function' && interaction.isAutocomplete();
}

function isChatInputCommand(interaction) {
  return typeof interaction.isChatInputCommand === 'function' && interaction.isChatInputCommand();
}

function isButton(interaction) {
  return typeof interaction.isButton === 'function' && interaction.isButton();
}

function isAnySelectMenu(interaction) {
  return typeof interaction.isAnySelectMenu === 'function' && interaction.isAnySelectMenu();
}

function isModalSubmit(interaction) {
  return typeof interaction.isModalSubmit === 'function' && interaction.isModalSubmit();
}

function isComponentInteraction(interaction) {
  return isButton(interaction) || isAnySelectMenu(interaction) || isModalSubmit(interaction);
}

function isDeferredComponentInteraction(interaction) {
  return isComponentInteraction(interaction) && Boolean(interaction.deferred);
}

async function respondEmbed(interaction, embed) {
  // Deferred component/button etkileşimlerinde hata yanıtı kartı
  // (editReply) ezmesin; ephemeral bir followUp ile bildir.
  if (isDeferredComponentInteraction(interaction) && typeof interaction.followUp === 'function') {
    await interaction.followUp({ embeds: [embed], flags: MessageFlags.Ephemeral });
    return;
  }
  const payload = { embeds: [embed] };
  if (!interaction.deferred) {
    payload.flags = MessageFlags.Ephemeral;
  }
  await respond(interaction, payload);
}

async function safeRespondEmbed(interaction, embed, logTarget) {
  try {
    await respondEmbed(interaction, embed);
  } catch (respondErr) {
    if (typeof logTarget?.warn === 'function') {
      logTarget.warn({ err: respondErr }, 'Hata yanıtı gönderilemedi');
    } else if (typeof logTarget?.error === 'function') {
      logTarget.error({ err: respondErr }, 'Hata yanıtı gönderilemedi');
    }
  }
}

async function handleAutocomplete(interaction, { commands, ctx }) {
  const command =
    typeof interaction.commandName === 'string' ? commands.get(interaction.commandName) : null;
  try {
    if (command && typeof command.autocomplete === 'function') {
      await command.autocomplete(interaction, ctx);
    } else {
      await interaction.respond([]);
    }
  } catch {
    await interaction.respond([]);
  }
}

async function handleChatInput(interaction, { commands, ctx }) {
  if (!interaction.guildId || !interaction.member) {
    throw new ValidationError(ctx.text.errors.guildOnly);
  }
  const command = commands.get(interaction.commandName);
  if (!command) {
    await respondEmbed(
      interaction,
      createEmbed({ color: 'warning', description: ctx.text.errors.notFound }),
    );
    return;
  }
  if (Array.isArray(command.userPermissions)) {
    for (const bit of command.userPermissions) {
      if (!interaction.memberPermissions?.has(bit)) {
        throw new PermissionError(ctx.text.errors.forbidden);
      }
    }
  }
  if (command.dj === true) {
    assertCanControl(interaction.member, ctx.settings.get(interaction.guildId), ctx.text);
  }
  if (command.defer === true || command.ephemeral === true) {
    await interaction.deferReply(command.ephemeral ? { flags: MessageFlags.Ephemeral } : {});
  }
  if (typeof command.execute === 'function') {
    await command.execute(interaction, ctx);
  }
}

async function handleComponent(interaction, { components, ctx }) {
  const component = findComponent(components, interaction.customId);
  if (!component) {
    await respondEmbed(
      interaction,
      createEmbed({ color: 'warning', description: ctx.text.errors.notFound }),
    );
    return;
  }
  if (typeof component.execute !== 'function') {
    throw new Error(`Bileşen execute fonksiyonu eksik: ${interaction.customId}`);
  }
  await component.execute(interaction, ctx);
}

async function routeInteraction(interaction, { commands, components, ctx }) {
  if (isAutocomplete(interaction)) {
    await handleAutocomplete(interaction, { commands, ctx });
    return;
  }
  if (isChatInputCommand(interaction)) {
    await handleChatInput(interaction, { commands, ctx });
    return;
  }
  if (isButton(interaction) || isAnySelectMenu(interaction) || isModalSubmit(interaction)) {
    await handleComponent(interaction, { components, ctx });
    return;
  }
  await respondEmbed(
    interaction,
    createEmbed({ color: 'warning', description: ctx.text.errors.notFound }),
  );
}

async function handleError(interaction, err, ctx, logger) {
  const logTarget = logger ?? ctx?.logger;
  if (err instanceof UserError) {
    await safeRespondEmbed(
      interaction,
      createEmbed({ color: 'warning', description: err.message }),
      logTarget,
    );
    return;
  }
  const commandName =
    typeof interaction.commandName === 'string' && interaction.commandName
      ? interaction.commandName
      : undefined;
  const customId =
    typeof interaction.customId === 'string' && interaction.customId
      ? interaction.customId
      : undefined;
  if (logTarget && typeof logTarget.error === 'function') {
    logTarget.error({ err, commandName, customId });
  }
  await safeRespondEmbed(
    interaction,
    createEmbed({ color: 'danger', description: ctx.text.errors.generic }),
    logTarget,
  );
}

export function createInteractionHandler({ commands, components, ctx, logger }) {
  const handle = async (interaction) => {
    try {
      await routeInteraction(interaction, { commands, components, ctx });
    } catch (err) {
      await handleError(interaction, err, ctx, logger);
    }
  };
  return handle;
}
