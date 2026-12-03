import {mkdtemp, rm} from "node:fs/promises"
import {tmpdir} from "node:os"
import {join} from "node:path"
import {HttpStatus} from "@nestjs/common"
import {NestApplication} from "@nestjs/core"
import {Test} from "@nestjs/testing"
import request from "supertest"
import {SsoProvidersController} from "@controllers/internal/sso-providers.controller"
import {ConfigProvider} from "@external/config"
import {ThirdPartyModule} from "@external/third-party.module"
import {MockConfigProvider} from "@test/mock-data"

describe("Internal SSO provider administration", () => {
  const path = "/internal/sso-providers"
  let app: NestApplication
  let registryDirectory: string

  beforeAll(async () => {
    registryDirectory = await mkdtemp(join(tmpdir(), "approvio-sso-registry-"))
    jest.replaceProperty(process, "env", {
      ...process.env,
      SSO_PROVIDER_REGISTRY_PATH: join(registryDirectory, "providers.json")
    })
    const module = await Test.createTestingModule({
      imports: [ThirdPartyModule],
      controllers: [SsoProvidersController]
    })
      .overrideProvider(ConfigProvider)
      .useValue(MockConfigProvider.fromOriginalProvider())
      .compile()
    app = module.createNestApplication({logger: false})
    await app.init()
  })

  afterAll(async () => {
    await app.close()
    jest.restoreAllMocks()
    await rm(registryDirectory, {recursive: true, force: true})
  })

  it("disables and re-enables a provider through idempotent operations", async () => {
    // Given
    const client = request(app.getHttpServer())
    const {body: initial} = await client.get(path).expect(HttpStatus.OK)
    expect(initial.items).toContainEqual(expect.objectContaining({id: "custom", enabled: true}))

    // When
    await client.post(`${path}/custom/disable`).expect(HttpStatus.NO_CONTENT)
    await client.post(`${path}/custom/disable`).expect(HttpStatus.NO_CONTENT)
    const {body: disabled} = await client.get(path).expect(HttpStatus.OK)
    await client.post(`${path}/custom/enable`).expect(HttpStatus.NO_CONTENT)
    await client.post(`${path}/custom/enable`).expect(HttpStatus.NO_CONTENT)
    const {body: enabled} = await client.get(path).expect(HttpStatus.OK)

    // Expect
    expect(disabled.items).toContainEqual(expect.objectContaining({id: "custom", enabled: false}))
    expect(enabled).toEqual(initial)
  })

  it("returns the standard API error for an unknown provider", async () => {
    // When
    const response = await request(app.getHttpServer()).post(`${path}/unknown/enable`)

    // Expect
    expect(response.status).toBe(HttpStatus.NOT_FOUND)
    expect(response.body).toEqual({code: "SSO_PROVIDER_NOT_FOUND", message: "SSO provider not found"})
  })
})
