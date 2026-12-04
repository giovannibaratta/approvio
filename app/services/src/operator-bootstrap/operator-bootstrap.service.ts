import {Inject, Injectable} from "@nestjs/common"
import * as TE from "fp-ts/TaskEither"
import {pipe} from "fp-ts/function"
import {
  BootstrapStorageError,
  BootstrapWriteError,
  OPERATOR_BOOTSTRAP_REPOSITORY_TOKEN,
  OPERATOR_OIDC_DISCOVERY_TOKEN,
  OperatorBootstrapRepository,
  PlatformSsoProvider,
  OperatorBootstrapRequest,
  OperatorOidcDiscovery
} from "./interfaces"
import {
  PlatformTransactionManager,
  PLATFORM_TRANSACTION_MANAGER_TOKEN,
  TransactionError
} from "../transaction/interfaces"

export type OperatorBootstrapError = BootstrapWriteError | "invalid_operator_oidc_provider" | TransactionError

@Injectable()
export class OperatorBootstrapService {
  constructor(
    @Inject(OPERATOR_BOOTSTRAP_REPOSITORY_TOKEN) private readonly repository: OperatorBootstrapRepository,
    @Inject(OPERATOR_OIDC_DISCOVERY_TOKEN) private readonly discovery: OperatorOidcDiscovery,
    @Inject(PLATFORM_TRANSACTION_MANAGER_TOKEN) private readonly transaction: PlatformTransactionManager
  ) {}

  isBootstrapped(): TE.TaskEither<BootstrapStorageError, boolean> {
    return this.repository.exists()
  }

  initialize(input: OperatorBootstrapRequest): TE.TaskEither<OperatorBootstrapError, void> {
    const {clientSecret, ...oidcProvider} = input.oidcProvider
    return pipe(
      this.discovery.validateOperatorProvider(input.oidcProvider),
      TE.chainW(() => this.repository.encryptClientSecret(oidcProvider.issuerUrl, clientSecret)),
      TE.chainW(encryptedClientSecret =>
        this.transaction.execute(
          () => this.createInitialSso({oidcProvider, encryptedClientSecret, superadminGroups: input.superadminGroups}),
          {isolationLevel: "Serializable"}
        )
      )
    )
  }

  private createInitialSso(provider: PlatformSsoProvider): TE.TaskEither<BootstrapWriteError, void> {
    return pipe(
      this.repository.exists(),
      TE.chainW(exists =>
        exists ? TE.left("bootstrap_already_completed" as const) : this.repository.create(provider)
      ),
      TE.chainW(created => (created ? TE.right(undefined) : TE.left("bootstrap_already_completed" as const)))
    )
  }
}
