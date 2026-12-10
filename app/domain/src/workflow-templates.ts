import {OrganizationId, isOrganizationId} from "./shared"
import * as E from "fp-ts/Either"
import {Either, isLeft, left, right} from "fp-ts/Either"
import {pipe} from "fp-ts/function"
import {ApprovalRule, ApprovalRuleFactory, ApprovalRuleValidationError} from "./approval-rules"
import {WorkflowAction, WorkflowActionValidationError, validateWorkflowActions} from "./workflow-actions"
import {MembershipWithGroupRef, UnconstrainedBoundRole} from "@domain"
import {PrefixUnion, getStringAsEnum, isUUIDv7} from "@utils"
import {v7 as uuidv7} from "uuid"

export const WORKFLOW_TEMPLATE_NAME_MAX_LENGTH = 512
export const WORKFLOW_TEMPLATE_DESCRIPTION_MAX_LENGTH = 2048
export const MAX_EXPIRES_IN_HOURS = 8760 // 1 year

/**
 * Workflow template lifecycle status.
 */
export enum WorkflowTemplateStatus {
  /**
   * Template can be referenced to create new workflows.
   * There can be only one active workflow template with the same name.
   */
  ACTIVE = "ACTIVE",
  /**
   * Template has been deprecated but there are still active workflows.
   * Cannot be referenced for new workflows. This intermediate status is used internally
   * to handle the deprecation asynchronously if the user requested the cancellation of the active
   * workflows.
   */
  PENDING_DEPRECATION = "PENDING_DEPRECATION",
  /**
   * Template cannot be referenced for new workflows. Voting may still be allowed
   * depending on user settings when deprecation was requested.
   */
  DEPRECATED = "DEPRECATED"
}

export type WorkflowTemplate = Readonly<WorkflowTemplateData & WorkflowTemplateLogic>

interface WorkflowTemplateData {
  id: string
  organizationId: OrganizationId
  name: string
  version: number
  description?: string
  approvalRule: ApprovalRule
  actions: ReadonlyArray<WorkflowAction>
  defaultExpiresInHours?: number
  status: WorkflowTemplateStatus
  allowVotingOnDeprecatedTemplate: boolean
  spaceId: string
  createdAt: Date
  updatedAt: Date
}

export type WorkflowTemplateSummary = Pick<
  WorkflowTemplateData,
  | "id"
  | "organizationId"
  | "name"
  | "version"
  | "description"
  | "status"
  | "createdAt"
  | "updatedAt"
  | "defaultExpiresInHours"
>

type WorkflowTemplateSummaryInput = Omit<WorkflowTemplateSummary, "organizationId" | "status"> & {
  readonly organizationId: string
  readonly status: string
}

export type WorkflowTemplateCantVoteReason =
  "entity_not_in_required_group" | "workflow_template_not_active" | "entity_not_eligible_to_vote"

interface WorkflowTemplateLogic {
  /**
   * Checks if an entity is eligible to vote on a workflow created from this template.
   *
   * @param memberships The group memberships of the entity.
   * @param entityRoles The roles and permissions currently assigned to the entity.
   * @param votedForGroups Optional list of specific group IDs being voted for.
   * @returns Either a reason why the entity cannot vote, or a success object.
   */
  canVote(
    memberships: ReadonlyArray<MembershipWithGroupRef>,
    entityRoles: ReadonlyArray<UnconstrainedBoundRole>,
    votedForGroups?: ReadonlyArray<string>
  ): Either<WorkflowTemplateCantVoteReason | "inconsistent_memberships", {canVote: true; requireHighPrivilege: boolean}>
}

export type WorkflowTemplateValidationError =
  | PrefixUnion<"workflow_template", UnprefixedWorkflowTemplateValidationError>
  | ApprovalRuleValidationError
  | WorkflowActionValidationError

