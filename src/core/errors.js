export class UserError extends Error {
  constructor(message, code = 'USER_ERROR') {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
  }
}

export class ValidationError extends UserError {
  constructor(message) {
    super(message, 'VALIDATION');
  }
}

export class PermissionError extends UserError {
  constructor(message) {
    super(message, 'PERMISSION');
  }
}

export class VoiceError extends UserError {
  constructor(message) {
    super(message, 'VOICE');
  }
}

export class QueueEmptyError extends UserError {
  constructor(message) {
    super(message, 'QUEUE_EMPTY');
  }
}

export class NotFoundError extends UserError {
  constructor(message) {
    super(message, 'NOT_FOUND');
  }
}

export class LavalinkUnavailableError extends UserError {
  constructor(message) {
    super(message, 'LAVALINK_UNAVAILABLE');
  }
}
