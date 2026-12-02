import { ForbiddenError } from "@/lib/rbac/authorize";
import type { TPrisma } from "@/server/db";
import {
  type StakeholderDeps,
  StakeholderError,
} from "@/server/stakeholders/service";
import { ApiError } from "../../error";

/** REST (bearer token or session cookie) → stakeholder service deps. */
export function stakeholderDeps(args: {
  db: TPrisma;
  membership: {
    companyId: string;
    userId: string;
    user: { name: string | null };
  };
  requestIp: string;
  userAgent: string;
}): StakeholderDeps {
  return {
    db: args.db,
    actor: { type: "api-token", userId: args.membership.userId },
    companyId: args.membership.companyId,
    request: {
      requestIp: args.requestIp,
      userAgent: args.userAgent,
      actorName: args.membership.user.name ?? "An API client",
    },
  };
}

/** Maps service errors to REST errors (403 / 404); rethrows anything else. */
export function toApiError(error: unknown): never {
  if (error instanceof ForbiddenError) {
    throw new ApiError({
      code: "FORBIDDEN",
      message: "You are not allowed to manage stakeholders in this company",
    });
  }
  if (error instanceof StakeholderError) {
    throw new ApiError({ code: "NOT_FOUND", message: error.message });
  }
  throw error;
}
