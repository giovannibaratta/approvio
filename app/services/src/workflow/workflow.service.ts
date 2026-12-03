import type {Versioned} from "../versioned"
import {
  Workflow,
  DecoratedWorkflow,
  WorkflowDecoratorSelector,
  WorkflowFactory,
  WorkflowTemplateSummary,
  TenantContext,
  WorkflowValidationError
} from "@domain"
import {Inject, Injectable} from "@nestjs/common"
import {
  WORKFLOW_TEMPLATE_REPOSITORY_TOKEN,
  WorkflowTemplateSummaryGetError,
  WorkflowTemplateRepository
} from "../workflow-template/interfaces"
import {isUUIDv7} from "@utils"
import * as TE from "fp-ts/TaskEither"
import {TaskEither} from "fp-ts/TaskEither"
import {pipe} from "fp-ts/function"
import {QuotaService} from "@services/quota/quota.service"
import {TRANSACTION_MANAGER_TOKEN, TenantTransactionManager} from "@services/transaction/interfaces"
import {inTransaction} from "@services/transaction/in-transaction"
import {
  CreateWorkflowError,
  CreateWorkflowRepo,
  CreateWorkflowRequest,
  WORKFLOW_REPOSITORY_TOKEN,
  WorkflowGetError,
  WorkflowRepository,
  ListWorkflowsRequest,
  ListWorkflowsRequestRepo,
  ListWorkflowsResponse,
  WORKFLOW_EXPIRATION_SCHEDULE_REPOSITORY_TOKEN,
  WorkflowExpirationScheduleRepository
} from "./interfaces"

@Injectable()
export class WorkflowService {
  constructor(
    @Inject(WORKFLOW_REPOSITORY_TOKEN)
    private readonly workflowRepo: WorkflowRepository,
    @Inject(WORKFLOW_TEMPLATE_REPOSITORY_TOKEN)
    private readonly workflowTemplateRepo: WorkflowTemplateRepository,
    private readonly quotaService: QuotaService,
    @Inject(TRANSACTION_MANAGER_TOKEN)
    private readonly transactionManager: TenantTransactionManager,
    @Inject(WORKFLOW_EXPIRATION_SCHEDULE_REPOSITORY_TOKEN)
    private readonly expirationScheduleRepo: WorkflowExpirationScheduleRepository
  ) {}

  /**
   * Creates a new workflow.
   * @param request The request containing the workflow data and the requestor.
   * @returns A TaskEither with the created workflow or an error.
   */
  createWorkflow(
    request: CreateWorkflowRequest
  ): TaskEither<CreateWorkflowError | WorkflowTemplateSummaryGetError, Workflow> {
    // Wrap repo call in a lambda to preserve `this` context
    const persistWorkflow = (data: CreateWorkflowRepo) => this.workflowRepo.createWorkflow(data)

    const getWorkflowTemplate = (
      request: CreateWorkflowRequest
    ): TaskEither<WorkflowTemplateSummaryGetError, WorkflowTemplateSummary> => {
      return this.transactionManager.execute(request, () =>
        this.workflowTemplateRepo.getWorkflowTemplateSummaryById(request, request.workflowData.workflowTemplateId)
      )
    }

    const validateAndCreateWorkflow = (
      template: WorkflowTemplateSummary,
      request: CreateWorkflowRequest
    ): TaskEither<WorkflowValidationError, Workflow> => {
      const {workflowData} = request

      const expiresAt = template.defaultExpiresInHours
        ? new Date(Date.now() + template.defaultExpiresInHours * 60 * 60 * 1000)
        : new Date(Date.now() + DEFAULT_EXPIRES_IN_MS)

      const workflow = WorkflowFactory.newWorkflow({...workflowData, expiresAt, organizationId: request.organizationId})
      return TE.fromEither(workflow)
    }

    const checkQuota = () =>
      pipe(
        this.quotaService.isQuotaAvailable(
          {type: "WorkflowTemplate", identifier: request.workflowData.workflowTemplateId},
          "MAX_CONCURRENT_WORKFLOWS",
          request,
          1
        ),
        TE.mapLeft(() => "quota_check_error" as const),
        TE.chainW(isAvailable => (isAvailable ? TE.right(undefined) : TE.left("quota_exceeded" as const)))
      )

    return pipe(
      getWorkflowTemplate(request),
      inTransaction(this.transactionManager, request, template =>
        pipe(
          checkQuota(),
          TE.chainW(() => validateAndCreateWorkflow(template, request)),
          TE.chainW(workflow => persistWorkflow({workflow})),
          TE.chainFirstW(workflow =>
            this.expirationScheduleRepo.registerWorkflowExpiration(request, workflow.expiresAt)
          )
        )
      )
    )
  }

  /**
   * Gets a workflow by its ID or name.
   * Note: If recalculationRequired is true, the status may be stale (recalculation in progress).
   * @param identifier The ID (UUID) or name of the workflow.
   * @param includeRef The references to include in the result.
   * @returns A TaskEither with the workflow or an error.
   */
  getWorkflowByIdentifier<T extends WorkflowDecoratorSelector>(
    context: TenantContext,
    identifier: string,
    includeRef?: T
  ): TaskEither<WorkflowGetError, Versioned<DecoratedWorkflow<T>>> {
    const isUuid = isUUIDv7(identifier)

    const repoGetWorkflow = (value: string) =>
      isUuid
        ? this.workflowRepo.getWorkflowById(context, value, includeRef)
        : this.workflowRepo.getWorkflowByName(context, value, includeRef)

    return this.transactionManager.execute<WorkflowGetError, Versioned<DecoratedWorkflow<T>>>(context, () =>
      pipe(identifier, TE.right, TE.chainW(repoGetWorkflow))
    )
  }

  /**
   * Lists workflows with pagination.
   * @param request The request containing pagination and include options.
   * @returns A TaskEither with the list of workflows or an error.
   */
  listWorkflows<T extends WorkflowDecoratorSelector>(
    request: ListWorkflowsRequest<T>
  ): TaskEither<WorkflowGetError, ListWorkflowsResponse<T>> {
    const filters = request.filters
      ? {
          includeOnlyNonTerminalState: request.filters.includeOnlyNonTerminalState,
          workflowTemplateId:
            request.filters.workflowTemplateIdentifier && isUUIDv7(request.filters.workflowTemplateIdentifier)
              ? request.filters.workflowTemplateIdentifier
              : undefined,
          workflowTemplateName:
            request.filters.workflowTemplateIdentifier && !isUUIDv7(request.filters.workflowTemplateIdentifier)
              ? request.filters.workflowTemplateIdentifier
              : undefined,
          includeGroups: request.filters.includeGroups
        }
      : undefined

    const pagination = {page: request.pagination?.page ?? 1, limit: request.pagination?.limit ?? 20}
    const repoRequest: ListWorkflowsRequestRepo<T> = {
      ...request,
      pagination,
      filters,
      sort: request.sort
    }

    return this.transactionManager.execute(
      request,
      () =>
        pipe(
          this.workflowRepo.listWorkflows(request, repoRequest),
          TE.map(({workflows, total}) => ({
            workflows,
            pagination: {...pagination, total}
          }))
        ),
      {isolationLevel: "RepeatableRead"}
    )
  }
}

const DEFAULT_EXPIRES_IN_MS = 30 * 24 * 60 * 60 * 1000 // 30 days
