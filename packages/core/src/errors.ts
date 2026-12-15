export class DomainError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "DomainError";
  }
}

export class ValidationDomainError extends DomainError {
  constructor(message: string) {
    super("VALIDATION", message);
  }
}

export class NotFoundDomainError extends DomainError {
  constructor(entity: string, id: string) {
    super("NOT_FOUND", `${entity} ${id} not found`);
  }
}

export class ConflictDomainError extends DomainError {
  constructor(message: string) {
    super("CONFLICT", message);
  }
}
