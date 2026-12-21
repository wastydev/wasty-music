import { EmbedBuilder } from 'discord.js';
import { BRAND } from '../config/constants.js';

export const COLORS = {
  primary: 0x5865f2,
  success: 0x57f287,
  warning: 0xfaa61a,
  danger: 0xed4245,
  info: 0x3498db,
  neutral: 0x99aab5,
};

const TITLE_MAX = 256;
const DESCRIPTION_MAX = 4096;
const FIELD_NAME_MAX = 256;
const FIELD_VALUE_MAX = 1024;
const FOOTER_MAX = 2048;
const AUTHOR_NAME_MAX = 256;
const MAX_FIELDS = 25;

function truncate(value, max) {
  const text = typeof value === 'string' ? value : String(value ?? '');
  return text.length > max ? text.slice(0, max) : text;
}

function isHttpUrl(value) {
  return typeof value === 'string' && /^https?:\/\/\S+$/i.test(value.trim());
}

function normalizeField(field) {
  if (!field || typeof field !== 'object') {
    return null;
  }
  let value = field.value;
  if (value === undefined || value === null || value === '') {
    value = '—';
  }
  if (typeof value !== 'string') {
    value = String(value);
  }
  value = truncate(value, FIELD_VALUE_MAX);
  if (value === '') {
    value = '—';
  }
  const normalized = {
    name: truncate(field.name ?? '', FIELD_NAME_MAX),
    value,
  };
  if (field.inline !== undefined) {
    normalized.inline = Boolean(field.inline);
  }
  return normalized;
}

function normalizeAuthor(author) {
  if (!author || typeof author !== 'object') {
    return null;
  }
  const name = truncate(author.name ?? '', AUTHOR_NAME_MAX);
  if (!name) {
    return null;
  }
  const normalized = { name };
  if (isHttpUrl(author.iconURL)) {
    normalized.iconURL = author.iconURL.trim();
  }
  if (isHttpUrl(author.url)) {
    normalized.url = author.url.trim();
  }
  return normalized;
}

export function createEmbed({
  title,
  url,
  description,
  fields = [],
  color = 'primary',
  footer,
  author,
  thumbnail,
  image,
  timestamp = false,
} = {}) {
  const embed = new EmbedBuilder();
  if (title !== undefined) {
    embed.setTitle(truncate(title, TITLE_MAX));
    if (isHttpUrl(url)) {
      embed.setURL(url.trim());
    }
  }
  if (description !== undefined) {
    embed.setDescription(truncate(description, DESCRIPTION_MAX));
  }
  const normalizedAuthor = normalizeAuthor(author);
  if (normalizedAuthor) {
    embed.setAuthor(normalizedAuthor);
  }
  if (isHttpUrl(thumbnail)) {
    embed.setThumbnail(thumbnail.trim());
  }
  if (isHttpUrl(image)) {
    embed.setImage(image.trim());
  }
  if (color !== undefined) {
    embed.setColor(
      typeof color === 'string' && Object.prototype.hasOwnProperty.call(COLORS, color)
        ? COLORS[color]
        : color,
    );
  }
  const footerText = truncate(footer ? `${footer} • ${BRAND}` : BRAND, FOOTER_MAX);
  embed.setFooter({ text: footerText });
  if (timestamp) {
    embed.setTimestamp();
  }
  const normalizedFields = [];
  for (const field of fields) {
    if (normalizedFields.length >= MAX_FIELDS) {
      break;
    }
    const normalized = normalizeField(field);
    if (normalized) {
      normalizedFields.push(normalized);
    }
  }
  if (normalizedFields.length > 0) {
    embed.addFields(normalizedFields);
  }
  return embed;
}
