import {HttpException, HttpStatus, Logger} from "@nestjs/common"

export interface ErrorPayload {
  message: string
  code: string
}

export function generateErrorPayload(code: string, message: string): ErrorPayload {
  if (code.trim().length < 0) throw Error("Code can not be an empty string")

  return {
    message,
    code
  }
}

const authorityResourceNotFound = () =>
  new HttpException(generateErrorPayload("RESOURCE_NOT_FOUND", "Resource not found"), HttpStatus.NOT_FOUND)

const invalidAuthorityCredential = () =>
  new HttpException(
    generateErrorPayload("INVALID_CREDENTIAL", "Credential is no longer active"),
    HttpStatus.UNAUTHORIZED
  )

const authorityPermissionDenied = () =>
  new HttpException(generateErrorPayload("PERMISSION_DENIED", "Permission denied"), HttpStatus.FORBIDDEN)

const authorityStorageFailure = (error: string) => {
  Logger.error(`Authority evaluation failed: ${error}`, "ErrorMapper")
  return new HttpException(
    generateErrorPayload("UNKNOWN_ERROR", "Internal server error"),
    HttpStatus.INTERNAL_SERVER_ERROR
  )
}

const authorityErrorHandlers = {
  organization_context_changed: () =>
    new HttpException(
      generateErrorPayload("ORGANIZATION_CONTEXT_CHANGED", "Organization context changed"),
      HttpStatus.CONFLICT
    ),
  organization_suspended: () =>
    new HttpException(generateErrorPayload("ORGANIZATION_SUSPENDED", "Organization is suspended"), HttpStatus.LOCKED),
  organization_deleting: authorityResourceNotFound,
  organization_not_found: authorityResourceNotFound,
  resource_not_found: authorityResourceNotFound,
  invalid_credential: invalidAuthorityCredential,
  account_not_found: invalidAuthorityCredential,
  permission_denied: authorityPermissionDenied,
  organization_mismatch: authorityPermissionDenied,
  repository_dependency_error: authorityStorageFailure,
  storage_unavailable: authorityStorageFailure,
  retry_exhausted: authorityStorageFailure
}

export type MappedAuthorityError = keyof typeof authorityErrorHandlers

export function isAuthorityError(error: string): error is MappedAuthorityError {
  return Object.hasOwn(authorityErrorHandlers, error)
}

/** Maps expected current-authority failures at the HTTP boundary; unrelated errors remain caller-owned. */
export function mapAuthorityError(error: MappedAuthorityError): HttpException {
  return authorityErrorHandlers[error](error)
}
