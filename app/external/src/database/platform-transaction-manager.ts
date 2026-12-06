import {Inject, Injectable} from "@nestjs/common"
import {ExecutionError, PlatformTransactionManager, TransactionOptions} from "@services/transaction/interfaces"
import {TaskEither} from "fp-ts/TaskEither"
import {PlatformSecurityDatabaseClient} from "./capability-database-client"
import {executeInDatabaseTransaction} from "./transaction-manager"

/** Applies the shared rollback/error contract using only the platform database capability. */
@Injectable()
export class PrismaPlatformTransactionManager implements PlatformTransactionManager {
  constructor(@Inject(PlatformSecurityDatabaseClient) private readonly platform: PlatformSecurityDatabaseClient) {}

  execute<E extends string, T>(
    computation: () => TaskEither<E, T>,
    options?: TransactionOptions
  ): TaskEither<E | ExecutionError, T> {
    return executeInDatabaseTransaction(
      {transactional: (_scope, run, opts) => this.platform.transactional(run, opts)},
      {type: "global"},
      computation,
      options
    )
  }
}
