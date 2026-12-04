import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  PreconditionFailedException,
  ServiceUnavailableException,
  UnauthorizedException
} from "@nestjs/common"
import {generateErrorPayload} from "../error"

export type ErrorHandler = (error: string) => HttpException
export type ContextualErrorHandler = (error: string, context: string) => HttpException

// Infer the accepted codes from the handler table, never from the error being mapped.
export function mapSharedError<Code extends string>(
  handlers: Record<Code, ErrorHandler>,
  error: NoInfer<Code>
): HttpException {
  return handlers[error](error)
}

export function mapSharedContextualError<Code extends string>(
  handlers: Record<Code, ContextualErrorHandler>,
  error: NoInfer<Code>,
  context: string
): HttpException {
  return handlers[error](error, context)
}

const internalDataInconsistency: ContextualErrorHandler = (error, context) => {
  Logger.error(`${context}: Found internal data inconsistency: ${error}`)
  return new InternalServerErrorException(
    generateErrorPayload("UNKNOWN_ERROR", `${context}: Internal data inconsistency`)
  )
}

export const internalDataErrors = {
  invalid_organization_id: internalDataInconsistency,
  tenant_context_required: internalDataInconsistency,
  approval_rule_and_rule_must_have_rules: internalDataInconsistency,
  approval_rule_group_rule_invalid_group_id: internalDataInconsistency,
  approval_rule_group_rule_invalid_min_count: internalDataInconsistency,
  approval_rule_invalid_rule_type: internalDataInconsistency,
  approval_rule_malformed_content: internalDataInconsistency,
  approval_rule_max_rule_nesting_exceeded: internalDataInconsistency,
  approval_rule_or_rule_must_have_rules: internalDataInconsistency,
  workflow_action_recipients_empty: internalDataInconsistency,
  workflow_action_recipients_invalid_email: internalDataInconsistency,
  workflow_action_type_invalid: internalDataInconsistency,
  workflow_action_url_invalid: internalDataInconsistency,
  workflow_action_method_invalid: internalDataInconsistency,
  workflow_template_description_too_long: internalDataInconsistency,
  workflow_template_expires_in_hours_invalid: internalDataInconsistency,
  workflow_template_name_empty: internalDataInconsistency,
  workflow_template_name_invalid_characters: internalDataInconsistency,
  workflow_template_name_too_long: internalDataInconsistency,
  workflow_template_status_invalid: internalDataInconsistency,
  workflow_template_update_before_create: internalDataInconsistency,
  workflow_template_version_invalid_format: internalDataInconsistency,
  workflow_template_version_invalid_number: internalDataInconsistency,
  workflow_template_version_too_long: internalDataInconsistency,
  workflow_template_space_id_invalid_uuid: internalDataInconsistency,
  workflow_action_missing_http_method: internalDataInconsistency,
  workflow_action_headers_invalid: internalDataInconsistency,
  workflow_action_webhook_url_invalid: internalDataInconsistency,
  workflow_action_redact_invalid: internalDataInconsistency,
  membership_inconsistent_dates: internalDataInconsistency,
  membership_invalid_entity_uuid: internalDataInconsistency,
  user_invalid_uuid: internalDataInconsistency,
  user_display_name_empty: internalDataInconsistency,
  user_display_name_too_long: internalDataInconsistency,
  user_org_role_invalid: internalDataInconsistency,
  user_role_assignments_invalid_format: internalDataInconsistency,
  role_name_empty: internalDataInconsistency,
  role_name_too_long: internalDataInconsistency,
  role_name_invalid_characters: internalDataInconsistency,
  role_permissions_empty: internalDataInconsistency,
  role_permission_invalid: internalDataInconsistency,
  role_invalid_scope: internalDataInconsistency,
  role_resource_id_invalid: internalDataInconsistency,
  role_resource_required_for_scope: internalDataInconsistency,
  role_resource_not_allowed_for_scope: internalDataInconsistency,
  role_invalid_uuid: internalDataInconsistency,
  role_invalid_structure: internalDataInconsistency,
  user_duplicate_roles: internalDataInconsistency,
  agent_invalid_uuid: internalDataInconsistency,
  agent_name_empty: internalDataInconsistency,
  agent_name_too_long: internalDataInconsistency,
  agent_key_decode_error: internalDataInconsistency,
  agent_role_invalid_uuid: internalDataInconsistency,
  agent_role_name_empty: internalDataInconsistency,
  agent_role_name_too_long: internalDataInconsistency,
  agent_role_name_invalid_characters: internalDataInconsistency,
  agent_role_permissions_empty: internalDataInconsistency,
  agent_role_permission_invalid: internalDataInconsistency,
  agent_role_invalid_scope: internalDataInconsistency,
  agent_role_resource_id_invalid: internalDataInconsistency,
  agent_role_resource_required_for_scope: internalDataInconsistency,
  agent_role_resource_not_allowed_for_scope: internalDataInconsistency,
  agent_role_invalid_structure: internalDataInconsistency,
  role_assignments_exceed_maximum: internalDataInconsistency,
  role_total_roles_exceed_maximum: internalDataInconsistency,
  agent_role_assignments_empty: internalDataInconsistency,
  agent_role_assignments_exceed_maximum: internalDataInconsistency,
  agent_role_total_roles_exceed_maximum: internalDataInconsistency,
  agent_role_unknown_role_name: internalDataInconsistency,
  agent_role_scope_incompatible_with_template: internalDataInconsistency,
  role_entity_type_role_restriction: internalDataInconsistency,
  agent_role_entity_type_role_restriction: internalDataInconsistency,
  agent_name_cannot_be_uuid: internalDataInconsistency
} satisfies Record<string, ContextualErrorHandler>

