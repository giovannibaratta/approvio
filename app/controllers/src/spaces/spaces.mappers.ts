import {Space as SpaceApi, SpaceCreate, ListSpaces200Response} from "@approvio/api"
import {AuthenticatedEntity, Space, SpaceValidationError, TenantContext} from "@domain"
import {
  CreateSpaceError,
  CreateSpaceRequest,
  DeleteSpaceError,
  GetSpaceError,
  ListSpacesError,
  ListSpacesResult
} from "@services"
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
  HttpException,
  Logger
} from "@nestjs/common"
import {Either, right} from "fp-ts/Either"
import {generateErrorPayload} from "@controllers/error"
import {ContextualErrorHandler, listParameterErrors, mapSharedContextualError} from "@controllers/shared/error-handlers"

const reportedAuthDataInconsistency: ContextualErrorHandler = (error, context) => {
  Logger.error(`Found internal data inconsistency: ${error}`)
  return new InternalServerErrorException(
    generateErrorPayload("UNKNOWN_ERROR", `${context}: internal data inconsistency`)
  )
}

const contextualErrorHandlers = {
  ...listParameterErrors,
  space_name_empty: reportedAuthDataInconsistency,
  space_name_too_long: reportedAuthDataInconsistency,
  space_name_invalid_characters: reportedAuthDataInconsistency,
  space_description_too_long: reportedAuthDataInconsistency,
  space_invalid_uuid: reportedAuthDataInconsistency,
  space_update_before_create: reportedAuthDataInconsistency,
  space_invalid_organization_id: reportedAuthDataInconsistency,
  concurrency_error: (_error, context) =>
    new InternalServerErrorException(generateErrorPayload("UNKNOWN_ERROR", `${context}: an unexpected error occurred`)),
  space_not_found: (error, context) =>
    new NotFoundException(generateErrorPayload(error.toUpperCase(), `${context}: space not found`))
} satisfies Record<string, ContextualErrorHandler>

export function createSpaceApiToServiceModel(data: {
  request: SpaceCreate
  requestor: AuthenticatedEntity
  context: TenantContext
}): Either<SpaceValidationError, CreateSpaceRequest> {
  const spaceData = {
    name: data.request.name,
    description: data.request.description,
    organizationId: data.context.organizationId
  }

  return right({
    spaceData,
    organizationId: data.context.organizationId,
    requestor: data.requestor
  })
}

export function mapSpaceToApi(space: Space): SpaceApi {
  return {
    organizationId: space.organizationId,
    id: space.id,
    name: space.name,
    description: space.description,
    createdAt: space.createdAt.toISOString(),
    updatedAt: space.updatedAt.toISOString()
  }
}

export function mapListSpacesResultToApi(result: ListSpacesResult): ListSpaces200Response {
  return {
    data: result.spaces.map(mapSpaceToApi),
    pagination: {
      total: result.total,
      page: result.page,
      limit: result.limit
    }
  }
}

export function generateErrorResponseForCreateSpace(error: CreateSpaceError, context: string): HttpException {
  const errorCode = error.toUpperCase()

  switch (error) {
    case "quota_exceeded":
      throw new ForbiddenException(generateErrorPayload(errorCode, `${context}: quota exceeded for creating space`))
    case "space_name_empty":
      return new BadRequestException(generateErrorPayload(errorCode, `${context}: space name cannot be empty`))
    case "space_name_too_long":
      return new BadRequestException(generateErrorPayload(errorCode, `${context}: space name is too long`))
    case "space_name_invalid_characters":
      return new BadRequestException(
        generateErrorPayload(errorCode, `${context}: space name contains invalid characters`)
      )
    case "space_description_too_long":
      return new BadRequestException(generateErrorPayload(errorCode, `${context}: space description is too long`))
    case "space_invalid_uuid":
    case "space_update_before_create":
      return new BadRequestException(generateErrorPayload(errorCode, `${context}: invalid request`))
    case "space_already_exists":
      return new ConflictException(generateErrorPayload(errorCode, `${context}: space already exists`))
    case "concurrency_error":
      return new InternalServerErrorException(
        generateErrorPayload(errorCode, `${context}: concurrent modification detected`)
      )
    case "quota_check_error":
    case "unknown_error":
    case "conflicting_isolation_level":
    case "retry_exhausted":
    case "storage_unavailable":
    case "audit_log_malformed_object":
    case "audit_log_invalid_audit_type":
    case "audit_log_invalid_entity_type":
    case "audit_log_invalid_actor_type":
    case "audit_log_invalid_payload":
    case "audit_log_missing_required_fields":
    case "audit_log_organization_mismatch":
    case "audit_log_invalid_schema_version":
      return new InternalServerErrorException(
        generateErrorPayload(errorCode, `${context}: an unexpected error occurred`)
      )
    case "user_invalid_uuid":
    case "user_display_name_empty":
    case "user_display_name_too_long":
    case "user_org_role_invalid":
    case "user_role_assignments_invalid_format":
    case "user_duplicate_roles":
    case "user_update_before_create":
    case "user_invalid_organization_id":
    case "user_invalid_account_id":
    case "user_status_invalid":
    case "user_role_organization_mismatch":
    case "user_membership_roles_invalid":
    case "space_invalid_organization_id":
    case "invalid_organization_id":
    case "tenant_context_required":
    case "organization_mismatch":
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
    case "role_invalid_structure":
    case "user_not_found":
    case "user_not_found_in_db":
    case "request_invalid_user_identifier":
    case "role_assignments_empty":
    case "role_assignments_exceed_maximum":
    case "role_total_roles_exceed_maximum":
    case "role_unknown_role_name":
    case "role_scope_incompatible_with_template":
    case "role_entity_type_role_restriction":
      Logger.error(`Found internal data inconsistency: ${error}`)
      return new InternalServerErrorException(generateErrorPayload("UNKNOWN_ERROR", "Internal data inconsistency"))
    case "requestor_not_authorized":
      return new ForbiddenException(generateErrorPayload(errorCode, `${context}: Requestor not authorized`))
  }
}

