import {TransactionOptions} from "../transaction/interfaces"
import {TaskEither} from "fp-ts/TaskEither"

export interface OperatorOidcConfiguration {
  readonly issuerUrl: string
  readonly clientId: string
  readonly clientSecret: string
  readonly redirectUri: string
  readonly groupsClaim: string
}

export interface OperatorBootstrapRequest {
  readonly oidcProvider: OperatorOidcConfiguration
  readonly superadminGroups: readonly string[]
}

export type BootstrapStorageError = "bootstrap_storage_unavailable"
export type BootstrapWriteError = BootstrapStorageError | "bootstrap_already_completed" | "encryption_failed"

export const OPERATOR_BOOTSTRAP_REPOSITORY_TOKEN = Symbol("OPERATOR_BOOTSTRAP_REPOSITORY_TOKEN")

export interface PlatformSsoProvider {
  readonly oidcProvider: Omit<OperatorOidcConfiguration, "clientSecret">
  readonly encryptedClientSecret: string
  readonly superadminGroups: readonly string[]
}

export interface OperatorBootstrapRepository {
  exists(): TaskEither<BootstrapStorageError, boolean>
  encryptClientSecret(issuerUrl: string, clientSecret: string): TaskEither<"encryption_failed", string>
  create(provider: PlatformSsoProvider): TaskEither<BootstrapStorageError, boolean>
}

export const OPERATOR_BOOTSTRAP_TRANSACTION_TOKEN = Symbol("OPERATOR_BOOTSTRAP_TRANSACTION_TOKEN")

export interface OperatorBootstrapTransaction {
  execute<E, T>(computation: TaskEither<E, T>, options: TransactionOptions): TaskEither<E | BootstrapStorageError, T>
}

export const OPERATOR_OIDC_DISCOVERY_TOKEN = Symbol("OPERATOR_OIDC_DISCOVERY_TOKEN")

export interface OperatorOidcDiscovery {
  validateOperatorProvider(provider: OperatorOidcConfiguration): TaskEither<"invalid_operator_oidc_provider", void>
}