const unexpectedError: ContextualErrorHandler = (_error, context) =>
  new InternalServerErrorException(generateErrorPayload("UNKNOWN_ERROR", `${context}: unexpected error`))

export const unexpectedErrors = {
  organization_mismatch: unexpectedError,
  quota_exceeded: unexpectedError,
  concurrent_modification_error: unexpectedError,
  agent_challenge_agent_id_invalid: unexpectedError,
  agent_challenge_organization_id_invalid: unexpectedError,
  refresh_token_invalid_organization_id: unexpectedError,
  refresh_token_invalid_account_id: unexpectedError,
  refresh_token_invalid_session_id: unexpectedError,
  refresh_token_invalid_provider_id: unexpectedError,
  repository_dependency_error: unexpectedError,
  account_not_found: unexpectedError,
  pkce_session_malformed_object: unexpectedError,
  pkce_session_invalid_state: unexpectedError,
  pkce_session_invalid_code_verifier: unexpectedError,
  pkce_session_invalid_redirect_uri: unexpectedError,
  pkce_session_invalid_oidc_state: unexpectedError,
  pkce_session_invalid_provider_id: unexpectedError,
  pkce_session_invalid_created_at: unexpectedError,
  pkce_session_invalid_expires_at: unexpectedError,
  pkce_session_invalid_used_at: unexpectedError,
  pkce_session_invalid_flow: unexpectedError,
  pkce_session_unexpected_step_up_context: unexpectedError,
  pkce_session_invalid_session_id: unexpectedError,
  pkce_session_invalid_step_up_target: unexpectedError,
  pkce_session_invalid_organization_id: unexpectedError,
  pkce_session_invalid_operation: unexpectedError,
  pkce_session_invalid_resource_id: unexpectedError,
  pkce_session_invalid_context_version: unexpectedError,
  organization_context_changed: unexpectedError,
  organization_suspended: unexpectedError,
  organization_deleting: unexpectedError,
  permission_denied: unexpectedError,
  resource_not_found: unexpectedError
} satisfies Record<string, ContextualErrorHandler>

const unknownError: ContextualErrorHandler = (_error, context) =>
  new InternalServerErrorException(generateErrorPayload("UNKNOWN_ERROR", `${context}: unknown error`))

export const unknownErrors = {
  retry_exhausted: unknownError,
  storage_unavailable: unknownError,
  agent_token_generation_failed: unknownError,
  oidc_unknown_error: unknownError,
  oidc_provider_not_found: unknownError,
  oidc_token_exchange_failed: unknownError,
  oidc_userinfo_fetch_failed: unknownError,
  oidc_invalid_provider_response: unknownError,
  oidc_network_error: unknownError,
  oidc_invalid_token_response: unknownError,
  oidc_invalid_userinfo_response: unknownError,
  pkce_code_generation_failed: unknownError,
  pkce_code_storage_failed: unknownError
} satisfies Record<string, ContextualErrorHandler>

