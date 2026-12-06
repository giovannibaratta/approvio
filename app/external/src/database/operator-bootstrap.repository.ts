import {Injectable} from "@nestjs/common"
import * as TE from "fp-ts/TaskEither"
import {
  BootstrapStorageError,
  OperatorBootstrapRepository,
  PlatformSsoProvider
} from "@services/operator-bootstrap/interfaces"
import {PlatformSecurityDatabaseClient} from "./capability-database-client"
import {PlatformEncryptionService} from "../kms"
import {fromPromise} from "./repository-operation"

const OPERATOR_SSO_ID = "operator"

@Injectable()
export class OperatorBootstrapDbRepository implements OperatorBootstrapRepository {
  constructor(
    private readonly database: PlatformSecurityDatabaseClient,
    private readonly encryption: PlatformEncryptionService
  ) {}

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
