import {ListQuotasParamsValidationError, QuotaCreate, QuotaValidationError} from "@approvio/api"
import * as E from "fp-ts/Either"
import {pipe} from "fp-ts/function"
import {Quota, parseQuotaLimit} from "@domain"
import {
  QuotaCreateError,
  QuotaGetError,
  QuotaListError,
  QuotaUpdateError,
  QuotaDeleteError,
  ListQuotasResult,
  CreateQuotaRequest
} from "@services"
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException
} from "@nestjs/common"
import {generateErrorPayload} from "@controllers/error"
import {
  ErrorHandler,
  genericInternalErrors,
  invalidParameterErrors,
  mapSharedError
} from "@controllers/shared/error-handlers"

const genericInternalError: ErrorHandler = () =>
  new InternalServerErrorException(generateErrorPayload("UNKNOWN_ERROR", "Unknown error"))

const quotaStorageIsUnavailable: ErrorHandler = () =>
  new ServiceUnavailableException(generateErrorPayload("STORAGE_UNAVAILABLE", "Quota storage is unavailable"))

const invalidParameters: ErrorHandler = error =>
  new BadRequestException(generateErrorPayload(error.toUpperCase(), "Invalid parameters"))

const errorHandlers = {
  ...genericInternalErrors,
  ...invalidParameterErrors,
  quota_not_found: error => new NotFoundException(generateErrorPayload(error.toUpperCase(), "Quota not found")),
  quota_unknown_error: genericInternalError,
  quota_unsupported_node_type: genericInternalError,
  quota_invalid_organization_id: genericInternalError,
  retry_exhausted: quotaStorageIsUnavailable,
  storage_unavailable: quotaStorageIsUnavailable,
  concurrency_error: quotaStorageIsUnavailable,
  missing_limit: invalidParameters,
  missing_scope: invalidParameters,
  invalid_scope: invalidParameters,
  missing_quotaType: invalidParameters,
  invalid_quotaType: invalidParameters,
  missing_targetId: invalidParameters,
  invalid_targetId: invalidParameters,
  invalid_scope_quotaType_combination: invalidParameters,
  invalid_scope_targetId_combination: invalidParameters,
  requestor_not_authorized: error => new ForbiddenException(generateErrorPayload(error.toUpperCase(), "Not authorized"))
} satisfies Record<string, ErrorHandler>

export function mapQuotaToApi(quota: Quota): unknown {
  return {
    id: quota.id,
    limit: quota.limit.toString(),
    quotaType: quota.quotaType,
    scope: quota.node.type,
    targetId: quota.node.identifier,
    createdAt: quota.createdAt.toISOString(),
    updatedAt: quota.updatedAt.toISOString()
  }
}

export function mapToCreateQuotaRequest(request: QuotaCreate): E.Either<"quota_invalid_limit", CreateQuotaRequest> {
  return pipe(
    parseQuotaLimit(request.limit),
    E.map(limit => ({
      nodeType: request.scope,
      nodeIdentifier: request.targetId,
      quotaType: request.quotaType,
      limit
    }))
  )
}

export function generateErrorResponseForGetQuota(error: QuotaGetError): HttpException {
  switch (error) {
    default:
      return mapSharedError(errorHandlers, error)
  }
}

export function generateErrorResponseForCreateQuota(error: QuotaValidationError | QuotaCreateError): HttpException {
  const errorCode = error.toUpperCase()

  switch (error) {
    case "quota_already_exists":
      return new ConflictException(generateErrorPayload(errorCode, "Quota already exists"))
    default:
      return mapSharedError(errorHandlers, error)
  }
}

export function generateErrorResponseForUpdateQuota(error: QuotaValidationError | QuotaUpdateError): HttpException {
  const errorCode = error.toUpperCase()

  switch (error) {
    case "quota_concurrent_modification_error":
      return new ConflictException(generateErrorPayload(errorCode, "Concurrent modification"))
    default:
      return mapSharedError(errorHandlers, error)
  }
}

export function generateErrorResponseForDeleteQuota(error: QuotaDeleteError): HttpException {
  switch (error) {
    default:
      return mapSharedError(errorHandlers, error)
  }
}

export function generateErrorResponseForListQuotas(
  error: ListQuotasParamsValidationError | QuotaListError
): HttpException {
  switch (error) {
    case "invalid_search":
      return new InternalServerErrorException(generateErrorPayload("UNKNOWN_ERROR", "Unknown error"))
    default:
      return mapSharedError(errorHandlers, error)
  }
}

export function mapListQuotasResultToApi(result: ListQuotasResult) {
  return {
    data: result.items.map(mapQuotaToApi),
    pagination: {
      totalItems: result.total,
      totalPages: Math.ceil(result.total / result.limit) || 1,
      currentPage: result.page,
      itemsPerPage: result.limit
    }
  }
}