export function generateErrorResponseForGetSpace(error: GetSpaceError, context: string): HttpException {
  const errorCode = error.toUpperCase()

  switch (error) {
    case "requestor_not_authorized":
      return new ForbiddenException(
        generateErrorPayload(errorCode, `${context}: you are not authorized to perform this action`)
      )
    case "unknown_error":
    case "conflicting_isolation_level":
    case "retry_exhausted":
    case "storage_unavailable":
      return new InternalServerErrorException(
        generateErrorPayload("UNKNOWN_ERROR", `${context}: an unexpected error occurred`)
      )
    case "invalid_organization_id":
    case "tenant_context_required":
    case "organization_mismatch":
      Logger.error(`Found internal data inconsistency: ${error}`)
      return new InternalServerErrorException(
        generateErrorPayload("UNKNOWN_ERROR", `${context}: internal data inconsistency`)
      )
    default:
      return mapSharedContextualError(contextualErrorHandlers, error, context)
  }
}

export function generateErrorResponseForListSpaces(
  error: ListSpacesError | "invalid_search" | "malformed_object",
  context: string
): HttpException {
  const errorCode = error.toUpperCase()

  switch (error) {
    case "malformed_object":
      return new BadRequestException(generateErrorPayload(errorCode, `${context}: invalid list parameters`))
    case "unknown_error":
    case "conflicting_isolation_level":
    case "retry_exhausted":
    case "storage_unavailable":
    case "concurrency_error":
      return new InternalServerErrorException(
        generateErrorPayload(errorCode, `${context}: an unexpected error occurred`)
      )
    case "invalid_organization_id":
    case "tenant_context_required":
    case "organization_mismatch":
      Logger.error(`Found internal data inconsistency: ${error}`)
      return new InternalServerErrorException(
        generateErrorPayload("UNKNOWN_ERROR", `${context}: internal data inconsistency`)
      )
    case "requestor_not_authorized":
      return new ForbiddenException(generateErrorPayload(errorCode, `${context}: Requestor not authorized`))
    default:
      return mapSharedContextualError(contextualErrorHandlers, error, context)
  }
}

export function generateErrorResponseForDeleteSpace(error: DeleteSpaceError, context: string): HttpException {
  const errorCode = error.toUpperCase()

  switch (error) {
    case "requestor_not_authorized":
      return new ForbiddenException(
        generateErrorPayload(errorCode, `${context}: you are not authorized to perform this action`)
      )
    case "unknown_error":
    case "conflicting_isolation_level":
    case "retry_exhausted":
    case "storage_unavailable":
    case "invalid_organization_id":
    case "tenant_context_required":
    case "organization_mismatch":
    case "audit_log_organization_mismatch":
    case "audit_log_malformed_object":
    case "audit_log_invalid_audit_type":
    case "audit_log_invalid_entity_type":
    case "audit_log_invalid_actor_type":
    case "audit_log_invalid_schema_version":
    case "audit_log_invalid_payload":
    case "audit_log_missing_required_fields":
      return new InternalServerErrorException(
        generateErrorPayload("UNKNOWN_ERROR", `${context}: an unexpected error occurred`)
      )
    default:
      return mapSharedContextualError(contextualErrorHandlers, error, context)
  }
}
