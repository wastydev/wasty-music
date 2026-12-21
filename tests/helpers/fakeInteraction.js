import { MessageFlags } from 'discord.js';

const GETTER_NAMES = [
  'getString',
  'getInteger',
  'getBoolean',
  'getUser',
  'getChannel',
  'getSubcommand',
  'getFocused',
];

let seq = 0;

function hasEphemeralFlag(flags) {
  if (!flags) return false;
  if (typeof flags.has === 'function') return flags.has(MessageFlags.Ephemeral);
  return flags === MessageFlags.Ephemeral;
}

function normalizePayload(payload) {
  if (!payload || typeof payload !== 'object') return payload;
  if (!('ephemeral' in payload) && !hasEphemeralFlag(payload.flags)) return payload;
  const result = { ...payload };
  delete result.ephemeral;
  if (payload.ephemeral === true && !hasEphemeralFlag(result.flags)) {
    result.flags = MessageFlags.Ephemeral;
  }
  return result;
}

function createPermissionChecker(permissions) {
  if (typeof permissions === 'function') return permissions;
  if (Array.isArray(permissions)) return (permission) => permissions.includes(permission);
  if (permissions && typeof permissions === 'object')
    return (permission) => Boolean(permissions[permission]);
  return () => true;
}

export function makeInteraction({
  type,
  commandName = '',
  customId = '',
  userId = 'user-1',
  guildId = 'guild-1',
  member,
  guild,
  channel,
  message = { id: 'msg-1' },
  options,
  values,
  permissions,
  focused,
  replied,
  deferred,
} = {}) {
  const calls = {
    replies: [],
    edits: [],
    followUps: [],
    updates: [],
    deferredReplies: [],
    autocomplete: [],
  };
  const state = { replied: Boolean(replied), deferred: Boolean(deferred) };
  const resolvedType = type || (commandName ? 'command' : customId ? 'button' : 'command');

  const store = {};
  if (values && typeof values === 'object') {
    Object.assign(store, values);
  }
  const optionsAreGetters = Boolean(
    options &&
    typeof options === 'object' &&
    GETTER_NAMES.some((name) => typeof options[name] === 'function'),
  );
  if (options && !optionsAreGetters) {
    Object.assign(store, options);
  }
  if (focused !== undefined) {
    store.focused = focused;
  }

  function lookup(name) {
    if (Object.prototype.hasOwnProperty.call(store, name)) {
      return store[name];
    }
    for (const group of ['strings', 'integers', 'booleans', 'users', 'channels']) {
      if (store[group] && Object.prototype.hasOwnProperty.call(store[group], name)) {
        return store[group][name];
      }
    }
    return null;
  }

  function storeOptionApi() {
    return {
      getString: (name) => lookup(name),
      getInteger: (name) => lookup(name),
      getBoolean: (name) => lookup(name),
      getUser: (name) => lookup(name),
      getChannel: (name) => lookup(name),
      getSubcommand: () => store.subcommand ?? null,
      getFocused: () => store.focused ?? null,
    };
  }

  function getterOptionApi() {
    const api = { ...options };
    for (const name of GETTER_NAMES) {
      if (typeof api[name] !== 'function') {
        if (name === 'getSubcommand') {
          api[name] = () => store.subcommand ?? null;
        } else if (name === 'getFocused') {
          api[name] = () => store.focused ?? null;
        } else {
          api[name] = (optionName) => lookup(optionName);
        }
      }
    }
    return api;
  }

  const optionsApi = optionsAreGetters ? getterOptionApi() : storeOptionApi();

  const memberBase = member === null ? null : (member ?? {});
  const guildBase = guild ?? {};
  const guildView = {
    ...guildBase,
    members: {
      ...(guildBase.members ?? {}),
      me: guildBase.members?.me ?? { id: 'bot-user' },
    },
  };

  const permissionChecker = createPermissionChecker(permissions);

  const interaction = {
    id: `interaction-${++seq}`,
    commandName,
    customId,
    guildId,
    channelId: channel?.id ?? 'chan-1',
    user: { id: userId },
    client: { ws: { ping: 0 }, uptime: 0 },
    member: memberBase,
    guild: guildView,
    message,
    values: Array.isArray(values) ? values : undefined,
    options: optionsApi,
    memberPermissions: { has: permissionChecker },
    get replied() {
      return state.replied;
    },
    set replied(value) {
      state.replied = Boolean(value);
    },
    get deferred() {
      return state.deferred;
    },
    set deferred(value) {
      state.deferred = Boolean(value);
    },
    isChatInputCommand: () => resolvedType === 'command',
    isButton: () => resolvedType === 'button',
    isAnySelectMenu: () => resolvedType === 'select',
    isAutocomplete: () => resolvedType === 'autocomplete',
    isModalSubmit: () => resolvedType === 'modal',
    async reply(payload) {
      state.replied = true;
      calls.replies.push(normalizePayload(payload));
      return { id: 'reply-1' };
    },
    async editReply(payload) {
      calls.edits.push(normalizePayload(payload));
      return { id: 'edit-1' };
    },
    async followUp(payload) {
      calls.followUps.push(normalizePayload(payload));
      return { id: 'followup-1' };
    },
    async deferReply(payload) {
      state.deferred = true;
      calls.deferredReplies.push(normalizePayload(payload));
      return { id: 'defer-1' };
    },
    async deferUpdate(payload) {
      state.deferred = true;
      calls.updates.push(normalizePayload(payload));
      return { id: 'defer-update-1' };
    },
    async update(payload) {
      state.replied = true;
      calls.updates.push(normalizePayload(payload));
      return { id: 'update-1' };
    },
    async respond(payload) {
      calls.autocomplete.push(normalizePayload(payload));
    },
  };

  return {
    interaction,
    replies: calls.replies,
    edits: calls.edits,
    followUps: calls.followUps,
    updates: calls.updates,
    deferredReplies: calls.deferredReplies,
    autocomplete: calls.autocomplete,
  };
}
