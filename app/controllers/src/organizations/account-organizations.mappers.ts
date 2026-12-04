import {
  ListParamsValidationError,
  OrganizationCreateResponse,
  OrganizationList,
  OrganizationModelValidationError
} from "@approvio/api"
import {OrganizationSummary, User} from "@domain"
import {HttpException, HttpStatus, Logger} from "@nestjs/common"
import {OrganizationCreateError, OrganizationListError} from "@services"
import {generateErrorPayload} from "../error"
import {
  ErrorHandler,
  invalidDomainStateErrors,
  mapSharedError,
  organizationSuspendedErrors,
  paginationErrors
} from "@controllers/shared/error-handlers"

const errorHandlers = {
  ...invalidDomainStateErrors,
  ...organizationSuspendedErrors,
  ...paginationErrors
} satisfies Record<string, ErrorHandler>

export type ListAccountOrganizationsError = OrganizationListError | ListParamsValidationError
export type CreateOrganizationError = OrganizationCreateError | OrganizationModelValidationError

export function mapOrganizationListToApiResponse(input: {
  readonly items: ReadonlyArray<OrganizationSummary>
  readonly total: number
  readonly page: number
  readonly limit: number
}): OrganizationList {
  return {
    items: input.items.map(({id, slug, displayName, status}) => ({id, slug, displayName, status})),
    total: input.total,
    page: input.page,
    limit: input.limit
  }
}

export function mapOrganizationCreationToApiResponse(input: {
  readonly organization: OrganizationSummary
  readonly owner: User
}): OrganizationCreateResponse {
  return {
    organization: {
      id: input.organization.id,
      slug: input.organization.slug,
      displayName: input.organization.displayName,
      status: input.organization.status
    },
    owner: {
      id: input.owner.id,
      organizationId: input.owner.organizationId,
      accountId: input.owner.accountId,
      displayName: input.owner.displayName,
      status: input.owner.status,
      orgRole: input.owner.orgRole
    }
  }
}

export function generateErrorResponseForListAccountOrganizations(error: ListAccountOrganizationsError): HttpException {
  switch (error) {
    case "malformed_object":
    case "invalid_page":
    case "invalid_limit":
      return new HttpException(
        generateErrorPayload("INVALID_PAGINATION", "Invalid page or limit"),
        HttpStatus.BAD_REQUEST
      )
    case "account_not_found":
    case "permission_denied":
      return new HttpException(
        generateErrorPayload("PERMISSION_DENIED", "An active account is required"),
        HttpStatus.FORBIDDEN
      )
    case "account_malformed_object":
    case "account_invalid_uuid":
    case "account_display_name_empty":
    case "account_display_name_too_long":
    case "account_invalid_profile_email":
    case "account_invalid_status":
    case "account_update_before_create":
    case "invalid_organization_id":
    case "tenant_context_required":
    case "organization_mismatch":
    case "repository_dependency_error":
    case "organization_summary_malformed_object":
    case "organization_summary_invalid_id":
    case "organization_summary_invalid_slug":
    case "organization_summary_invalid_display_name":
    case "organization_summary_invalid_status":
      Logger.error(`Organization discovery failed: ${error}`, "AccountOrganizationsController")
      return new HttpException(
        generateErrorPayload("UNKNOWN_ERROR", "Internal server error"),
        HttpStatus.INTERNAL_SERVER_ERROR
      )
    default:
      return mapSharedError(errorHandlers, error)
  }
}

export function generateErrorResponseForCreateOrganization(error: CreateOrganizationError): HttpException {
  switch (error) {
    case "audit_log_organization_mismatch":
    case "audit_log_malformed_object":
    case "audit_log_invalid_audit_type":
    case "audit_log_invalid_entity_type":
    case "audit_log_invalid_actor_type":
    case "audit_log_invalid_schema_version":
    case "audit_log_invalid_payload":
    case "audit_log_missing_required_fields":
    case "organization_summary_malformed_object":
    case "organization_summary_invalid_id":
    case "organization_summary_invalid_slug":
    case "organization_summary_invalid_display_name":
    case "organization_summary_invalid_status":
    case "conflicting_isolation_level":
    case "retry_exhausted":
    case "storage_unavailable":
    case "concurrency_error":
    case "unknown_error":
      return new HttpException(
        generateErrorPayload(error.toUpperCase(), "Invalid domain state"),
        HttpStatus.INTERNAL_SERVER_ERROR
      )

    case "malformed_object":
    case "missing_field":
    case "invalid_field":
    case "organization_slug_invalid":
    case "organization_display_name_empty":
    case "organization_display_name_too_long":
      return new HttpException(
        generateErrorPayload("INVALID_ORGANIZATION", "Invalid organization details"),
        HttpStatus.BAD_REQUEST
      )
    case "resource_already_exists":
      return new HttpException(
        generateErrorPayload("ORGANIZATION_ALREADY_EXISTS", "Organization slug is already in use"),
        HttpStatus.CONFLICT
      )
    case "permission_denied":
    case "organization_mismatch":
    case "organization_owner_required":
      return new HttpException(
        generateErrorPayload("PERMISSION_DENIED", "An active account is required"),
        HttpStatus.FORBIDDEN
      )
    case "quota_exceeded":
      return new HttpException(
        generateErrorPayload("QUOTA_EXCEEDED", "Organization creation quota exceeded"),
        HttpStatus.FORBIDDEN
      )
    case "invalid_credential":
      return new HttpException(
        generateErrorPayload("INVALID_SESSION", "Session is no longer active"),
        HttpStatus.UNAUTHORIZED
      )
    case "organization_context_changed":
    case "concurrent_modification_error":
    case "resource_in_use":
    case "invalid_transition":
      return new HttpException(
        generateErrorPayload(error.toUpperCase(), "Organization creation conflict"),
        HttpStatus.CONFLICT
      )
    case "organization_not_found":
    case "organization_deleting":
    case "resource_not_found":
      return new HttpException(
        generateErrorPayload("RESOURCE_NOT_FOUND", "Organization not found"),
        HttpStatus.NOT_FOUND
      )
    case "step_up_required":
    case "step_up_invalid":
    case "step_up_consumed":
      return new HttpException(
        generateErrorPayload(error.toUpperCase(), "Additional authentication required"),
        HttpStatus.UNAUTHORIZED
      )
    case "invalid_reference":
    case "invitation_invalid":
      return new HttpException(
        generateErrorPayload(error.toUpperCase(), "Invalid organization creation request"),
        HttpStatus.BAD_REQUEST
      )
    case "invalid_organization_id":
    case "tenant_context_required":
    case "organization_malformed_object":
    case "organization_invalid_uuid":
    case "organization_id_mismatch":
    case "organization_invalid_status":
    case "organization_status_reason_mismatch":
    case "organization_invalid_suspension_reason":
    case "organization_invalid_grace_until":
    case "organization_update_before_create":
    case "repository_dependency_error":
      Logger.error(`Organization creation failed: ${error}`, "AccountOrganizationsController")
      return new HttpException(
        generateErrorPayload("UNKNOWN_ERROR", "Internal server error"),
        HttpStatus.INTERNAL_SERVER_ERROR
      )
    default:
      return mapSharedError(errorHandlers, error)
  }
}