export const unexpectedFailureErrors = {
  unknown_error: (_error, context) =>
    new InternalServerErrorException(generateErrorPayload("UNKNOWN_ERROR", `${context}: An unexpected error occurred`))
} satisfies Record<string, ContextualErrorHandler>

const invalidRequestFormat: ContextualErrorHandler = (error, context) =>
  new BadRequestException(generateErrorPayload(error.toUpperCase(), `${context}: Invalid request format`))

export const requestFormatErrors = {
  malformed_object: invalidRequestFormat,
  missing_roles: invalidRequestFormat,
  invalid_roles: invalidRequestFormat,
  invalid_concurrency_control: invalidRequestFormat
} satisfies Record<string, ContextualErrorHandler>

export const insufficientPermissionErrors = {
  requestor_not_authorized: (error, context) =>
    new ForbiddenException(
      generateErrorPayload(
        error.toUpperCase(),
        `${context}: entity does not have sufficient permissions to perform this operation`
      )
    )
} satisfies Record<string, ContextualErrorHandler>

const unknownFailure: ContextualErrorHandler = (_error, context) =>
  new InternalServerErrorException(generateErrorPayload("UNKNOWN_ERROR", `${context}: An unknown error occurred`))

export const unknownOperationErrors = {
  quota_check_error: unknownFailure,
  encryption_failed: unknownFailure,
  decryption_failed: unknownFailure,
  ciphertext_context_mismatch: unknownFailure,
  invalid_encryption_context: unknownFailure,
  cross_organization_reencryption_forbidden: unknownFailure,
  incompatible_reencryption_context: unknownFailure,
  unsupported_format: unknownFailure
} satisfies Record<string, ContextualErrorHandler>

const invalidListParameters: ContextualErrorHandler = (error, context) =>
  new BadRequestException(generateErrorPayload(error.toUpperCase(), `${context}: invalid list parameters`))

export const listParameterErrors = {
  invalid_page: invalidListParameters,
  invalid_limit: invalidListParameters,
  invalid_search: invalidListParameters
} satisfies Record<string, ContextualErrorHandler>

const unhandledServiceFailure: ContextualErrorHandler = (error, context) => {
  Logger.error(`${context}: Unhandled service failure: ${error}`)
  return new InternalServerErrorException(
    generateErrorPayload("UNKNOWN_ERROR", `${context}: An unexpected error occurred`)
  )
}

export const serviceFailureErrors = {
  membership_invalid_organization_id: unhandledServiceFailure,
  membership_organization_mismatch: unhandledServiceFailure,
  user_update_before_create: unhandledServiceFailure,
  user_status_invalid: unhandledServiceFailure,
  user_invalid_organization_id: unhandledServiceFailure,
  user_invalid_account_id: unhandledServiceFailure,
  user_role_organization_mismatch: unhandledServiceFailure,
  user_membership_roles_invalid: unhandledServiceFailure,
  agent_invalid_organization_id: unhandledServiceFailure,
  agent_role_organization_mismatch: unhandledServiceFailure,
  agent_update_before_create: unhandledServiceFailure,
  agent_invalid_status: unhandledServiceFailure,
  step_up_required: unhandledServiceFailure,
  step_up_invalid: unhandledServiceFailure,
  step_up_consumed: unhandledServiceFailure,
  invalid_reference: unhandledServiceFailure,
  resource_already_exists: unhandledServiceFailure,
  resource_in_use: unhandledServiceFailure,
  organization_owner_required: unhandledServiceFailure,
  invalid_transition: unhandledServiceFailure,
  invitation_invalid: unhandledServiceFailure,
  agent_not_found: unhandledServiceFailure,
  audit_log_organization_mismatch: unhandledServiceFailure,
  audit_log_invalid_schema_version: unhandledServiceFailure
} satisfies Record<string, ContextualErrorHandler>

const reportedServiceFailure: ContextualErrorHandler = (error, context) => {
  Logger.error(`${context}: An expected error occurred: ${error}`)
  return new InternalServerErrorException(
    generateErrorPayload("UNKNOWN_ERROR", `${context}: An unexpected error occurred`)
  )
}

export const reportedServiceErrors = {
  audit_log_malformed_object: reportedServiceFailure,
  audit_log_invalid_audit_type: reportedServiceFailure,
  audit_log_invalid_entity_type: reportedServiceFailure,
  audit_log_invalid_actor_type: reportedServiceFailure,
  audit_log_invalid_payload: reportedServiceFailure,
  audit_log_missing_required_fields: reportedServiceFailure
} satisfies Record<string, ContextualErrorHandler>

