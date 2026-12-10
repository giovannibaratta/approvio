import {Either, isLeft, left, right} from "fp-ts/Either"
import {
  DecorableEntity,
  PrefixUnion,
  getStringAsEnum,
  hasOwnProperty,
  isObject,
  isRecordStringString,
  isValidHttpOrHttpsUrl
} from "@utils"
import {
  TaskStatus,
  WorkflowActionTaskData,
  WorkflowActionPendingTaskData,
  WorkflowActionUnresolvedTaskData,
  WorkflowActionCompletedTaskData,
  WorkflowActionErrorTaskData,
  WorkflowActionTaskDecoratorSelector,
  WorkflowActionTaskDecorators,
  WorkflowActionTaskFactory,
  WorkflowActionTaskValidationError
} from "./base"
import {WebhookActionHttpMethod} from "../workflow-actions"
import {ResponseBodyStatus, HttpResponse} from "../http"

export type DecoratedWorkflowActionWebhookTask<T extends WorkflowActionTaskDecoratorSelector> = DecorableEntity<
  WorkflowActionWebhookTaskData,
  WorkflowActionTaskDecorators,
  T
>

export type DecoratedWorkflowActionWebhookPendingTask<T extends WorkflowActionTaskDecoratorSelector> = DecorableEntity<
  WorkflowActionWebhookPendingTaskData,
  WorkflowActionTaskDecorators,
  T
>

export type DecoratedWorkflowActionWebhookCompletedTask<T extends WorkflowActionTaskDecoratorSelector> =
  DecorableEntity<WorkflowActionWebhookCompletedTaskData, WorkflowActionTaskDecorators, T>

export type DecoratedWorkflowActionWebhookErrorTask<T extends WorkflowActionTaskDecoratorSelector> = DecorableEntity<
  WorkflowActionWebhookErrorTaskData,
  WorkflowActionTaskDecorators,
  T
>

export type WorkflowActionWebhookTaskData =
  | WorkflowActionWebhookPendingTaskData
  | WorkflowActionWebhookCompletedTaskData
  | WorkflowActionWebhookErrorTaskData
  | (WorkflowActionWebhookBaseTaskData & WorkflowActionUnresolvedTaskData)

type WorkflowActionWebhookBaseTaskData = WorkflowActionTaskData & {
  url: string
  method: WebhookActionHttpMethod
  headers?: Record<string, string>
  payload?: unknown
}

export type WorkflowActionWebhookPendingTaskData = WorkflowActionWebhookBaseTaskData & WorkflowActionPendingTaskData

type WorkflowActionWebhookCompletedTaskData = WorkflowActionWebhookBaseTaskData &
  WorkflowActionCompletedTaskData & {response: HttpResponse}

type WorkflowActionWebhookErrorTaskData = WorkflowActionWebhookBaseTaskData &
  WorkflowActionErrorTaskData & {
    response?: HttpResponse
  }

export type WorkflowActionWebhookTaskValidationError =
  | WorkflowActionTaskValidationError
  | PrefixUnion<"workflow_action_webhook_task", UnprefixedWorkflowActionWebhookTaskValidationError>

type UnprefixedWorkflowActionWebhookTaskValidationError =
  | "headers_invalid"
  | "method_invalid"
  | "method_missing_or_invalid"
  | "response_invalid"
  | "url_invalid"
  | "url_missing_or_invalid"

export class WorkflowActionWebhookTaskFactory {
  static newWorkflowActionWebhookTask(
    data: Omit<
      WorkflowActionWebhookPendingTaskData,
      "status" | "retryCount" | "createdAt" | "updatedAt" | "errorReason"
    >
  ): Either<WorkflowActionWebhookTaskValidationError, WorkflowActionWebhookPendingTaskData> {
    const now = new Date()

    const entity: WorkflowActionWebhookPendingTaskData = {
      ...data,
      status: TaskStatus.READY,
      retryCount: 0,
      createdAt: now,
      updatedAt: now
    }

    const validated = WorkflowActionWebhookTaskFactory.validate(entity)

    if (isLeft(validated)) return validated

    return right(entity)
  }