type UnprefixedWorkflowTemplateValidationError =
  | "name_empty"
  | "name_too_long"
  | "name_invalid_characters"
  | "description_too_long"
  | "update_before_create"
  | "expires_in_hours_invalid"
  | "status_invalid"
  | "version_invalid_number"
  | "version_too_long"
  | "version_invalid_format"
  | "space_id_invalid_uuid"
  | "organization_id_invalid_uuid"

export type WorkflowTemplateDeprecationError =
  "workflow_template_not_active" | "workflow_template_not_pending_deprecation"

type UserModifiableAttributes = Pick<WorkflowTemplate, "defaultExpiresInHours" | "description"> & {
  actions?: unknown
  approvalRule?: unknown
}

export class WorkflowTemplateFactory {
  static validateSummary(
    data: WorkflowTemplateSummaryInput
  ): Either<WorkflowTemplateValidationError, WorkflowTemplateSummary> {
    return pipe(
      E.Do,
      E.bindW("organizationId", () => validateOrganizationId(data.organizationId)),
      E.bindW("name", () => validateWorkflowTemplateName(data.name)),
      E.bindW("version", () => validateWorkflowTemplateVersion(data.version)),
      E.bindW("description", () => validateWorkflowTemplateDescription(data.description)),
      E.bindW("status", () => validateWorkflowTemplateStatus(data.status)),
      E.chainFirstW(() => validateExpiresInHours(data.defaultExpiresInHours)),
      E.chainFirstW(() => validateCreatedBeforeUpdated(data.createdAt, data.updatedAt)),
      E.map(({organizationId, name, version, description, status}) => ({
        ...data,
        organizationId,
        name,
        version,
        description,
        status
      }))
    )
  }

  /**
   * Validates partial attributes for workflow template updates.
   * Only validates attributes that are defined in the partial object.
   * @param partialData Partial workflow template data to validate.
   * @returns Either a validation error or void if valid.
   */
  static validateAttributes(
    partialData: Partial<UserModifiableAttributes>
  ): Either<WorkflowTemplateValidationError, Partial<UserModifiableAttributes>> {
    if (partialData.description !== undefined) {
      const descriptionValidation = validateWorkflowTemplateDescription(partialData.description)
      if (isLeft(descriptionValidation)) return descriptionValidation
    }

    if (partialData.approvalRule !== undefined) {
      const ruleValidation = ApprovalRuleFactory.validate(partialData.approvalRule)
      if (isLeft(ruleValidation)) return ruleValidation
    }

    if (partialData.actions !== undefined) {
      const actionsValidation = validateWorkflowActions(partialData.actions)
      if (isLeft(actionsValidation)) return actionsValidation
    }

    if (partialData.defaultExpiresInHours !== undefined) {
      const expiresValidation = validateExpiresInHours(partialData.defaultExpiresInHours)
      if (isLeft(expiresValidation)) return expiresValidation
    }

    return right({
      ...(partialData.description !== undefined && {description: partialData.description}),
      ...(partialData.approvalRule !== undefined && {approvalRule: partialData.approvalRule}),
      ...(partialData.actions !== undefined && {actions: partialData.actions}),
      ...(partialData.defaultExpiresInHours !== undefined && {defaultExpiresInHours: partialData.defaultExpiresInHours})
    })
  }

  /**
   * Validates an existing WorkflowTemplate object.
   * @param data The WorkflowTemplate object to validate.
   * @returns Either a validation error or the valid WorkflowTemplate object.
   */
  static validate(
    data: Parameters<typeof WorkflowTemplateFactory.createWorkflowTemplate>[0]
  ): Either<WorkflowTemplateValidationError, WorkflowTemplate> {
    return WorkflowTemplateFactory.createWorkflowTemplate(data)
  }

