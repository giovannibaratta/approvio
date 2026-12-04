import {HttpException, HttpStatus} from "@nestjs/common"
import {absurd} from "fp-ts/function"
import {OperatorBootstrapError} from "@services/operator-bootstrap/operator-bootstrap.service"
import {generateErrorPayload} from "../error"

type BootstrapHttpError =
  OperatorBootstrapError | "invalid_bootstrap_request" | "invalid_bootstrap_credential" | "bootstrap_disabled"

export function mapOperatorBootstrapError(error: BootstrapHttpError): HttpException {
  switch (error) {
    case "invalid_bootstrap_request":
      return new HttpException(
        generateErrorPayload("INVALID_BOOTSTRAP_REQUEST", "Invalid operator bootstrap request"),
        HttpStatus.BAD_REQUEST
      )
    case "invalid_bootstrap_credential":
      return new HttpException(
        generateErrorPayload("INVALID_BOOTSTRAP_CREDENTIAL", "A valid bootstrap credential is required"),
        HttpStatus.UNAUTHORIZED
      )
    case "bootstrap_disabled":
      return new HttpException(generateErrorPayload("RESOURCE_NOT_FOUND", "Resource not found"), HttpStatus.NOT_FOUND)
    case "bootstrap_already_completed":
      return new HttpException(
        generateErrorPayload("BOOTSTRAP_ALREADY_COMPLETED", "Operator bootstrap has already completed"),
        HttpStatus.CONFLICT
      )
    case "invalid_operator_oidc_provider":
      return new HttpException(
        generateErrorPayload("INVALID_OPERATOR_OIDC_PROVIDER", "Unable to validate the operator OIDC provider"),
        HttpStatus.UNPROCESSABLE_ENTITY
      )
    case "encryption_failed":
    case "bootstrap_storage_unavailable":
    case "storage_unavailable":
    case "retry_exhausted":
    case "concurrency_error":
      return new HttpException(
        generateErrorPayload("BOOTSTRAP_UNAVAILABLE", "Operator bootstrap is unavailable"),
        HttpStatus.SERVICE_UNAVAILABLE
      )
    case "invalid_organization_id":
    case "tenant_context_required":
    case "organization_mismatch":
    case "conflicting_isolation_level":
      return new HttpException(
        generateErrorPayload("UNKNOWN_ERROR", "Internal server error"),
        HttpStatus.INTERNAL_SERVER_ERROR
      )
    default:
      return absurd(error)
  }
}
