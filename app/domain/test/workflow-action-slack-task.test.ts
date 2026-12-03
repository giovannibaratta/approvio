import {randomOrgId} from "@test/organization-id"
import {TaskStatus} from "../src/workflow-tasks/base"
import {WorkflowActionSlackTaskFactory} from "../src/workflow-tasks/slack-task"

describe("Slack webhook destination", () => {
  it("accepts a Slack HTTPS webhook", () => {
    expect(WorkflowActionSlackTaskFactory.isValidSlackWebhookUrl("https://hooks.slack.com/services/example")).toBe(true)
  })

  it.each([
    "http://hooks.slack.com/services/example",
    "https://hooks.slack.com:444/services/example",
    "https://hooks.slack.com.example.com/services/example",
    "https://user@hooks.slack.com/services/example"
  ])("rejects a destination outside the Slack webhook policy", destination => {
    expect(WorkflowActionSlackTaskFactory.isValidSlackWebhookUrl(destination)).toBe(false)
  })
})

describe("Completed Slack task validation", () => {
  it("rejects a completed Slack task without an HTTP response", () => {
    // Given
    const data = {
      id: "018d9f1b-5b5c-7d9a-8e5f-1a2b3c4d5e6f",
      organizationId: randomOrgId(),
      workflowId: "018d9f1b-5b5c-7d9a-8e5f-1a2b3c4d5e6f",
      webhookUrl: "https://hooks.slack.com/services/example",
      status: TaskStatus.SUCCEEDED,
      retryCount: 0,
      createdAt: new Date(),
      updatedAt: new Date()
    }

    // When
    const result = WorkflowActionSlackTaskFactory.validate(data)

    // Expect
    expect(result).toBeLeftOf("workflow_action_slack_task_response_invalid")
  })
})
