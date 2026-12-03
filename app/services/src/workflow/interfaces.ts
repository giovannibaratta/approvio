import type {Versioned} from "../versioned"
import {
  DecoratedWorkflow,
  BoundaryError,
  TenantContext,
  Workflow,
  WorkflowDecoratorSelector,
  WorkflowTemplateValidationError,
  WorkflowValidationError,
  WorkflowExpirationSchedule,
  WorkflowExpirationScheduleValidationError
} from "@domain"
import {UnknownError} from "@services/error"
import {CryptoError} from "@services/encryption/interfaces"
import {RequestorAwareRequest} from "@services/shared/types"
import {TaskEither} from "fp-ts/TaskEither"
import {TransactionError} from "../transaction/interfaces"

export interface WorkflowRepository {
  createWorkflow(
    data: CreateWorkflowRepo
  ): TaskEither<CreateWorkflowRepoError | WorkflowValidationError | WorkflowTemplateValidationError, Workflow>

  /**
   * Get a workflow by its id.
   * @param workflowId The id of the workflow to get.
   * @param includeRef The properties to include in the response.
   * @returns A TaskEither with the workflow or an error.
   */
  getWorkflowById<T extends WorkflowDecoratorSelector>(
    context: TenantContext,
    workflowId: string,
    includeRef?: T
  ): TaskEither<WorkflowGetError, Versioned<DecoratedWorkflow<T>>>

  /**
   * Get a workflow by its name.
   * @param workflowName The name of the workflow to get.
   * @param includeRef The properties to include in the response.
   * @returns A TaskEither with the workflow or an error.
   */
  getWorkflowByName<T extends WorkflowDecoratorSelector>(
    context: TenantContext,
    workflowName: string,
    includeRef?: T
  ): TaskEither<WorkflowGetError, Versioned<DecoratedWorkflow<T>>>

  /**
   * List workflows.
   * @param request The request containing the pagination and the properties to include in the response.
   * @returns A TaskEither with the workflows or an error.
   */
  listWorkflows<TInclude extends WorkflowDecoratorSelector>(
    context: TenantContext,
    request: ListWorkflowsRequestRepo<TInclude>
  ): TaskEither<WorkflowGetError, ListWorkflowsResponseRepo<TInclude>>

  /**
   * Update a workflow. Since the OCC check is not performed, this method should only be used for properties
   * that can be updated concurrently without risk of data corruption.
   * @param workflowId The id of the workflow to update.
   * @param data The data to update the workflow with.
   * @param includeRef The properties to include in the response.
   * @returns A TaskEither with the updated workflow or an error.
   */
  updateWorkflow<T extends WorkflowDecoratorSelector>(
    context: TenantContext,
    workflowId: string,
    data: ConcurrentSafeWorkflowUpdateData,
    includeRef?: T
  ): TaskEither<WorkflowUpdateError, Versioned<DecoratedWorkflow<T>>>

  /**
   * Update a workflow. OCC check is performed before updating the workflow, hence this is always safe to use.
   * In case a concurrent update is detected, the error is returned without modifying the workflow.
   * @param workflowId The id of the workflow to update.
   * @param occCheck The OCC value used to validate the workflow is still in the expected state.
   * @param data The data to update the workflow with.
   * @param includeRef The properties to include in the response.
   * @returns A TaskEither with the updated workflow or an error.
   */
  updateWorkflowConcurrentSafe<T extends WorkflowDecoratorSelector>(
    context: TenantContext,
    workflowId: string,
    occCheck: bigint,
    data: ConcurrentUnsafeWorkflowUpdateData,
    includeRef?: T
  ): TaskEither<WorkflowUpdateError, Versioned<DecoratedWorkflow<T>>>

  countActiveWorkflowsByTemplateId(
    context: TenantContext,
    templateId: string
  ): TaskEither<UnknownError | BoundaryError, number>
  countActiveWorkflows(context: TenantContext): TaskEither<UnknownError | BoundaryError, number>
  getParentWorkflowTemplate(
    context: TenantContext,
    workflowId: string
  ): TaskEither<WorkflowGetParentTemplateError, string>

  /**
   * Finds the IDs of expired workflows that are not in a terminal state and have not been enqueued.
   * @param expiresBefore Exclusive cutoff for workflow expiresAt.
   * @param limit Maximum number of records to return per batch.
   * @returns A TaskEither with an array of workflow IDs or an error.
   */
  findExpiredWorkflows(
    context: TenantContext,
    expiresBefore: Date,
    limit?: number
  ): TaskEither<UnknownError | BoundaryError, string[]>

  /**
   * Marks a list of workflows as pending recalculation.
   * Note: This method intentionally skips the OCC check and does not increment the OCC counter.
   * This is because setting the `recalculationRequired` flag is a safe, idempotent operation
   * that merely signals a background job needs to re-evaluate the workflow. Skipping OCC
   * prevents the sweep job from failing due to race conditions with concurrent active votes.
   * @param workflowIds The IDs of the workflows to mark.
   * @returns A TaskEither indicating success or failure.
   */
  markWorkflowsAsRecalculationRequired(
    context: TenantContext,
    workflowIds: string[]
  ): TaskEither<UnknownError | BoundaryError, void>
}

