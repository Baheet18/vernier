export class PrecisionPoolClientError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PrecisionPoolClientError";
  }
}

/** Shown when a wallet already has the one entry this pool allows. */
export class AlreadyEnteredError extends PrecisionPoolClientError {
  readonly code = "ALREADY_ENTERED";

  constructor() {
    super("You already have an entry in this pool");
    this.name = "AlreadyEnteredError";
  }
}

export class HermesAuthError extends PrecisionPoolClientError {
  constructor() {
    super(
      "Hermes refused the request. Since 26 August 2026 every Hermes call needs a Pyth API key in the Authorization: Bearer header (PYTH_API_KEY). Get one from the Pyth Terminal.",
    );
    this.name = "HermesAuthError";
  }
}
