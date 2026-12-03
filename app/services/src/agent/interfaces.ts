import type {Versioned} from "../versioned"
import {Agent, AgentValidationError, AgentCreationError, BoundaryError, TenantContext} from "@domain"
import {AuthorizationError, ConcurrentModificationError, UnknownError} from "@services/error"
import {TaskEither} from "fp-ts/TaskEither"
import {ExecutionError} from "@services/transaction/interfaces"
import {TenantOperationError} from "../tenancy/interfaces"

export type AgentKeyDecodeError = "agent_key_decode_error"

export type AgentCreateError =
  | BoundaryError
  | ExecutionError
  | "agent_name_already_exists"
  | AgentKeyDecodeError
  | AgentValidationError
  | UnknownError

export type AgentGetError =
  BoundaryError | ExecutionError | "agent_not_found" | AgentKeyDecodeError | AgentValidationError | UnknownError
export type AgentUpdateError = AgentGetError | ConcurrentModificationError

export type AgentRegistrationError = AgentCreationError | AgentCreateError | AuthorizationError | TenantOperationError

export const AGENT_REPOSITORY_TOKEN = "AGENT_REPOSITORY_TOKEN"

export interface AgentRepository {
  persistAgent(agent: Agent): TaskEither<AgentCreateError, Agent>
  getAgentById(context: TenantContext, agentId: string): TaskEither<AgentGetError, Versioned<Agent>>
  getAgentByName(context: TenantContext, agentName: string): TaskEither<AgentGetError, Versioned<Agent>>
  updateAgent(context: TenantContext, agent: Agent, expectedOcc: bigint): TaskEither<AgentUpdateError, Versioned<Agent>>
}