  static toFailedWebhook<T extends WorkflowActionTaskDecoratorSelector>(
    task: DecoratedWorkflowActionWebhookTask<T>,
    newData: {
      response: HttpResponse | null
      errorReason: string
    }
  ): Either<WorkflowActionWebhookTaskValidationError, DecoratedWorkflowActionWebhookTask<T>> {
    const newObj = {
      ...task,
      updatedAt: new Date(),
      retryCount: task.retryCount + 1,
      errorReason: newData.errorReason,
      response: newData.response ? newData.response : undefined,
      status: TaskStatus.FAILED
    }

    return WorkflowActionWebhookTaskFactory.validate(newObj)
  }

  static toCompletedWebhook<T extends WorkflowActionTaskDecoratorSelector>(
    task: DecoratedWorkflowActionWebhookTask<T>,
    newData: {
      response: HttpResponse
    }
  ): Either<WorkflowActionWebhookTaskValidationError, DecoratedWorkflowActionWebhookTask<T>> {
    const newObj = {
      ...task,
      updatedAt: new Date(),
      retryCount: task.retryCount,
      response: newData.response,
      errorReason: undefined,
      status: TaskStatus.SUCCEEDED
    }

    return WorkflowActionWebhookTaskFactory.validate(newObj)
  }

  static validate<T extends WorkflowActionTaskDecoratorSelector>(
    dataToBeValidated: unknown
  ): Either<WorkflowActionWebhookTaskValidationError, DecoratedWorkflowActionWebhookTask<T>> {
    if (!isObject(dataToBeValidated)) return left("workflow_action_task_missing_or_invalid_status")

    const eitherBaseTask = WorkflowActionTaskFactory.validate(dataToBeValidated)

    if (isLeft(eitherBaseTask)) return eitherBaseTask

    const baseTask = eitherBaseTask.right

    // baseTask only contains the properties of WorkflowActionTaskData, hence we can not use it
    // to validate the webhook task specific properties

    if (!hasOwnProperty(dataToBeValidated, "method") || typeof dataToBeValidated.method !== "string")
      return left("workflow_action_webhook_task_method_missing_or_invalid")

    const methodValidation = validateMethod(dataToBeValidated.method)
    if (isLeft(methodValidation)) return methodValidation

    if (!hasOwnProperty(dataToBeValidated, "url") || typeof dataToBeValidated.url !== "string")
      return left("workflow_action_webhook_task_url_missing_or_invalid")

    if (!isValidHttpOrHttpsUrl(dataToBeValidated.url)) return left("workflow_action_webhook_task_url_invalid")

    let headers: Record<string, string> | undefined = undefined
    let payload: unknown = undefined

    if (hasOwnProperty(dataToBeValidated, "headers")) {
      if (dataToBeValidated.headers !== undefined && !isRecordStringString(dataToBeValidated.headers))
        return left("workflow_action_webhook_task_headers_invalid")

      headers = dataToBeValidated.headers
    }

    if (hasOwnProperty(dataToBeValidated, "payload")) payload = dataToBeValidated.payload

    const baseWebhookTask: WorkflowActionWebhookBaseTaskData = {
      ...baseTask,
      method: methodValidation.right,
      url: dataToBeValidated.url,
      headers,
      payload
    }

    let validated: Either<WorkflowActionWebhookTaskValidationError, DecoratedWorkflowActionWebhookTask<T>>

    switch (baseWebhookTask.status) {
      case TaskStatus.CLAIMED:
      case TaskStatus.EXECUTING:
      case TaskStatus.RETRY_DUE:
      case TaskStatus.UNKNOWN:
      case TaskStatus.PAUSED:
        validated = right(baseWebhookTask)
        break
      case TaskStatus.READY:
        validated = WorkflowActionWebhookTaskFactory.validateWorkflowActionWebhookPending({
          ...baseWebhookTask,
          status: TaskStatus.READY
        })
        break
      case TaskStatus.FAILED:
        validated = WorkflowActionWebhookTaskFactory.validateWorkflowActionWebhookError({
          ...baseWebhookTask,
          status: TaskStatus.FAILED,
          ...(hasOwnProperty(dataToBeValidated, "response") ? {response: dataToBeValidated.response} : {})
        })
        break
      case TaskStatus.SUCCEEDED:
        validated = WorkflowActionWebhookTaskFactory.validateWorkflowActionWebhookCompleted({
          ...baseWebhookTask,
          status: TaskStatus.SUCCEEDED,
          response: hasOwnProperty(dataToBeValidated, "response") ? dataToBeValidated.response : undefined
        })
        break
    }

    return validated
  }

