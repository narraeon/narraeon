import type { FreshContextReason } from "../../protocol/playFailure.ts";
import { RuntimeDomainError } from "../RuntimeDomainError.ts";
interface FreshContextRecovery {
  recovery: "fresh_context";
  reason?: FreshContextReason;
}

export class PlayCallChainError extends RuntimeDomainError {
  readonly code:
    "invalid_request" | "model_protocol_mismatch" | "operation_conflict";
  readonly details: FreshContextRecovery | undefined;
  constructor(
    message: string,
    code: PlayCallChainError["code"] = "invalid_request",
    details?: FreshContextRecovery,
  ) {
    super(message, {
      receipt: {
        code: code,
        commands: [
          "world.delete",
          "play.chain.revise-player",
          "play.chain.replay-generation",
          "play.chain.regenerate-narrative",
          "play.chain.start",
          "play.chain.append",
          "play.chain.cancel",
          "play.chain.accept-partial",
        ],
        ...(details === undefined ? {} : { details: { ...details } }),
      },
    });
    this.name = "PlayCallChainError";
    this.code = code;
    this.details = details;
  }

  static requiresFreshContext(
    message: string,
    reason?: FreshContextReason,
  ): PlayCallChainError {
    return new PlayCallChainError(message, "invalid_request", {
      recovery: "fresh_context",
      ...(reason === undefined ? {} : { reason }),
    });
  }
}
