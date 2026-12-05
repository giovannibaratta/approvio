import {randomUUID} from "node:crypto"
import {Injectable, Logger, OnApplicationBootstrap} from "@nestjs/common"
import {TaskEither} from "fp-ts/TaskEither"
import * as TE from "fp-ts/TaskEither"
import * as client from "openid-client"
import {OidcError} from "@services/auth/interfaces"
import {ConfigProvider} from "../config/config-provider"
import {OidcProviderConfig} from "../config/interfaces"
import {OidcServerMetadata} from "./oidc-types"
import {Either} from "fp-ts/Either"
import * as E from "fp-ts/Either"
import {
  developmentSsoAdminEnabled,
  SsoProviderCreate,
  SsoProviderMutation,
  SsoProviderRegistry
} from "./sso-provider-registry"

type SsoProviderChangeError =
  "provider_exists" | "provider_not_found" | "oidc_discovery_failed" | "registry_unavailable"

export interface SsoProviderSummary {
  readonly id: string
  readonly displayName: string
  readonly issuerUrl: string
  readonly redirectUri: string
  readonly clientId: string
  readonly enabled: boolean
}

@Injectable()
export class OidcBootstrapService implements OnApplicationBootstrap {
  private readonly logger = new Logger(OidcBootstrapService.name)
  private rawConfigurations = new Map<string, client.Configuration>()
  private validatedConfigurations = new Map<string, OidcServerMetadata>()

  private readonly registry = new SsoProviderRegistry()
  private readonly disabled = new Set<string>()
  private readonly configured = new Map<string, OidcProviderConfig>()
  private pendingChange = Promise.resolve()
  private registryLoaded = false

  constructor(private readonly configProvider: ConfigProvider) {}

  async onApplicationBootstrap(): Promise<void> {
    for (const id of this.configured.keys()) if (!this.disabled.has(id)) this.configured.delete(id)
    this.rawConfigurations.clear()
    this.validatedConfigurations.clear()
    for (const [id, config] of this.configProvider.oidcProviders) this.configured.set(id, config)
    if (developmentSsoAdminEnabled() && !this.registryLoaded) {
      for (const mutation of await this.registry.load()) {
        const proposed = this.propose(mutation)
        if (E.isLeft(proposed))
          throw new Error(`SSO provider registry conflicts with deployment configuration: ${proposed.left}`)
        this.configured.set(proposed.right.id, proposed.right.config)
        if (mutation.action === "disable") this.disabled.add(proposed.right.id)
      }
      this.registryLoaded = true
    }

    await Promise.all(
      [...this.configured].map(async ([id, config]) => {
        if (this.disabled.has(id)) {
          this.configProvider.oidcProviders.delete(id)
          return
        }
        const prepared = await this.prepare(config)
        if (E.isLeft(prepared))
          throw new Error(`Failed to initialize OIDC provider discovery for ${id}: ${prepared.left}`)
        this.activate(id, config, prepared.right)
      })
    )
  }

  listSsoProviders(page: number, limit: number) {
    const ids = [...this.configured.keys()].sort()
    return {
      items: ids.slice((page - 1) * limit, page * limit).map(id => {
        const config = this.configured.get(id)
        if (!config) throw new Error("SSO provider registry is inconsistent")
        return this.summarize(id, config)
      }),
      total: ids.length,
      page,
      limit
    }
  }

  createSsoProvider(provider: SsoProviderCreate): Promise<Either<SsoProviderChangeError, SsoProviderSummary>> {
    return this.changeSsoProvider({action: "create", provider: {...provider, id: randomUUID()}})
  }

  changeSsoProvider(mutation: SsoProviderMutation): Promise<Either<SsoProviderChangeError, SsoProviderSummary>> {
    const result = this.pendingChange.then(() => this.applyChange(mutation))
    this.pendingChange = result.then(
      () => undefined,
      () => undefined
    )
    return result
  }

  private propose(
    mutation: SsoProviderMutation
  ): Either<"provider_exists" | "provider_not_found", {id: string; config: OidcProviderConfig}> {
    if (mutation.action === "create") {
      const {id, ...provider} = mutation.provider
      if (this.configured.has(id)) return E.left("provider_exists")
      return E.right({id, config: {...provider, provider: "custom"}})
    }
    const config = this.configured.get(mutation.id)
    if (!config) return E.left("provider_not_found")
    return E.right({
      id: mutation.id,
      config: mutation.action === "update" ? {...config, ...mutation.patch} : config
    })
  }

  private async applyChange(
    mutation: SsoProviderMutation
  ): Promise<Either<SsoProviderChangeError, SsoProviderSummary>> {
    const proposed = this.propose(mutation)
    if (E.isLeft(proposed)) return proposed
    const {id, config} = proposed.right
    if (
      (mutation.action === "disable" && this.disabled.has(id)) ||
      (mutation.action === "enable" && !this.disabled.has(id))
    )
      return E.right(this.summarize(id, config))

    const enabled = mutation.action === "enable" || (mutation.action !== "disable" && !this.disabled.has(id))
    const prepared = enabled ? await this.prepare(config) : undefined
    if (prepared && E.isLeft(prepared)) return prepared

    try {
      await this.registry.append(mutation)
    } catch {
      this.logger.error("Unable to persist the SSO provider registry")
      return E.left("registry_unavailable")
    }
    this.configured.set(id, config)
    if (mutation.action === "disable") {
      this.disabled.add(id)
      this.configProvider.oidcProviders.delete(id)
      this.rawConfigurations.delete(id)
      this.validatedConfigurations.delete(id)
    }
    if (mutation.action === "enable") this.disabled.delete(id)
    if (prepared) this.activate(id, config, prepared.right)
    return E.right(this.summarize(id, config))
  }

