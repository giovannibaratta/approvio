import {fromPromise, fromEitherPromise} from "./repository-operation"
import {chainNullableToLeft} from "./utils"
import {pipe} from "fp-ts/function"
import {Injectable} from "@nestjs/common"
import {LifecycleRepository, OrganizationSummary} from "@services"
import type {Versioned} from "@services/versioned"
import {
  MutationError,
  OrganizationSummaryFactory,
  OrganizationFactory,
  OrganizationValidationError,
  OrganizationSummaryValidationError,
  TenantContext
} from "@domain"
import * as E from "fp-ts/Either"
import * as TE from "fp-ts/TaskEither"
import {LifecycleTenantClient} from "./tenant-database-clients"
import {Organization as OrganizationRow} from "@prisma/client"
import {Organization} from "@domain"
import {isPrismaRecordNotFoundError} from "./errors"

@Injectable()
export class LifecycleDbRepository implements LifecycleRepository {
  constructor(private readonly dbClient: LifecycleTenantClient) {}

  getSummary(
    context: TenantContext
  ): TE.TaskEither<
    MutationError | OrganizationSummaryValidationError | "repository_dependency_error",
    OrganizationSummary
  > {
    return pipe(
      fromPromise(
        () => this.dbClient.cx.organization.findUnique({where: {id: context.organizationId}}),
        error => this.mapError(error)
      ),
      chainNullableToLeft("organization_not_found" as const),
      TE.chainEitherKW(row => OrganizationSummaryFactory.validate(row))
    )
  }

  updateDisplayName(
    context: TenantContext,
    expectedVersion: bigint,
    displayName: string,
    updatedAt: Date
  ): TE.TaskEither<
    MutationError | OrganizationSummaryValidationError | "repository_dependency_error",
    Versioned<OrganizationSummary>
  > {
    return fromEitherPromise(
      async () => {
        const updated = await this.dbClient.cx.organization.update({
          where: {id: context.organizationId, occ: expectedVersion},
          data: {
            displayName,
            updatedAt,
            occ: {increment: 1}
          }
        })
        return mapOrganization(updated)
      },
      error => this.mapError(error)
    )
  }

  get(
    context: TenantContext
  ): TE.TaskEither<
    MutationError | "repository_dependency_error" | OrganizationValidationError,
    Versioned<Organization>
  > {
    return pipe(
      fromPromise(
        () => this.dbClient.cx.organization.findUnique({where: {id: context.organizationId}}),
        error => this.mapError(error)
      ),
      chainNullableToLeft("organization_not_found" as const),
      TE.chainEitherKW(({occ, ...row}) =>
        E.map((organization: Organization) => ({...organization, occ}))(
          OrganizationFactory.validate({...row, organizationId: row.id, graceUntil: row.graceUntil ?? undefined})
        )
      )
    )
  }

  persistTransition(
    context: TenantContext,
    expectedVersion: bigint,
    organization: Organization
  ): TE.TaskEither<
    MutationError | OrganizationSummaryValidationError | "repository_dependency_error",
    Versioned<OrganizationSummary>
  > {
    return fromEitherPromise(
      async () => {
        const updated = await this.dbClient.cx.organization.update({
          where: {id: context.organizationId, AND: {id: organization.id}, occ: expectedVersion},
          data: {
            status: organization.status,
            suspensionReason: organization.status === "suspended" ? organization.suspensionReason : null,
            graceUntil: organization.status === "suspended" ? (organization.graceUntil ?? null) : null,
            updatedAt: organization.updatedAt,
            occ: {increment: 1}
          }
        })
        return mapOrganization(updated)
      },
      error => this.mapError(error)
    )
  }

  private mapError(error: unknown): MutationError | "repository_dependency_error" {
    if (isPrismaRecordNotFoundError(error, "Organization")) return "concurrent_modification_error"
    // The transaction boundary owns infrastructure failures and serialization retries.
    return "repository_dependency_error"
  }
}

function mapOrganization({
  occ,
  ...row
}: OrganizationRow): E.Either<OrganizationSummaryValidationError, Versioned<OrganizationSummary>> {
  return pipe(
    OrganizationSummaryFactory.validate(row),
    E.map(summary => ({...summary, occ}))
  )
}
