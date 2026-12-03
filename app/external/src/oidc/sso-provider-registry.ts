import {randomUUID} from "node:crypto"
import {readFile, rename, rm, writeFile} from "node:fs/promises"
import {resolve} from "node:path"
import {isObject} from "@utils"

export interface SsoProviderUpdate {
  readonly displayName?: string
  readonly clientId?: string
  readonly clientSecret?: string
}

export interface SsoProviderCreate extends Required<SsoProviderUpdate> {
  readonly issuerUrl: string
  readonly redirectUri: string
}

export type SsoProviderMutation =
  | {readonly action: "create"; readonly provider: SsoProviderCreate & {readonly id: string}}
  | {readonly action: "update"; readonly id: string; readonly patch: SsoProviderUpdate}
  | {readonly action: "disable" | "enable"; readonly id: string}

export function developmentSsoAdminEnabled(): boolean {
  return process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test"
}

export function isSsoProviderId(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9][a-z0-9_-]{0,62}$/.test(value)
}

function isNonempty(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maxLength
}

function isHttpsUrl(value: unknown, allowLocalCallback = false): value is string {
  if (typeof value !== "string" || !URL.canParse(value)) return false
  const url = new URL(value)
  if (url.username || url.password || url.hash) return false
  return (
    url.protocol === "https:" ||
    (allowLocalCallback && url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
  )
}

export function parseSsoProviderCreate(value: unknown): SsoProviderCreate | undefined {
  if (!isObject(value) || Object.keys(value).length !== 5) return undefined
  const {issuerUrl, redirectUri, displayName, clientId, clientSecret} = value
  if (
    !isHttpsUrl(issuerUrl) ||
    !isHttpsUrl(redirectUri, true) ||
    !isNonempty(displayName, 255) ||
    !isNonempty(clientId, 255) ||
    !isNonempty(clientSecret, 8192)
  )
    return undefined
  return {issuerUrl, redirectUri, displayName: displayName.trim(), clientId, clientSecret}
}

export function parseSsoProviderUpdate(value: unknown): SsoProviderUpdate | undefined {
  if (!isObject(value) || Object.keys(value).length === 0) return undefined
  if (Object.keys(value).some(key => !["displayName", "clientId", "clientSecret"].includes(key))) return undefined
  const {displayName, clientId, clientSecret} = value
  if (
    (displayName !== undefined && !isNonempty(displayName, 255)) ||
    (clientId !== undefined && !isNonempty(clientId, 255)) ||
    (clientSecret !== undefined && !isNonempty(clientSecret, 8192))
  )
    return undefined
  return {
    ...(displayName !== undefined ? {displayName: displayName.trim()} : {}),
    ...(clientId !== undefined ? {clientId} : {}),
    ...(clientSecret !== undefined ? {clientSecret} : {})
  }
}

function parseMutation(value: unknown): SsoProviderMutation {
  if (isObject(value)) {
    if (value.action === "create" && isObject(value.provider)) {
      const {id, ...input} = value.provider
      const provider = parseSsoProviderCreate(input)
      if (isSsoProviderId(id) && provider) return {action: "create", provider: {...provider, id}}
    }
    if (isSsoProviderId(value.id)) {
      if (value.action === "disable") return {action: "disable", id: value.id}
      if (value.action === "update") {
        const patch = parseSsoProviderUpdate(value.patch)
        if (patch) return {action: "update", id: value.id, patch}
      }
    }
  }
  throw new Error("Invalid SSO provider registry entry")
}

export class SsoProviderRegistry {
  private readonly path = resolve(process.env.SSO_PROVIDER_REGISTRY_PATH ?? ".approvio-sso-providers.json")
  private mutations: SsoProviderMutation[] = []

  async load(): Promise<ReadonlyArray<SsoProviderMutation>> {
    let contents: string
    try {
      contents = await readFile(this.path, "utf8")
    } catch (error) {
      if (isObject(error) && error.code === "ENOENT") return []
      throw error
    }
    const data: unknown = JSON.parse(contents)
    if (!Array.isArray(data)) throw new Error("Invalid SSO provider registry")
    this.mutations = data.map(parseMutation)
    return this.mutations
  }

  async append(mutation: SsoProviderMutation): Promise<void> {
    // Store only the current state of each provider's overrides, including its current secret.
    const id = mutation.action === "create" ? mutation.provider.id : mutation.id
    const latestUpdate = this.mutations.find(item => item.action === "update" && item.id === id)
    const created = this.mutations.find(item => item.action === "create" && item.provider.id === id)
    const next =
      mutation.action === "enable"
        ? this.mutations.filter(item => item.action !== "disable" || item.id !== id)
        : mutation.action === "update"
          ? created?.action === "create"
            ? this.mutations.map(item =>
                item === created
                  ? {action: "create" as const, provider: {...created.provider, ...mutation.patch}}
                  : item
              )
            : [
                ...this.mutations.filter(item => item !== latestUpdate),
                {
                  ...mutation,
                  patch: {...(latestUpdate?.action === "update" ? latestUpdate.patch : {}), ...mutation.patch}
                }
              ]
          : [...this.mutations, mutation]
    const temp = `${this.path}.${randomUUID()}.tmp`
    try {
      await writeFile(temp, JSON.stringify(next), {mode: 0o600, flag: "wx"})
      await rename(temp, this.path)
    } finally {
      await rm(temp, {force: true})
    }
    this.mutations = next
  }
}