/** Tenant-scoped scheduling state for workflow expiration sweeps. */
export interface WorkflowExpirationScheduleRepository {
  /**
   * Keep the earliest registered expiration and increment the persistence version on every call.
   */
  registerWorkflowExpiration(context: TenantContext, expiresAt: Date): TaskEither<UnknownError | BoundaryError, void>

  /** Select a due schedule whose previous enqueue is older than scheduledBefore. */
  getDueExpirationSchedule(
    context: TenantContext,
    dueBefore: Date,
    scheduledBefore: Date
  ): TaskEither<
    UnknownError | BoundaryError | WorkflowExpirationScheduleValidationError,
    WorkflowExpirationSchedule | undefined
  >

  /** Atomically record scheduledAt if the schedule is due and eligible for another enqueue. */
  markExpirationSweepScheduled(
    context: TenantContext,
    scheduledAt: Date,
    scheduledBefore: Date
  ): TaskEither<UnknownError | BoundaryError, boolean>

  getExpirationScheduleVersion(context: TenantContext): TaskEither<UnknownError | BoundaryError, bigint>

  getNextWorkflowExpiration(context: TenantContext): TaskEither<UnknownError | BoundaryError, Date | null>

  completeExpirationSchedule(
    context: TenantContext,
    expectedVersion: bigint,
    nextSweepAt: Date | null,
    sweptAt: Date
  ): TaskEither<UnknownError | BoundaryError | "concurrency_error", void>
}

export const WORKFLOW_EXPIRATION_SCHEDULE_REPOSITORY_TOKEN = Symbol("WORKFLOW_EXPIRATION_SCHEDULE_REPOSITORY_TOKEN")

export type WorkflowGetParentTemplateError = BoundaryError | "workflow_not_found" | UnknownError

export type WorkflowGetError =
  | BoundaryError
  | "workflow_not_found"
  | WorkflowValidationError
  | WorkflowTemplateValidationError
  | CryptoError
  | UnknownError
  | TransactionError

export type WorkflowUpdateError =
  | BoundaryError
  | "workflow_not_found"
  | "concurrency_error"
  | WorkflowValidationError
  | WorkflowTemplateValidationError
  | CryptoError
  | UnknownError
  | TransactionError

export type CreateWorkflowRepoError = BoundaryError | UnknownError | "workflow_already_exists"
export type CreateWorkflowRepo = {
  workflow: Workflow
}

export type CreateWorkflowError =
  | WorkflowValidationError
  | WorkflowTemplateValidationError
  | CreateWorkflowRepoError
  | "quota_exceeded"
  | "quota_check_error"
  | TransactionError

export interface CreateWorkflowRequest extends RequestorAwareRequest {
  workflowData: {
    name: string
    description?: string
    workflowTemplateId: string
  }
}

export type ConcurrentSafeWorkflowUpdateData = Pick<Workflow, "recalculationRequired" | "updatedAt">
export type ConcurrentUnsafeWorkflowUpdateData = Partial<Pick<Workflow, "status" | "recalculationRequired">> &
  Pick<Workflow, "updatedAt">

export type WorkflowSortParam = "createdAt" | "updatedAt"
export type SortOrder = "asc" | "desc"

export interface WorkflowSort {
  param: WorkflowSortParam
  order: SortOrder
}

export interface ListWorkflowsRequestRepo<TInclude extends WorkflowDecoratorSelector> {
  pagination?: {
    page: number
    limit: number
  }
  include?: TInclude
  sort?: WorkflowSort[]
  filters?: {
    includeOnlyNonTerminalState?: boolean
    workflowTemplateId?: string
    workflowTemplateName?: string
    includeGroups?: string[]
  }
}

export interface ListWorkflowsRequest<TInclude extends WorkflowDecoratorSelector>
  extends RequestorAwareRequest, Omit<ListWorkflowsRequestRepo<TInclude>, "filters" | "sort" | "pagination"> {
  pagination?: {page?: number; limit?: number}
  filters?: {
    includeOnlyNonTerminalState?: boolean
    workflowTemplateIdentifier?: string
    includeGroups?: string[]
  }
  sort?: WorkflowSort[]
}

export interface ListWorkflowsResponseRepo<TInclude extends WorkflowDecoratorSelector> {
  workflows: ReadonlyArray<Versioned<DecoratedWorkflow<TInclude>>>
  total: number
}

export interface ListWorkflowsResponse<TInclude extends WorkflowDecoratorSelector> {
  workflows: ReadonlyArray<DecoratedWorkflow<TInclude>>
  pagination: {
    total: number
    page: number
    limit: number
  }
}

export const WORKFLOW_REPOSITORY_TOKEN = Symbol("WORKFLOW_REPOSITORY_TOKEN")
