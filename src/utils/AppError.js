/** An expected error with an error code, an HTTP status and optional per-field messages. */
export class AppError extends Error {
  constructor(code, status, message, fields = {}) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.fields = fields;
  }
}
