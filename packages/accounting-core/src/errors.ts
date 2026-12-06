export class AccountingValidationError extends Error {
  readonly code: string;

  constructor(message: string, code = 'ACCOUNTING_VALIDATION_ERROR') {
    super(message);
    this.name = 'AccountingValidationError';
    this.code = code;
  }
}