  private static validateWorkflowActionWebhookCompleted(
    dataToBeValidated: WorkflowActionWebhookBaseTaskData & {
      status: TaskStatus.SUCCEEDED
    } & {[key: string]: unknown}
  ): Either<WorkflowActionWebhookTaskValidationError, WorkflowActionWebhookCompletedTaskData> {
    const responseValidation = validateResponse(dataToBeValidated.response)
    if (isLeft(responseValidation)) return responseValidation

    return right({...dataToBeValidated, response: responseValidation.right})
  }

  private static validateWorkflowActionWebhookPending(
    dataToBeValidated: WorkflowActionWebhookBaseTaskData & {
      status: TaskStatus.READY
    } & {[key: string]: unknown}
  ): Either<WorkflowActionWebhookTaskValidationError, WorkflowActionWebhookPendingTaskData> {
    return right(dataToBeValidated)
  }

  private static validateWorkflowActionWebhookError(
    dataToBeValidated: WorkflowActionWebhookBaseTaskData & {
      status: TaskStatus.FAILED
    } & {[key: string]: unknown}
  ): Either<WorkflowActionWebhookTaskValidationError, WorkflowActionWebhookErrorTaskData> {
    if (hasOwnProperty(dataToBeValidated, "response") && dataToBeValidated.response !== undefined) {
      const responseValidation = validateResponse(dataToBeValidated.response)
      if (isLeft(responseValidation)) return responseValidation
    }

    return right(dataToBeValidated)
  }
}

const validateMethod = (method: string): Either<WorkflowActionWebhookTaskValidationError, WebhookActionHttpMethod> => {
  const enumMethod = getStringAsEnum(method, WebhookActionHttpMethod)
  if (enumMethod === undefined) return left("workflow_action_webhook_task_method_invalid")
  return right(enumMethod)
}

const validateResponse = (response: unknown): Either<WorkflowActionWebhookTaskValidationError, HttpResponse> => {
  if (response === null || response === undefined) return left("workflow_action_webhook_task_response_invalid" as const)
  if (typeof response !== "object") return left("workflow_action_webhook_task_response_invalid" as const)

  const responseAsObject = response as Record<string, unknown>

  if (responseAsObject.status === undefined || typeof responseAsObject.status !== "number")
    return left("workflow_action_webhook_task_response_invalid" as const)

  if (responseAsObject.status < 200 || responseAsObject.status > 599)
    return left("workflow_action_webhook_task_response_invalid" as const)

  if (responseAsObject.bodyStatus === undefined || typeof responseAsObject.bodyStatus !== "string")
    return left("workflow_action_webhook_task_response_invalid" as const)

  const bodyStatus = getStringAsEnum(responseAsObject.bodyStatus, ResponseBodyStatus)
  if (bodyStatus === undefined) return left("workflow_action_webhook_task_response_invalid" as const)

  if (bodyStatus === ResponseBodyStatus.OK || bodyStatus === ResponseBodyStatus.TRUNCATED) {
    if (
      responseAsObject.body === undefined ||
      responseAsObject.body === null ||
      typeof responseAsObject.body !== "string"
    )
      return left("workflow_action_webhook_task_response_invalid" as const)

    return right({status: responseAsObject.status, bodyStatus, body: responseAsObject.body})
  }

  return right({status: responseAsObject.status, bodyStatus})
}
