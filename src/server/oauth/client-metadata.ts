import { z } from "zod";
import { validateRedirectUri } from "./redirect-uri";

/**
 * Client metadata accepted by dynamic registration (RFC 7591 §2) and in
 * Client ID Metadata Documents. Unknown fields are ignored.
 */

const httpsUrl = z
  .string()
  .url()
  .max(2048)
  .refine((v) => v.startsWith("https://"), "must be an https URL");

export const TOKEN_ENDPOINT_AUTH_METHODS = [
  "none",
  "client_secret_post",
  "client_secret_basic",
] as const;

export const SUPPORTED_GRANT_TYPES = [
  "authorization_code",
  "refresh_token",
] as const;

export const ClientMetadataSchema = z.object({
  redirect_uris: z
    .array(z.string().max(2048))
    .min(1, "at least one redirect_uri is required")
    .max(20)
    .superRefine((uris, ctx) => {
      for (const uri of uris) {
        const err = validateRedirectUri(uri);
        if (err) ctx.addIssue({ code: z.ZodIssueCode.custom, message: err });
      }
    }),
  client_name: z.string().trim().min(1).max(100).optional(),
  client_uri: httpsUrl.optional(),
  logo_uri: httpsUrl.optional(),
  token_endpoint_auth_method: z.enum(TOKEN_ENDPOINT_AUTH_METHODS).optional(),
  grant_types: z.array(z.enum(SUPPORTED_GRANT_TYPES)).min(1).optional(),
  response_types: z.array(z.literal("code")).min(1).optional(),
  scope: z.string().max(1000).optional(),
  software_id: z.string().max(200).optional(),
  software_version: z.string().max(100).optional(),
});

export type ClientMetadata = z.infer<typeof ClientMetadataSchema>;

export function formatZodIssues(error: z.ZodError): string {
  return error.issues
    .map((i) => `${i.path.join(".") || "metadata"}: ${i.message}`)
    .join("; ");
}
