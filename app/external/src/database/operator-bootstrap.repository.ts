import {Injectable} from "@nestjs/common"
import * as TE from "fp-ts/TaskEither"
import {
  BootstrapStorageError,
  OperatorBootstrapRepository,
  OperatorBootstrapTransaction,
  PlatformSsoProvider
} from "@services/operator-bootstrap/interfaces"
import {TransactionOptions} from "@services/transaction/interfaces"
import {PlatformSecurityDatabaseClient} from "./capability-database-client"
import {PlatformEncryptionService} from "../kms"
import {fromEitherPromise, fromPromise} from "./repository-operation"

const OPERATOR_SSO_ID = "operator"

@Injectable()
export class OperatorBootstrapDbRepository implements OperatorBootstrapRepository, OperatorBootstrapTransaction {
  constructor(
    private readonly database: PlatformSecurityDatabaseClient,
    private readonly encryption: PlatformEncryptionService
  ) {}

  execute<E, T>(
    computation: TE.TaskEither<E, T>,
    options: TransactionOptions
  ): TE.TaskEither<E | BootstrapStorageError, T> {
    return fromEitherPromise<E | BootstrapStorageError, T>(
      () => this.database.transactional(computation, options),
      () => "bootstrap_storage_unavailable" as const
    )
  }

  exists(): TE.TaskEither<BootstrapStorageError, boolean> {
    return fromPromise(
      () =>
        this.database.transactional(async cx => {
          const provider = await cx.platformSsoProvider.findUnique({
            where: {id: OPERATOR_SSO_ID},
            select: {id: true}
          })
          return provider !== null
        }),
      () => "bootstrap_storage_unavailable"
    )
  }

  encryptClientSecret(issuerUrl: string, clientSecret: string): TE.TaskEither<"encryption_failed", string> {
    return this.encryption.encryptOperatorClientSecret(issuerUrl, clientSecret)
  }

  create({
    oidcProvider,
    encryptedClientSecret,
    superadminGroups
  }: PlatformSsoProvider): TE.TaskEither<BootstrapStorageError, boolean> {
    return fromPromise(
      () =>
        this.database.transactional(async cx => {
          const result = await cx.platformSsoProvider.createMany({
            data: {
              id: OPERATOR_SSO_ID,
              createdAt: new Date(),
              ...oidcProvider,
              encryptedClientSecret,
              superadminGroups: [...superadminGroups]
            },
            skipDuplicates: true
          })
          return result.count === 1
        }),
      () => "bootstrap_storage_unavailable"
    )
  }
}