  /**
   * Creates a new WorkflowTemplate object with validation.
   * Generates a UUID and sets the creation timestamp.
   * @param data Request data for creating a workflow template.
   * @returns Either a validation error or the newly created WorkflowTemplate object.
   */
  static newWorkflowTemplate(
    data: Omit<
      Parameters<typeof WorkflowTemplateFactory.validate>[0],
      "id" | "createdAt" | "updatedAt" | "deletedAt" | "status" | "allowVotingOnDeprecatedTemplate" | "version"
    > & {version?: number}
  ): Either<WorkflowTemplateValidationError, WorkflowTemplate> {
    const uuid = uuidv7()
    const now = new Date()
    const template = {
      ...data,
      id: uuid,
      version: data.version ?? 1,
      status: WorkflowTemplateStatus.ACTIVE,
      allowVotingOnDeprecatedTemplate: true,
      createdAt: now,
      updatedAt: now
    }

    return WorkflowTemplateFactory.validate(template)
  }

  /**
   * Performs the core validation logic for a WorkflowTemplate object.
   * @param data The WorkflowTemplate object data.
   * @returns Either a validation error or the validated WorkflowTemplate object.
   */
  private static createWorkflowTemplate(
    data: Omit<WorkflowTemplateData, "approvalRule" | "actions" | "status" | "organizationId"> & {
      organizationId: string
      approvalRule: unknown
      actions: unknown
      status: string
    }
  ): Either<WorkflowTemplateValidationError, WorkflowTemplate> {
    return pipe(
      E.Do,
      E.bindW("name", () => validateWorkflowTemplateName(data.name)),
      E.bindW("organizationId", () => validateOrganizationId(data.organizationId)),
      E.bindW("version", () => validateWorkflowTemplateVersion(data.version)),
      E.bindW("description", () => validateWorkflowTemplateDescription(data.description)),
      E.bindW("approvalRule", () => ApprovalRuleFactory.validate(data.approvalRule)),
      E.bindW("actions", () => validateWorkflowActions(data.actions)),
      E.bindW("defaultExpiresInHours", () => validateExpiresInHours(data.defaultExpiresInHours)),
      E.bindW("status", () => validateWorkflowTemplateStatus(data.status)),
      E.bindW("spaceId", () => validateSpaceId(data.spaceId)),
      E.chainFirstW(() => validateCreatedBeforeUpdated(data.createdAt, data.updatedAt)),
      E.map(
        ({
          name,
          organizationId,
          version,
          description,
          approvalRule,
          actions,
          defaultExpiresInHours,
          status,
          spaceId
        }) => {
          const workflowTemplateData: WorkflowTemplateData = {
            ...data,
            organizationId,
            name,
            version,
            description,
            approvalRule,
            actions,
            defaultExpiresInHours,
            status,
            spaceId
          }

          return {
            ...workflowTemplateData,
            canVote: (
              memberships: ReadonlyArray<MembershipWithGroupRef>,
              entityRoles: ReadonlyArray<UnconstrainedBoundRole>,
              votedForGroups?: ReadonlyArray<string>
            ) => canVote(workflowTemplateData, memberships, entityRoles, votedForGroups)
          }
        }
      )
    )
  }
}

function validateWorkflowTemplateName(name: string): Either<WorkflowTemplateValidationError, string> {
  if (!name || name.trim().length === 0) return E.left("workflow_template_name_empty")
  if (name.length > WORKFLOW_TEMPLATE_NAME_MAX_LENGTH) return E.left("workflow_template_name_too_long")
  // String must start and end with a letter or number
  // String can only contain letters, numbers, hyphens and spaces
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_\-\s]+[a-zA-Z0-9]$/.test(name))
    return E.left("workflow_template_name_invalid_characters")

  return E.right(name)
}

function validateOrganizationId(organizationId: string): Either<WorkflowTemplateValidationError, OrganizationId> {
  if (!isOrganizationId(organizationId)) return left("workflow_template_organization_id_invalid_uuid")
  return right(organizationId)
}

