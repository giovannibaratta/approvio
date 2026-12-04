import {
  AuthError,
  AuthService,
  RefreshTokenCreateError,
  RefreshTokenRefreshError,
  HighPrivilegeAuthError
} from "@services"
import {CliOrganizationSelectionValidationError} from "@approvio/api"
import {ExtractLeftFromMethod} from "@utils"
import {
  CliInitiateLoginRequestValidationError,
  CliGenerateTokenRequestValidationError,
  CliRefreshTokenRequestValidationError,
  CliPrivilegedTokenExchangeRequestValidationError
} from "./cli-auth.validators"
import {
  BadRequestException,
  ConflictException,
  HttpException,
  InternalServerErrorException,
  ForbiddenException,
  Logger
} from "@nestjs/common"
import {generateErrorPayload} from "@controllers/error"
import {
  ContextualErrorHandler,
  ErrorHandler,
  accountDataErrors,
  accountNotFoundErrors,
  accountProfileErrors,
  authDataErrors,
  concurrentUpdateErrors,
  disabledFeatureErrors,
  disabledProviderErrors,
  inactiveSessionErrors,
  invalidRequestErrors,
  invalidSessionErrors,
  mapSharedContextualError,
  mapSharedError,
  missingOrganizationErrors,
  organizationAccessErrors,
  organizationNotFoundErrors,
  organizationSuspendedErrors,
  sessionDataErrors,
  unauthorizedRequestErrors,
  unexpectedErrors,
  unknownErrors
} from "@controllers/shared/error-handlers"

const errorHandlers = {
  ...accountNotFoundErrors,
  ...inactiveSessionErrors,
  ...missingOrganizationErrors,
  ...organizationAccessErrors,
  ...organizationNotFoundErrors,
  ...organizationSuspendedErrors
} satisfies Record<string, ErrorHandler>

const contextualErrorHandlers = {
  ...accountDataErrors,
  ...accountProfileErrors,
  ...authDataErrors,
  ...concurrentUpdateErrors,
  ...disabledFeatureErrors,
  ...disabledProviderErrors,
  ...invalidRequestErrors,
  ...invalidSessionErrors,
  ...sessionDataErrors,
  ...unauthorizedRequestErrors,
  ...unexpectedErrors,
  ...unknownErrors
} satisfies Record<string, ContextualErrorHandler>

export type CliAuthError =
  | AuthError
  | RefreshTokenCreateError
  | RefreshTokenRefreshError
  | HighPrivilegeAuthError
  | CliInitiateLoginRequestValidationError
  | CliGenerateTokenRequestValidationError
  | CliRefreshTokenRequestValidationError
  | CliPrivilegedTokenExchangeRequestValidationError

export type CliOrganizationSelectionError =
  ExtractLeftFromMethod<typeof AuthService, "selectCliOrganization"> | CliOrganizationSelectionValidationError

