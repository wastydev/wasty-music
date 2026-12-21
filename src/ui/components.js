import { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } from 'discord.js';
import { FILTER_NAMES } from '../services/filterService.js';
import { text } from './text.js';

/**
 * Now playing kartına ait 5 buton üretir.
 * @param {{ paused?: boolean, loop?: string, disabled?: boolean }} options
 * @returns {ActionRowBuilder}
 */
export function nowPlayingButtons({ paused, loop, disabled = false } = {}) {
  const loopMode = loop === 'track' || loop === 'queue' ? loop : null;
  const loopLabel = loopMode ? text.components.loopModes[loopMode] : text.components.loop;
  const loopStyle = loopMode ? ButtonStyle.Primary : ButtonStyle.Secondary;
  const components = [
    new ButtonBuilder()
      .setCustomId('music:toggle')
      .setLabel(paused ? text.components.resume : text.components.pause)
      .setStyle(paused ? ButtonStyle.Secondary : ButtonStyle.Primary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('music:skip')
      .setLabel(text.components.skip)
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('music:stop')
      .setLabel(text.components.stop)
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('music:loop')
      .setLabel(loopLabel)
      .setStyle(loopStyle)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('music:shuffle')
      .setLabel(text.components.shuffle)
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled),
  ];
  return new ActionRowBuilder({ components });
}

/**
 * Now playing kartının ikinci satırı: ses -10/+10 ve favori butonu.
 * @param {{ disabled?: boolean }} options
 * @returns {ActionRowBuilder}
 */
export function nowPlayingExtraButtons({ disabled = false } = {}) {
  const components = [
    new ButtonBuilder()
      .setCustomId('music:vol:down')
      .setLabel(text.components.volumeDown)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('music:vol:up')
      .setLabel(text.components.volumeUp)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('music:fav')
      .setLabel(text.components.favorite)
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled),
  ];
  return new ActionRowBuilder({ components });
}

/**
 * Now playing kartının filtre seçici satırı.
 * @param {{ filter?: string, disabled?: boolean }} options
 * @returns {ActionRowBuilder}
 */
export function nowPlayingFilterSelect({ filter = 'off', disabled = false } = {}) {
  const options = FILTER_NAMES.map((name) => {
    const option = { label: text.music.filterLabels[name] ?? name, value: name };
    if (name === filter) {
      option.default = true;
    }
    return option;
  });
  const select = new StringSelectMenuBuilder()
    .setCustomId('music:filter')
    .setPlaceholder(text.components.filterPlaceholder)
    .setDisabled(disabled)
    .addOptions(options);
  return new ActionRowBuilder({ components: [select] });
}

/**
 * Now playing kartının tüm satırları: ana butonlar, ek butonlar, filtre seçici.
 * @param {{ paused?: boolean, loop?: string, filter?: string, disabled?: boolean }} options
 * @returns {ActionRowBuilder[]}
 */
export function nowPlayingComponents({ paused, loop, filter, disabled = false } = {}) {
  return [
    nowPlayingButtons({ paused, loop, disabled }),
    nowPlayingExtraButtons({ disabled }),
    nowPlayingFilterSelect({ filter, disabled }),
  ];
}

function toInt(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.trunc(numeric) : 1;
}

/**
 * Kuyruk sayacı butonları: İlk / Önceki / Yenile / Sonraki / Son.
 * @param {number} page
 * @param {number} totalPages
 * @returns {ActionRowBuilder}
 */
export function queuePagerButtons(page, totalPages) {
  const total = Math.max(1, toInt(totalPages));
  const current = Math.min(total, Math.max(1, toInt(page)));
  const atStart = current <= 1 || total <= 1;
  const atEnd = current >= total || total <= 1;
  const components = [
    new ButtonBuilder()
      .setCustomId('queue:first:1')
      .setLabel(text.components.first)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(atStart),
    new ButtonBuilder()
      .setCustomId(`queue:prev:${current - 1}`)
      .setLabel(text.components.prev)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(atStart),
    new ButtonBuilder()
      .setCustomId(`queue:refresh:${current}`)
      .setLabel(text.components.refresh)
      .setStyle(ButtonStyle.Primary)
      .setDisabled(false),
    new ButtonBuilder()
      .setCustomId(`queue:next:${current + 1}`)
      .setLabel(text.components.next)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(atEnd),
    new ButtonBuilder()
      .setCustomId(`queue:last:${total}`)
      .setLabel(text.components.last)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(atEnd),
  ];
  return new ActionRowBuilder({ components });
}