function validateWorkflowTemplateDescription(
  description: string | undefined
): Either<WorkflowTemplateValidationError, string | undefined> {
  if (description === undefined) return E.right(undefined)
  if (description.length > WORKFLOW_TEMPLATE_DESCRIPTION_MAX_LENGTH)
    return E.left("workflow_template_description_too_long")

  return E.right(description)
}

function validateExpiresInHours(hours: unknown): Either<WorkflowTemplateValidationError, number | undefined> {
  if (hours === undefined) return right(undefined)
  if (typeof hours !== "number" || !Number.isInteger(hours) || hours < 1 || hours > MAX_EXPIRES_IN_HOURS)
    return left("workflow_template_expires_in_hours_invalid")

  return right(hours)
}

function validateWorkflowTemplateStatus(
  status: string
): Either<WorkflowTemplateValidationError, WorkflowTemplateStatus> {
  const enumStatus = getStringAsEnum(status, WorkflowTemplateStatus)
  if (enumStatus === undefined) return left("workflow_template_status_invalid")
  return right(enumStatus)
}

function validateWorkflowTemplateVersion(
  version: number
): Either<WorkflowTemplateValidationError, WorkflowTemplate["version"]> {
  if (typeof version !== "number" || !Number.isInteger(version))
    return E.left("workflow_template_version_invalid_format")

  return version < 1 ? E.left("workflow_template_version_invalid_number") : E.right(version)
}

function validateSpaceId(spaceId: string): Either<WorkflowTemplateValidationError, string> {
  if (!isUUIDv7(spaceId)) return E.left("workflow_template_space_id_invalid_uuid")
  return E.right(spaceId)
}

function validateCreatedBeforeUpdated(createdAt: Date, updatedAt: Date): Either<WorkflowTemplateValidationError, void> {
  if (createdAt > updatedAt) return E.left("workflow_template_update_before_create")
  return E.right(undefined)
}

/**
 * Checks if an entity (user or agent) is eligible to vote on a workflow based on the template.
 *
 * The check involves:
 * 1. Template status: Must be ACTIVE or allow voting on DEPRECATED.
 * 2. Permission check: Entity must have the 'vote' permission for this template.
 * 3. Group membership: Entity must belong to at least one group defined in the template's approval rule.
 * 4. Privilege check: Determines if a high-privilege token (step-up) is required for the vote.
 *
 * @param workflowTemplate The template data being checked.
 * @param memberships The list of groups the entity belongs to, with their associated references.
 * @param entityRoles The roles and permissions currently assigned to the entity.
 * @param votedForGroups Optional list of specific group IDs the entity is casting a vote for.
 * @returns Either a reason why the entity cannot vote, or a success object indicating if high-privilege is required.
 */
function canVote(
  workflowTemplate: WorkflowTemplateData,
  memberships: ReadonlyArray<MembershipWithGroupRef>,
  entityRoles: ReadonlyArray<UnconstrainedBoundRole>,
  votedForGroups?: ReadonlyArray<string>
): Either<WorkflowTemplateCantVoteReason | "inconsistent_memberships", {canVote: true; requireHighPrivilege: boolean}> {
  if (workflowTemplate.status !== WorkflowTemplateStatus.ACTIVE && !workflowTemplate.allowVotingOnDeprecatedTemplate)
    return left("workflow_template_not_active")

  // If memberships is empty, the entity cannot vote because they are not in any required group
  if (memberships.length === 0) return left("entity_not_in_required_group")

  // Infer entityType from the first membership
  const firstMembership = memberships[0]

  if (firstMembership === undefined) return left("entity_not_in_required_group")

  const entityType = firstMembership.getEntityType()
  const entityId = firstMembership.getEntityId()

  // Validate that all memberships belong to the same entity
  const consistentMemberships = memberships.every(m => m.getEntityType() === entityType && m.getEntityId() === entityId)
  if (!consistentMemberships) return left("inconsistent_memberships")

  // Check if entity has vote permission for this workflow template (hierarchical check)
  const hasVotePermission = hasVotePermissionForWorkflowTemplate(workflowTemplate, entityRoles)
  if (!hasVotePermission) return left("entity_not_eligible_to_vote")

  const votingGroups = new Set(workflowTemplate.approvalRule.getVotingGroupIds())

  // Is it possible to vote if at least one of the membership group is listed in approval rules
  const hasValidMembership = memberships.some(membership => votingGroups.has(membership.groupId))

  if (!hasValidMembership) return left("entity_not_in_required_group")

  const targetGroups = votedForGroups ?? memberships.map(m => m.groupId)
  const requireHighPrivilege =
    entityType === "agent" ? false : workflowTemplate.approvalRule.isHighPrivilegeRequired(targetGroups)

  return right({
    canVote: true,
    requireHighPrivilege
  })
}

