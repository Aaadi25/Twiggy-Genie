import { z } from 'zod';

/** Every failure has the same shape, so a person or an agent can recover from it. */
export class AppError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly hint: string,
    readonly status = 400,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }

  toJSON() {
    return { code: this.code, message: this.message, hint: this.hint, ...(this.details && { details: this.details }) };
  }
}

export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof z.ZodError) {
    const problems = err.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`);
    return new AppError('INVALID_INPUT', problems.join('; '), 'Fix the listed fields and try again.', 400);
  }
  const status = (err as { status?: unknown } | null)?.status;
  if (status === 400 || status === 413) {
    return new AppError('INVALID_BODY', 'The request body is not valid JSON or is too large.', 'Send a small JSON object.', status);
  }
  // Log the reason, never the request: it can hold passwords and tokens.
  console.error('Unexpected error:', err instanceof Error ? err.stack : err);
  return new AppError('INTERNAL_ERROR', 'Something went wrong on our side.', 'Try again in a moment.', 500);
}