export const entityTagErrors = {
  invalid_etag: () =>
    new PreconditionFailedException(generateErrorPayload("INVALID_ETAG", "If-Match must be a current entity tag"))
} satisfies Record<string, ContextualErrorHandler>

const authDataInconsistency: ContextualErrorHandler = (error, context) => {
  Logger.error(`Internal data inconsistency: ${error.toUpperCase()}`)
  return new InternalServerErrorException(
    generateErrorPayload("UNKNOWN_ERROR", `${context}: internal data inconsistency`)
  )
}

export const authDataErrors = {
  agent_challenge_invalid_uuid: authDataInconsistency,
  agent_challenge_nonce_empty: authDataInconsistency,
  agent_challenge_nonce_invalid_length: authDataInconsistency,
  agent_challenge_challenge_expired: authDataInconsistency,
  agent_challenge_challenge_already_used: authDataInconsistency,
  agent_challenge_expire_before_creation: authDataInconsistency,
  agent_challenge_used_at_before_creation: authDataInconsistency,
  agent_challenge_nonce_mismatch: authDataInconsistency,
  agent_challenge_invalid_audience: authDataInconsistency,
  agent_challenge_invalid_issuer: authDataInconsistency,
  agent_challenge_invalid_agent_ownership: authDataInconsistency,
  refresh_token_invalid_structure: authDataInconsistency,
  refresh_token_expire_before_create: authDataInconsistency,
  refresh_token_invalid_agent_id: authDataInconsistency,
  refresh_token_invalid_created_at: authDataInconsistency,
  refresh_token_invalid_expires_at: authDataInconsistency,
  refresh_token_invalid_family_id: authDataInconsistency,
  refresh_token_invalid_id: authDataInconsistency,
  refresh_token_invalid_next_token_id: authDataInconsistency,
  refresh_token_invalid_status: authDataInconsistency,
  refresh_token_invalid_token_hash: authDataInconsistency,
  refresh_token_invalid_used_at: authDataInconsistency,
  refresh_token_used_before_create: authDataInconsistency,
  agent_challenge_not_found: authDataInconsistency,
  agent_challenge_decryption_failed: authDataInconsistency,
  agent_challenge_invalid_challenge_format: authDataInconsistency,
  agent_challenge_update_failed: authDataInconsistency,
  agent_challenge_invalid_jwt_format: authDataInconsistency,
  agent_challenge_invalid_jwt_signature: authDataInconsistency,
  agent_challenge_missing_required_claim: authDataInconsistency,
  agent_challenge_invalid_claim_value: authDataInconsistency,
  agent_challenge_jwt_expired: authDataInconsistency,
  agent_challenge_jwt_not_yet_valid: authDataInconsistency,
  organization_not_found: authDataInconsistency
} satisfies Record<string, ContextualErrorHandler>

export const disabledProviderErrors = {
  auth_oidc_provider_disabled: () =>
    new ForbiddenException(generateErrorPayload("AUTH_OIDC_PROVIDER_DISABLED", "The sign-in provider is disabled"))
} satisfies Record<string, ContextualErrorHandler>

const invalidSession: ContextualErrorHandler = (error, context) =>
  new UnauthorizedException(generateErrorPayload(error.toUpperCase(), `${context}: invalid session`))

export const invalidSessionErrors = {
  session_not_found: invalidSession,
  invalid_credential: invalidSession
} satisfies Record<string, ContextualErrorHandler>

const invalidAccountProfile: ContextualErrorHandler = (error, context) =>
  new BadRequestException(generateErrorPayload(error.toUpperCase(), `${context}: invalid account profile`))

export const accountProfileErrors = {
  account_display_name_empty: invalidAccountProfile,
  account_display_name_too_long: invalidAccountProfile,
  account_invalid_profile_email: invalidAccountProfile
} satisfies Record<string, ContextualErrorHandler>

const invalidSessionData: ContextualErrorHandler = (error, context) =>
  new InternalServerErrorException(generateErrorPayload(error.toUpperCase(), `${context}: invalid session data`))

export const sessionDataErrors = {
  session_invalid_id: invalidSessionData,
  session_invalid_account_id: invalidSessionData
} satisfies Record<string, ContextualErrorHandler>

const invalidAccountData: ContextualErrorHandler = (error, context) =>
  new InternalServerErrorException(generateErrorPayload(error.toUpperCase(), `${context}: invalid account data`))

