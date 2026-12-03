import {randomOrgId} from "@test/organization-id"
import {WorkflowActionWebhookTaskFactory} from "../src/workflow-tasks/webhook-task"
import {TaskStatus} from "../src/workflow-tasks/base"
import {ResponseBodyStatus} from "../src/http"
import {WebhookActionHttpMethod} from "../src/workflow-actions"

describe("WorkflowActionWebhookTaskFactory", () => {
  const baseTaskData = {
    id: "018d9f1b-5b5c-7d9a-8e5f-1a2b3c4d5e6f",
    organizationId: randomOrgId(),
    workflowId: "018d9f1b-5b5c-7d9a-8e5f-1a2b3c4d5e6f",
    url: "https://example.com/webhook",
    method: WebhookActionHttpMethod.POST,
    retryCount: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    status: TaskStatus.READY
  }

  it("retains the response when validating a completed task", () => {
    // Given
    const response = {status: 200, bodyStatus: ResponseBodyStatus.OK, body: "delivered"}
    const data = {...baseTaskData, status: TaskStatus.SUCCEEDED, response}

    // When
    const result = WorkflowActionWebhookTaskFactory.validate(data)

    // Expect
    expect(result).toBeRightOf(expect.objectContaining({response}))
  })

  it("rejects a completed webhook task without an HTTP response", () => {
    // Given
    const data = {...baseTaskData, status: TaskStatus.SUCCEEDED}

    // When
    const result = WorkflowActionWebhookTaskFactory.validate(data)

    // Expect
    expect(result).toBeLeftOf("workflow_action_webhook_task_response_invalid")
  })

  it("should fail validation if headers contains non-string values", () => {
    // Given
    const data = {
      ...baseTaskData,
      headers: {
        "Content-Type": "application/json",
        "X-Retry-Count": 3
      }
    }

    // When
    const result = WorkflowActionWebhookTaskFactory.validate(data)

    // Expect
    expect(result).toBeLeftOf("workflow_action_webhook_task_headers_invalid")
  })

  it("should fail validation if headers is not an object", () => {
    // Given
    const data = {
      ...baseTaskData,
      headers: "invalid"
    }

    // When
    const result = WorkflowActionWebhookTaskFactory.validate(data)

    // Expect
    expect(result).toBeLeftOf("workflow_action_webhook_task_headers_invalid")
  })

  it("should succeed validation if headers contains only string values", () => {
    // Given
    const data = {
      ...baseTaskData,
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer token"
      }
    }

    const result = WorkflowActionWebhookTaskFactory.validate(data)
    expect(result).toBeRight()
  })

  it("should succeed validation if headers is undefined", () => {
    // Given
    const data = {
      ...baseTaskData,
      headers: undefined
    }

    // When
    const result = WorkflowActionWebhookTaskFactory.validate(data)

    // Expect
    expect(result).toBeRight()
  })
})