export function generateErrorResponseForCliOrganizationSelection(error: CliOrganizationSelectionError): HttpException {
  switch (error) {
    case "malformed_object":
    case "invalid_organization_id":
      return new BadRequestException(generateErrorPayload("INVALID_ORGANIZATION", "Invalid organization"))
    case "organization_mismatch":
      return new ForbiddenException(generateErrorPayload("PERMISSION_DENIED", "Organization access denied"))
    case "step_up_required":
    case "step_up_invalid":
    case "step_up_consumed":
    case "organization_owner_required":
    case "quota_exceeded":
      return new ForbiddenException(generateErrorPayload(error.toUpperCase(), "Organization selection not authorized"))
    case "invalid_reference":
    case "invitation_invalid":
      return new BadRequestException(
        generateErrorPayload(error.toUpperCase(), "Invalid organization selection request")
      )
    case "concurrent_modification_error":
      return new ConflictException(generateErrorPayload("ORGANIZATION_CONTEXT_CHANGED", "Organization context changed"))
    case "organization_context_changed":
    case "resource_already_exists":
    case "resource_in_use":
    case "invalid_transition":
    case "concurrency_error":
      return new ConflictException(generateErrorPayload(error.toUpperCase(), "Organization selection conflict"))
    case "tenant_context_required":
    case "session_invalid_id":
    case "session_invalid_account_id":
    case "user_invalid_uuid":
    case "user_invalid_organization_id":
    case "user_invalid_account_id":
    case "user_display_name_empty":
    case "user_display_name_too_long":
    case "user_org_role_invalid":
    case "user_status_invalid":
    case "user_update_before_create":
    case "user_role_assignments_invalid_format":
    case "user_duplicate_roles":
    case "user_role_organization_mismatch":
    case "user_membership_roles_invalid":
    case "role_invalid_uuid":
    case "role_name_empty":
    case "role_name_too_long":
    case "role_name_invalid_characters":
    case "role_permissions_empty":
    case "role_permission_invalid":
    case "role_invalid_scope":
    case "role_resource_id_invalid":
    case "role_resource_required_for_scope":
    case "role_resource_not_allowed_for_scope":
    case "role_assignments_empty":
    case "role_assignments_exceed_maximum":
    case "role_total_roles_exceed_maximum":
    case "role_unknown_role_name":
    case "role_scope_incompatible_with_template":
    case "role_entity_type_role_restriction":
    case "role_invalid_structure":
    case "account_malformed_object":
    case "account_invalid_uuid":
    case "account_display_name_empty":
    case "account_display_name_too_long":
    case "account_invalid_profile_email":
    case "account_invalid_status":
    case "account_update_before_create":
    case "repository_dependency_error":
    case "auth_token_generation_failed":
    case "refresh_token_invalid_organization_id":
    case "refresh_token_invalid_structure":
    case "refresh_token_invalid_id":
    case "refresh_token_invalid_token_hash":
    case "refresh_token_invalid_family_id":
    case "refresh_token_invalid_account_id":
    case "refresh_token_invalid_session_id":
    case "refresh_token_invalid_provider_id":
    case "refresh_token_invalid_agent_id":
    case "refresh_token_invalid_status":
    case "refresh_token_invalid_created_at":
    case "refresh_token_invalid_expires_at":
    case "refresh_token_expire_before_create":
    case "refresh_token_invalid_used_at":
    case "refresh_token_used_before_create":
    case "refresh_token_invalid_next_token_id":
    case "unknown_error":
    case "conflicting_isolation_level":
    case "retry_exhausted":
    case "storage_unavailable":
      Logger.error(`CLI organization selection failed: ${error}`, "CliAuthController")
      return new InternalServerErrorException(generateErrorPayload("UNKNOWN_ERROR", "Organization selection failed"))
    default:
      return mapSharedError(errorHandlers, error)
  }
}

