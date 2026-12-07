export type DomainErrorCode =
  | 'INSUFFICIENT_STOCK'
  | 'DUPLICATE_SKU'
  | 'BELOW_COST'
  | 'MANUAL_OVER_LIMIT'
  | 'FORBIDDEN'
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'UNAUTHORIZED'
  | 'LOCKED'
  | 'INTERNAL';

export class DomainError extends Error {
  public readonly code: DomainErrorCode;
  public readonly status: number;

  constructor(code: DomainErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.status = status ?? DomainError.defaultStatus(code);
  }

  private static defaultStatus(code: DomainErrorCode): number {
    switch (code) {
      case 'UNAUTHORIZED':
        return 401;
      case 'FORBIDDEN':
        return 403;
      case 'NOT_FOUND':
        return 404;
      case 'CONFLICT':
      case 'DUPLICATE_SKU':
      case 'INSUFFICIENT_STOCK':
        return 409;
      case 'LOCKED':
        return 423;
      case 'INTERNAL':
        return 500;
      case 'BELOW_COST':
      case 'MANUAL_OVER_LIMIT':
      case 'VALIDATION':
      default:
        return 400;
    }
  }
}
