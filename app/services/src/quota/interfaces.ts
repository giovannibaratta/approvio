import type {Versioned} from "../versioned"
import {
  BoundaryError,
  Quota,
  QuotaIdentifier,
  QuotaValidationError,
  SupportedQuotaType,
  NodeType,
  TenantContext
} from "@domain"
import {ConcurrentModificationError, UnknownError, PaginationError, AuthorizationError} from "@services/error"
import {PrefixUnion} from "@utils"
import {TaskEither} from "fp-ts/TaskEither"
import {UserGetError} from "../user/interfaces"
import {FindVotesError} from "../vote/interfaces"
import {OrganizationPlanTierError} from "../tenancy/interfaces"
import {TransactionError} from "../transaction/interfaces"

export type QuotaGetError =
  BoundaryError | TransactionError | PrefixUnion<"quota", "not_found" | UnknownError> | QuotaValidationError
export type QuotaCreateError =
  | BoundaryError
  | TransactionError
  | PrefixUnion<"quota", UnknownError | "already_exists">
  | QuotaValidationError
  | AuthorizationError
export type QuotaUpdateError =
  | PrefixUnion<"quota", UnknownError | ConcurrentModificationError | "not_found">
  | BoundaryError
  | TransactionError
  | QuotaValidationError
  | AuthorizationError
export type QuotaListError =
  BoundaryError | TransactionError | PaginationError | PrefixUnion<"quota", UnknownError> | QuotaValidationError
export type QuotaDeleteError =
  BoundaryError | TransactionError | PrefixUnion<"quota", "not_found" | UnknownError> | AuthorizationError
export type QuotaUsageError = UnknownError | UserGetError | FindVotesError
export type QuotaCheckError = QuotaGetError | QuotaUsageError | "quota_unsupported_quota_type_for_node"
export type EffectiveQuotasError = QuotaListError | OrganizationPlanTierError | AuthorizationError | "quota_not_found"

export type ListQuotasFilter = {
  readonly nodeType?: NodeType
  readonly quotaType?: SupportedQuotaType
  readonly nodeIdentifier?: string
}

export interface ListQuotasResult {
  readonly items: Quota[]
  readonly total: number
  readonly page: number
  readonly limit: number
}

export interface QuotaRepository {
  getQuota(context: TenantContext, identifier: QuotaIdentifier): TaskEither<QuotaGetError, Versioned<Quota>>
  getQuotaById(context: TenantContext, id: string): TaskEither<QuotaGetError, Versioned<Quota>>
  createQuota(context: TenantContext, quota: Quota): TaskEither<QuotaCreateError, Versioned<Quota>>
  updateQuota(context: TenantContext, quota: Quota, occCheck: bigint): TaskEither<QuotaUpdateError, Versioned<Quota>>
  deleteQuota(context: TenantContext, id: string): TaskEither<QuotaDeleteError, void>
  listQuotas(
    context: TenantContext,
    page: number,
    limit: number,
    filter?: ListQuotasFilter
  ): TaskEither<QuotaListError, ListQuotasResult>
}
export const QUOTA_REPOSITORY_TOKEN = Symbol("QUOTA_REPOSITORY_TOKEN")