/**
 * Helper function that checks if an entity has the 'vote' permission for a specific workflow template.
 * The check is hierarchical: it searches for the permission at the organization level,
 * the space level, or the individual template level.
 *
 * @param workflowTemplate The template containing 'id' and 'spaceId'.
 * @param entityRoles The roles assigned to the entity.
 * @returns True if the entity has a role that allows voting on this template.
 */
function hasVotePermissionForWorkflowTemplate(
  workflowTemplate: WorkflowTemplateData,
  entityRoles: ReadonlyArray<UnconstrainedBoundRole>
): boolean {
  const templateName = workflowTemplate.name
  const parentSpaceId = workflowTemplate.spaceId

  return entityRoles.some(role => {
    if (role.resourceType !== "workflow_template" || !role.permissions.includes("vote")) return false

    // Check org-level vote permission
    if (role.scope.type === "org") return true

    // Check space-level vote permission
    if (role.scope.type === "space" && role.scope.spaceId === parentSpaceId) return true

    // Check workflow template-level vote permission
    if (role.scope.type === "workflow_template" && role.scope.templateName === templateName) return true

    return false
  })
}

/**
 * Marks a template for deprecation by transitioning it to PENDING_DEPRECATION status.
 * @param template The active workflow template to deprecate
 * @param cancelWorkflows Whether to cancel active workflows using this template.
 *                        If false, voting remains allowed on deprecated template.
 * @returns The updated template with PENDING_DEPRECATION status or validation errors
 */
export function markTemplateForDeprecation(
  template: WorkflowTemplate,
  cancelWorkflows: boolean
): Either<WorkflowTemplateValidationError | WorkflowTemplateDeprecationError, WorkflowTemplate> {
  if (template.status !== WorkflowTemplateStatus.ACTIVE) return E.left("workflow_template_not_active")

  const updatedTemplate: WorkflowTemplate = {
    ...template,
    status: WorkflowTemplateStatus.PENDING_DEPRECATION,
    allowVotingOnDeprecatedTemplate: !cancelWorkflows,
    updatedAt: new Date()
  }

  return WorkflowTemplateFactory.validate(updatedTemplate)
}

export function markTemplateAsDeprecated(
  template: WorkflowTemplate
): Either<WorkflowTemplateValidationError | WorkflowTemplateDeprecationError, WorkflowTemplate> {
  if (template.status !== WorkflowTemplateStatus.PENDING_DEPRECATION)
    return left("workflow_template_not_pending_deprecation")

  const updatedTemplate = {
    ...template,
    status: WorkflowTemplateStatus.DEPRECATED,
    updatedAt: new Date()
  }

  return WorkflowTemplateFactory.validate(updatedTemplate)
}

export function getMostRecentVersionFromTuples<T>(
  tuples: ReadonlyArray<T & {version: number}>
): Either<"empty_array", T> {
  if (tuples.length === 0) return left("empty_array")

  const mostRecent = tuples.reduce((mostRecent, current) => {
    return current.version > mostRecent.version ? current : mostRecent
  })

  return right(mostRecent)
}