function mapCommonCliAuthError(error: CliAuthError, context: string): HttpException {
  const errorCode = error.toUpperCase()

  switch (error) {
    case "agent_not_found":
    case "request_missing_redirect_uri":
    case "request_invalid_redirect_uri":
    case "request_invalid_provider":
    case "pkce_code_verification_failed":
    case "pkce_code_not_found":
    case "pkce_code_expired":
    case "pkce_code_already_used":
      return new BadRequestException(generateErrorPayload(errorCode, `${context}: invalid request`))
    case "agent_challenge_concurrent_update":
      return new ConflictException(generateErrorPayload(errorCode, `${context}: concurrent update. Try again`))
    case "auth_invalid_entity":
    case "role_invalid_uuid":
    case "role_name_empty":
    case "role_name_too_long":
    case "role_name_invalid_characters":
    case "role_permissions_empty":
    case "role_permission_invalid":
    case "role_invalid_scope":
    case "role_resource_id_invalid":
    case "role_resource_required_for_scope":
    case "role_resource_not_allowed_for_scope":
    case "role_assignments_empty":
    case "role_assignments_exceed_maximum":
    case "role_total_roles_exceed_maximum":
    case "role_unknown_role_name":
    case "role_scope_incompatible_with_template":
    case "role_entity_type_role_restriction":
    case "role_invalid_structure":
    case "user_invalid_uuid":
    case "user_display_name_empty":
    case "user_display_name_too_long":
    case "user_org_role_invalid":
    case "user_role_assignments_invalid_format":
    case "user_duplicate_roles":
      Logger.error(`Internal data inconsistency: ${errorCode}`)
      return new InternalServerErrorException(
        generateErrorPayload("UNKNOWN_ERROR", `${context}: internal data inconsistency`)
      )
    case "step_up_receipt_malformed_object":
    case "step_up_receipt_invalid_id":
    case "step_up_receipt_invalid_organization_id":
    case "step_up_receipt_invalid_jti":
    case "step_up_receipt_invalid_user_id":
    case "step_up_receipt_invalid_session_id":
    case "step_up_receipt_invalid_provider_id":
    case "step_up_receipt_invalid_context_version":
    case "step_up_receipt_invalid_operation":
    case "step_up_receipt_invalid_resource_id":
    case "step_up_receipt_invalid_expires_at":
    case "step_up_receipt_invalid_created_at":
    case "step_up_receipt_invalid_consumed_at":
    case "unknown_error":
    case "encryption_failed":
    case "decryption_failed":
      return new InternalServerErrorException(generateErrorPayload("UNKNOWN_ERROR", `${context}: unknown error`))
    case "agent_key_decode_error":
    case "agent_invalid_uuid":
    case "agent_name_empty":
    case "agent_name_too_long":
    case "agent_name_cannot_be_uuid":
    case "agent_role_invalid_uuid":
    case "agent_role_name_empty":
    case "agent_role_name_too_long":
    case "agent_role_name_invalid_characters":
    case "agent_role_permissions_empty":
    case "agent_role_permission_invalid":
    case "agent_role_invalid_scope":
    case "agent_role_resource_id_invalid":
    case "agent_role_resource_required_for_scope":
    case "agent_role_resource_not_allowed_for_scope":
    case "agent_role_assignments_empty":
    case "agent_role_assignments_exceed_maximum":
    case "agent_role_total_roles_exceed_maximum":
    case "agent_role_unknown_role_name":
    case "agent_role_scope_incompatible_with_template":
    case "agent_role_entity_type_role_restriction":
    case "agent_role_invalid_structure":
      Logger.error(`Internal data inconsistency: ${errorCode}`)
      return new InternalServerErrorException(
        generateErrorPayload("UNKNOWN_ERROR", `${context}: internal data inconsistency`)
      )
    case "invalid_organization_id":
    case "tenant_context_required":
    case "ciphertext_context_mismatch":
    case "invalid_encryption_context":
    case "cross_organization_reencryption_forbidden":
    case "incompatible_reencryption_context":
    case "unsupported_format":
    case "user_invalid_organization_id":
    case "user_invalid_account_id":
    case "user_status_invalid":
    case "user_update_before_create":
    case "user_role_organization_mismatch":
    case "user_membership_roles_invalid":
    case "conflicting_isolation_level":
    case "retry_exhausted":
    case "storage_unavailable":
    case "concurrency_error":
    case "agent_invalid_organization_id":
    case "agent_role_organization_mismatch":
    case "agent_invalid_status":
    case "agent_update_before_create":
    case "step_up_required":
    case "step_up_invalid":
    case "step_up_consumed":
    case "invalid_reference":
    case "resource_already_exists":
    case "resource_in_use":
    case "organization_owner_required":
    case "invalid_transition":
    case "invitation_invalid":
    case "request_missing_resource_id":
      return new InternalServerErrorException(generateErrorPayload("UNKNOWN_ERROR", `${context}: unexpected error`))
    default:
      return mapSharedContextualError(contextualErrorHandlers, error, context)
  }
}

export const generateErrorResponseForCliInitiate = mapCommonCliAuthError
export const generateErrorResponseForCliGenerateToken = mapCommonCliAuthError
export const generateErrorResponseForCliRefreshUserToken = mapCommonCliAuthError

export function generateErrorResponseForCliExchangePrivilegeToken(error: CliAuthError, context: string): HttpException {
  switch (error) {
    case "request_missing_resource_id":
      return new BadRequestException(generateErrorPayload(error.toUpperCase(), `${context}: invalid request`))
    case "auth_invalid_entity":
    case "organization_not_found":
    case "role_invalid_uuid":
    case "role_name_empty":
    case "role_name_too_long":
    case "role_name_invalid_characters":
    case "role_permissions_empty":
    case "role_permission_invalid":
    case "role_invalid_scope":
    case "role_resource_id_invalid":
    case "role_resource_required_for_scope":
    case "role_resource_not_allowed_for_scope":
    case "role_assignments_empty":
    case "role_assignments_exceed_maximum":
    case "role_total_roles_exceed_maximum":
    case "role_unknown_role_name":
    case "role_scope_incompatible_with_template":
    case "role_entity_type_role_restriction":
    case "role_invalid_structure":
    case "user_invalid_uuid":
    case "user_display_name_empty":
    case "user_display_name_too_long":
    case "user_org_role_invalid":
    case "user_role_assignments_invalid_format":
    case "user_duplicate_roles":
      return new InternalServerErrorException(
        generateErrorPayload(error.toUpperCase(), `${context}: OIDC step-up token verification failed`)
      )
    default:
      return mapCommonCliAuthError(error, context)
  }
}