  private summarize(
    id: string,
    {displayName, issuerUrl, redirectUri, clientId}: OidcProviderConfig
  ): SsoProviderSummary {
    return {id, displayName, issuerUrl, redirectUri, clientId, enabled: !this.disabled.has(id)}
  }

  private async prepare(
    config: OidcProviderConfig
  ): Promise<Either<"oidc_discovery_failed", {raw: client.Configuration; metadata: OidcServerMetadata}>> {
    try {
      const result = await this.createConfiguration(config)()
      if (E.isLeft(result)) return E.left("oidc_discovery_failed")
      return E.right({raw: result.right, metadata: this.validateAndTransformConfiguration(result.right)})
    } catch {
      return E.left("oidc_discovery_failed")
    }
  }

  private activate(
    id: string,
    config: OidcProviderConfig,
    {raw, metadata}: {raw: client.Configuration; metadata: OidcServerMetadata}
  ) {
    this.configProvider.oidcProviders.set(id, config)
    this.rawConfigurations.set(id, raw)
    this.validatedConfigurations.set(id, metadata)
  }

  private createConfiguration(oidcConfig: OidcProviderConfig): TaskEither<OidcError, client.Configuration> {
    return TE.tryCatch(
      async () => {
        if (oidcConfig.override) {
          this.logger.log(`Initializing OIDC configuration manually for issuer ${oidcConfig.issuerUrl}`)

          const serverMetadata = {
            issuer: oidcConfig.issuerUrl,
            authorization_endpoint: oidcConfig.override.authorizationEndpoint,
            token_endpoint: oidcConfig.override.tokenEndpoint,
            userinfo_endpoint: oidcConfig.override.userinfoEndpoint
          }

          return new client.Configuration(serverMetadata, oidcConfig.clientId, oidcConfig.clientSecret)
        }

        this.logger.log(`Initializing OIDC discovery from ${oidcConfig.issuerUrl}`)

        const options: client.DiscoveryRequestOptions = {
          execute:
            oidcConfig.allowInsecure !== undefined && oidcConfig.allowInsecure === true
              ? [client.allowInsecureRequests]
              : []
        }

        const config = await client.discovery(
          new URL(oidcConfig.issuerUrl),
          oidcConfig.clientId,
          oidcConfig.clientSecret,
          undefined,
          options
        )

        this.logger.log(`OIDC discovery initialization completed successfully for ${oidcConfig.issuerUrl}`)
        return config
      },
      error => {
        this.logger.error("OIDC initialization failed", error instanceof Error ? error.name : "non_error")
        if (error instanceof Error) {
          if (error.message.includes("Incomplete manual OIDC configuration")) throw error

          if (error.message.includes("network") || error.message.includes("timeout"))
            return "oidc_network_error" as const

          if (error.message.includes("discovery") || error.message.includes("well-known"))
            return "oidc_invalid_provider_response" as const
        }
        return "oidc_network_error" as const
      }
    )
  }

  getConfiguration(providerId: string): Either<OidcError, OidcServerMetadata> {
    const config = this.validatedConfigurations.get(providerId)
    if (!config) {
      this.logger.error(`OIDC configuration not found or not initialized for provider ${providerId}`)
      return E.left("oidc_provider_not_found" as const)
    }

    return E.right(config)
  }

  getRawClientConfiguration(providerId: string): Either<OidcError, client.Configuration> {
    const config = this.rawConfigurations.get(providerId)
    if (!config) {
      this.logger.error(`OIDC raw configuration not found or not initialized for provider ${providerId}`)
      return E.left("oidc_provider_not_found" as const)
    }

    return E.right(config)
  }

  private validateAndTransformConfiguration(config: client.Configuration): OidcServerMetadata {
    const rawMetadata = config.serverMetadata()

    // Validate that all required OIDC endpoints exist
    if (!rawMetadata.issuer) throw new Error("OIDC configuration missing required 'issuer' field")

    if (!rawMetadata.authorization_endpoint)
      throw new Error("OIDC configuration missing required 'authorization_endpoint' field")

    if (!rawMetadata.token_endpoint) throw new Error("OIDC configuration missing required 'token_endpoint' field")

    if (!rawMetadata.userinfo_endpoint) throw new Error("OIDC configuration missing required 'userinfo_endpoint' field")

    // Create validated server metadata with guaranteed non-null values
    const validatedMetadata: OidcServerMetadata = {
      issuer: rawMetadata.issuer,
      authorization_endpoint: rawMetadata.authorization_endpoint,
      token_endpoint: rawMetadata.token_endpoint,
      userinfo_endpoint: rawMetadata.userinfo_endpoint
    }

    return validatedMetadata
  }
}
