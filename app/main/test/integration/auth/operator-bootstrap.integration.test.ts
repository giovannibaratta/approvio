import type {OperatorBootstrapRequest} from "@approvio/api/internal"
import {AppModule} from "@app/app.module"
import {ConfigProvider} from "@external/config"
import {HttpStatus} from "@nestjs/common"
import {NestApplication} from "@nestjs/core"
import {Test} from "@nestjs/testing"
import {PrismaClient} from "@prisma/client"
import {createFixturePrismaClient, dropPreparedDatabase, prepareDatabase} from "@test/database"
import {MockConfigProvider} from "@test/mock-data"
import request from "supertest"

describe("Operator bootstrap", () => {
  const secret = "bootstrap-integration-test-token"
  const path = "/internal/bootstrap"
  let payload: OperatorBootstrapRequest
  let connection: string
  let prisma: PrismaClient
  let first: NestApplication
  let second: NestApplication
  // The oidc-server-mock test container also serves HTTPS on 4012 with the self-signed
  // certificate from dev-external-deps/cert-generator-test (trusted via NODE_EXTRA_CA_CERTS
  // in .env.test); the bootstrap contract requires an https issuer.
  const operatorIssuerUrl = "https://localhost:4012"

  async function createApp(): Promise<NestApplication> {
    const config = MockConfigProvider.fromTenantConnectionUrl(connection)
    config.operatorBootstrapSecret = secret
    const module = await Test.createTestingModule({imports: [AppModule]})
      .overrideProvider(ConfigProvider)
      .useValue(config)
      .compile()

    const app = module.createNestApplication<NestApplication>({logger: false})
    await app.init()
    return app
  }

  beforeAll(async () => {
    connection = await prepareDatabase()
    prisma = createFixturePrismaClient(connection)
    const provider = MockConfigProvider.fromTenantConnectionUrl(connection).oidcProviders.values().next().value
    if (!provider) throw new Error("Missing integration OIDC provider")
    payload = {
      auth: {
        type: "externalSSO",
        oidcProvider: {
          issuerUrl: operatorIssuerUrl,
          clientId: provider.clientId,
          clientSecret: provider.clientSecret,
          redirectUri: "https://api.example.com/internal/auth/callback"
        },
        superadminGroups: ["operator-admins"]
      }
    }
    first = await createApp()
    second = await createApp()
  }, 30000)

  afterEach(async () => {
    jest.restoreAllMocks()
    await prisma.platformSsoProvider.deleteMany()
  })

  afterAll(async () => {
    await Promise.all([first?.close(), second?.close()])
    await prisma?.$disconnect()
    if (connection) await dropPreparedDatabase(connection)
  })

  it("reports unbootstrapped state publicly and rejects an invalid credential", async () => {
    // When
    const status = await request(first.getHttpServer()).get(`${path}/status`)
    const denied = await request(first.getHttpServer()).post(path).auth("incorrect", {type: "bearer"}).send(payload)

    // Expect
    expect(status.status).toBe(HttpStatus.OK)
    expect(status.body).toEqual({bootstrapped: false})
    expect(status.headers["cache-control"]).toBe("no-store")
    expect(denied.status).toBe(HttpStatus.UNAUTHORIZED)
  })

  it("rejects initialization when no bootstrap secret is configured", async () => {
    // Given
    jest.replaceProperty(first.get(ConfigProvider), "operatorBootstrapSecret", undefined)

    // When
    const response = await request(first.getHttpServer()).post(path).auth(secret, {type: "bearer"}).send(payload)

    // Expect
    expect(response.status).toBe(HttpStatus.NOT_FOUND)
    await request(second.getHttpServer()).get(`${path}/status`).expect(HttpStatus.OK, {bootstrapped: false})
  })

  it("commits once across instances and rejects the original credential afterwards", async () => {
    // When
    const initialize = (app: NestApplication) =>
      request(app.getHttpServer()).post(path).auth(secret, {type: "bearer"}).send(payload)
    const responses = await Promise.all([initialize(first), initialize(second)])

    // Expect
    expect(responses.map(response => response.status).sort()).toEqual([HttpStatus.NO_CONTENT, HttpStatus.CONFLICT])
    await request(second.getHttpServer()).get(`${path}/status`).expect(HttpStatus.OK, {bootstrapped: true})
    await initialize(first).expect(HttpStatus.CONFLICT)
    await initialize(second).expect(HttpStatus.CONFLICT)
    const state = await prisma.platformSsoProvider.findUniqueOrThrow({where: {id: "operator"}})
    expect(state).toMatchObject({
      createdAt: expect.any(Date),
      encryptedClientSecret: expect.stringMatching(/^approvio:enc:v1:/),
      superadminGroups: payload.auth.superadminGroups,
      issuerUrl: payload.auth.oidcProvider.issuerUrl,
      clientId: payload.auth.oidcProvider.clientId,
      redirectUri: payload.auth.oidcProvider.redirectUri,
      groupsClaim: "groups"
    })
    expect(state).not.toHaveProperty("clientSecret")
  })

  it("leaves no persisted bootstrap data after a failed write and allows another request", async () => {
    // Given
    await prisma.$executeRaw`ALTER TABLE platform_sso_providers ADD CONSTRAINT test_reject_bootstrap_group
      CHECK (NOT ('reject-write' = ANY(superadmin_groups)))`

    // When
    const response = await request(first.getHttpServer())
      .post(path)
      .auth(secret, {type: "bearer"})
      .send({...payload, auth: {...payload.auth, superadminGroups: ["reject-write"]}})

    // Expect
    expect(response.status).toBe(HttpStatus.SERVICE_UNAVAILABLE)
    expect(await prisma.platformSsoProvider.count()).toBe(0)
    await request(second.getHttpServer())
      .post(path)
      .auth(secret, {type: "bearer"})
      .send(payload)
      .expect(HttpStatus.NO_CONTENT)
  })
})