export const accountDataErrors = {
  account_malformed_object: invalidAccountData,
  account_invalid_uuid: invalidAccountData,
  account_invalid_status: invalidAccountData,
  account_update_before_create: invalidAccountData
} satisfies Record<string, ContextualErrorHandler>

const invalidRequest: ContextualErrorHandler = (error, context) =>
  new BadRequestException(generateErrorPayload(error.toUpperCase(), `${context}: invalid request`))

export const invalidRequestErrors = {
  request_empty_body: invalidRequest,
  request_missing_refresh_token: invalidRequest,
  request_invalid_refresh_token: invalidRequest,
  refresh_token_not_found: invalidRequest,
  refresh_token_entity_mismatch: invalidRequest,
  dpop_expected_url_parsing_failed: invalidRequest,
  dpop_htu_url_parsing_failed: invalidRequest,
  dpop_import_key_failed: invalidRequest,
  dpop_invalid_htm_claim: invalidRequest,
  dpop_invalid_htu_claim: invalidRequest,
  dpop_invalid_signature: invalidRequest,
  dpop_jwt_expired: invalidRequest,
  dpop_jwt_invalid: invalidRequest,
  dpop_jwt_verify_failed: invalidRequest,
  dpop_missing_htm_claim: invalidRequest,
  dpop_missing_htu_claim: invalidRequest,
  dpop_missing_iat_claim: invalidRequest,
  dpop_missing_jti_claim: invalidRequest,
  refresh_token_expired: invalidRequest,
  refresh_token_revoked: invalidRequest,
  auth_token_generation_failed: invalidRequest,
  auth_authorization_url_generation_failed: invalidRequest,
  auth_missing_email_from_oidc_provider: invalidRequest,
  auth_identity_conflict: invalidRequest,
  identity_already_linked: invalidRequest,
  auth_invalid_oidc_provider: invalidRequest,
  auth_missing_oidc_provider: invalidRequest,
  auth_invalid_redirect_uri: invalidRequest,
  request_missing_code: invalidRequest,
  request_invalid_code: invalidRequest,
  request_missing_state: invalidRequest,
  request_invalid_state: invalidRequest,
  request_invalid_resource_id: invalidRequest,
  request_missing_operation: invalidRequest,
  request_invalid_operation: invalidRequest
} satisfies Record<string, ContextualErrorHandler>

const concurrentUpdate: ContextualErrorHandler = (error, context) =>
  new ConflictException(generateErrorPayload(error.toUpperCase(), `${context}: concurrent update. Try again`))

export const concurrentUpdateErrors = {
  refresh_token_reuse_detected: concurrentUpdate,
  refresh_token_concurrent_update: concurrentUpdate,
  pkce_code_concurrency_conflict: concurrentUpdate
} satisfies Record<string, ContextualErrorHandler>

export const unauthorizedRequestErrors = {
  dpop_jti_reused: (error, context) =>
    new UnauthorizedException(generateErrorPayload(error.toUpperCase(), `${context}: unauthorized request`))
} satisfies Record<string, ContextualErrorHandler>

export const disabledFeatureErrors = {
  auth_high_privilege_flow_disabled: (error, context) =>
    new ServiceUnavailableException(
      generateErrorPayload(error.toUpperCase(), `${context}: functionality is not enabled`)
    )
} satisfies Record<string, ContextualErrorHandler>

export const membershipTransitionErrors = {
  user_invalid_membership_transition: error =>
    new HttpException(generateErrorPayload(error.toUpperCase(), "Invalid membership transition"), HttpStatus.CONFLICT)
} satisfies Record<string, ErrorHandler>

const invalidDomainState: ErrorHandler = error =>
  new HttpException(generateErrorPayload(error.toUpperCase(), "Invalid domain state"), HttpStatus.INTERNAL_SERVER_ERROR)

