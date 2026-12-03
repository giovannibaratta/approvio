import type {Versioned} from "../versioned"
import {Agent, AgentFactory, AgentWithPrivateKey, TenantContext} from "@domain"
import {Inject, Injectable} from "@nestjs/common"
import {pipe} from "fp-ts/function"
import * as TE from "fp-ts/TaskEither"
import * as E from "fp-ts/Either"
import {TaskEither} from "fp-ts/TaskEither"
import {AGENT_REPOSITORY_TOKEN, AgentRepository, AgentRegistrationError, AgentGetError} from "./interfaces"
import {AuthenticatedEntity} from "@domain"
import {AuthorizationError} from "@services/error"
import {isUUIDv7, logSuccess} from "@utils"
import {TRANSACTION_MANAGER_TOKEN, TenantTransactionManager} from "@services/transaction/interfaces"

@Injectable()
export class AgentService {
  constructor(
    @Inject(AGENT_REPOSITORY_TOKEN)
    private readonly agentRepo: AgentRepository,
    @Inject(TRANSACTION_MANAGER_TOKEN)
    private readonly txManager: TenantTransactionManager
  ) {}

  registerAgent(request: RegisterAgentRequest): TaskEither<AgentRegistrationError, AgentWithPrivateKey> {
    const persistAgent = (agent: AgentWithPrivateKey) => this.agentRepo.persistAgent(agent)

    const validateAndCreateAgent = (
      req: RegisterAgentRequest
    ): E.Either<AgentRegistrationError | AuthorizationError, AgentWithPrivateKey> => {
      if (req.requestor.entityType !== "user" || req.requestor.user.organizationId !== req.context.organizationId)
        return E.left("requestor_not_authorized")

      return AgentFactory.create({
        organizationId: req.context.organizationId,
        agentName: req.agentName
      })
    }

    return this.txManager.execute<AgentRegistrationError, AgentWithPrivateKey>(request.context, () =>
      pipe(
        request,
        validateAndCreateAgent,
        TE.fromEither,
        TE.chainFirstW(persistAgent),
        logSuccess("Agent registered", "AgentService", agent => ({agentName: agent.agentName}))
      )
    )
  }

  getAgent(context: TenantContext, idOrName: string): TaskEither<AgentGetError, Versioned<Agent>> {
    const getAgentResult = isUUIDv7(idOrName)
      ? this.agentRepo.getAgentById(context, idOrName)
      : this.agentRepo.getAgentByName(context, idOrName)

    return this.txManager.execute<AgentGetError, Versioned<Agent>>(context, () =>
      pipe(
        getAgentResult,
        logSuccess("Agent retrieved", "AgentService", entity => ({agentId: entity.id}))
      )
    )
  }

  getAgentByName(context: TenantContext, agentName: string): TaskEither<AgentGetError, Agent> {
    return pipe(
      this.agentRepo.getAgentByName(context, agentName),
      TE.map(({occ: _occ, ...entity}) => entity)
    )
  }

  getAgentById(context: TenantContext, agentId: string): TaskEither<AgentGetError, Agent> {
    return pipe(
      this.agentRepo.getAgentById(context, agentId),
      TE.map(({occ: _occ, ...entity}) => entity)
    )
  }
}

export interface RegisterAgentRequest {
  readonly agentName: string
  readonly requestor: AuthenticatedEntity
  readonly context: TenantContext
}