export const invalidDomainStateErrors = {
  user_invalid_uuid: invalidDomainState,
  user_invalid_organization_id: invalidDomainState,
  user_invalid_account_id: invalidDomainState,
  user_display_name_empty: invalidDomainState,
  user_display_name_too_long: invalidDomainState,
  user_org_role_invalid: invalidDomainState,
  user_status_invalid: invalidDomainState,
  user_update_before_create: invalidDomainState,
  user_role_assignments_invalid_format: invalidDomainState,
  user_duplicate_roles: invalidDomainState,
  user_role_organization_mismatch: invalidDomainState,
  user_membership_roles_invalid: invalidDomainState,
  role_invalid_uuid: invalidDomainState,
  role_name_empty: invalidDomainState,
  role_name_too_long: invalidDomainState,
  role_name_invalid_characters: invalidDomainState,
  role_permissions_empty: invalidDomainState,
  role_permission_invalid: invalidDomainState,
  role_invalid_scope: invalidDomainState,
  role_resource_id_invalid: invalidDomainState,
  role_resource_required_for_scope: invalidDomainState,
  role_resource_not_allowed_for_scope: invalidDomainState,
  role_assignments_empty: invalidDomainState,
  role_assignments_exceed_maximum: invalidDomainState,
  role_total_roles_exceed_maximum: invalidDomainState,
  role_unknown_role_name: invalidDomainState,
  role_scope_incompatible_with_template: invalidDomainState,
  role_entity_type_role_restriction: invalidDomainState,
  role_invalid_structure: invalidDomainState
} satisfies Record<string, ErrorHandler>

const invalidParameters: ErrorHandler = error =>
  new BadRequestException(generateErrorPayload(error.toUpperCase(), "Invalid parameters"))

export const invalidParameterErrors = {
  malformed_object: invalidParameters,
  invalid_page: invalidParameters,
  invalid_limit: invalidParameters,
  quota_invalid_limit: invalidParameters,
  quota_invalid_id: invalidParameters,
  quota_malformed_quota: invalidParameters,
  quota_invalid_scope: invalidParameters,
  quota_invalid_quota_type: invalidParameters,
  quota_missing_target_id: invalidParameters,
  quota_invalid_target_id: invalidParameters,
  quota_missing_configuration: invalidParameters
} satisfies Record<string, ErrorHandler>

const organizationAccessDenied: ErrorHandler = () =>
  new ForbiddenException(generateErrorPayload("PERMISSION_DENIED", "Organization access denied"))

export const organizationAccessErrors = {
  permission_denied: organizationAccessDenied,
  resource_not_found: organizationAccessDenied
} satisfies Record<string, ErrorHandler>

const organizationNotFound: ErrorHandler = () =>
  new NotFoundException(generateErrorPayload("RESOURCE_NOT_FOUND", "Organization not found"))

export const organizationNotFoundErrors = {
  organization_not_found: organizationNotFound,
  organization_deleting: organizationNotFound
} satisfies Record<string, ErrorHandler>

export const organizationSuspendedErrors = {
  organization_suspended: () =>
    new HttpException(generateErrorPayload("ORGANIZATION_SUSPENDED", "Organization is suspended"), HttpStatus.LOCKED)
} satisfies Record<string, ErrorHandler>

const genericInternalError: ErrorHandler = () =>
  new InternalServerErrorException(generateErrorPayload("UNKNOWN_ERROR", "Unknown error"))

export const genericInternalErrors = {
  invalid_organization_id: genericInternalError,
  tenant_context_required: genericInternalError,
  organization_mismatch: genericInternalError,
  conflicting_isolation_level: genericInternalError
} satisfies Record<string, ErrorHandler>

const sessionIsNoLongerActive: ErrorHandler = () =>
  new UnauthorizedException(generateErrorPayload("INVALID_SESSION", "Session is no longer active"))

export const inactiveSessionErrors = {
  invalid_credential: sessionIsNoLongerActive,
  session_not_found: sessionIsNoLongerActive
} satisfies Record<string, ErrorHandler>

export const accountNotFoundErrors = {
  account_not_found: () => new UnauthorizedException(generateErrorPayload("ACCOUNT_NOT_FOUND", "Account not found"))
} satisfies Record<string, ErrorHandler>

const invalidPageOrLimit: ErrorHandler = () =>
  new HttpException(generateErrorPayload("INVALID_PAGINATION", "Invalid page or limit"), HttpStatus.BAD_REQUEST)

export const paginationErrors = {
  invalid_search: invalidPageOrLimit,
  invalid_page_number: invalidPageOrLimit,
  invalid_limit_number: invalidPageOrLimit
} satisfies Record<string, ErrorHandler>

export const missingOrganizationErrors = {
  missing_organization_id: () =>
    new BadRequestException(generateErrorPayload("INVALID_ORGANIZATION", "Invalid organization"))
} satisfies Record<string, ErrorHandler>
