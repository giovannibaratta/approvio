import type {OperatorBootstrapRequest} from "@approvio/api/internal"
import {AppModule} from "@app/app.module"
import {ConfigProvider} from "@external/config"
import {HttpStatus} from "@nestjs/common"
import {NestApplication} from "@nestjs/core"
import {Test} from "@nestjs/testing"
import {PrismaClient} from "@prisma/client"
import {createFixturePrismaClient, dropPreparedDatabase, prepareDatabase} from "@test/database"
import {MockConfigProvider} from "@test/mock-data"
import {execFileSync} from "node:child_process"
import {once} from "node:events"
import {mkdtempSync, readFileSync, rmSync} from "node:fs"
import {createServer, Server} from "node:https"
import {tmpdir} from "node:os"
import {join} from "node:path"
// eslint-disable-next-line n/no-unsupported-features/node-builtins -- The test runner uses Node 22.19+ for per-process certificate trust.
import {getCACertificates, setDefaultCACertificates} from "node:tls"
import request from "supertest"

describe("Operator bootstrap", () => {
  const secret = "bootstrap-integration-test-token"
  const path = "/internal/bootstrap"
  let payload: OperatorBootstrapRequest
  let connection: string
  let prisma: PrismaClient
  let first: NestApplication
  let second: NestApplication
  let oidcServer: Server
  const defaultCertificates = getCACertificates("default")

  async function exposeOidcDiscoveryOverHttps(): Promise<Server> {
    const config = MockConfigProvider.fromTenantConnectionUrl(connection)
    const provider = config.oidcProviders.values().next().value
    if (!provider) throw new Error("Missing integration OIDC provider")
    const discoveryPath = "/.well-known/openid-configuration"
    const response = await fetch(new URL(discoveryPath, provider.issuerUrl))
    if (!response.ok) throw new Error("Integration OIDC discovery is unavailable")
    const metadata = await response.text()

    // The test IdP serves HTTP. Expose its discovery document over HTTPS to exercise
    // the production OIDC client with the bootstrap contract's HTTPS requirement.
    const directory = mkdtempSync(join(tmpdir(), "approvio-operator-oidc-"))
    try {
      const certPath = join(directory, "cert.pem")
      const keyPath = join(directory, "key.pem")
      execFileSync(
        "openssl",
        [
          "req",
          "-x509",
          "-newkey",
          "rsa:2048",
          "-nodes",
          "-days",
          "1",
          "-subj",
          "/CN=127.0.0.1",
          "-addext",
          "subjectAltName=IP:127.0.0.1",
          "-keyout",
          keyPath,
          "-out",
          certPath
        ],
        {stdio: "ignore"}
      )
      const cert = readFileSync(certPath, "utf8")
      const server = createServer({cert, key: readFileSync(keyPath)})
      setDefaultCACertificates([...defaultCertificates, cert])
      await once(server.listen(0, "127.0.0.1"), "listening")
      const address = server.address()
      if (!address || typeof address === "string") throw new Error("OIDC discovery server has no TCP address")
      const issuerUrl = `https://127.0.0.1:${address.port}`
      server.on("request", (request, response) => {
        if (request.url !== discoveryPath) {
          response.writeHead(404).end()
          return
        }
        response.writeHead(200, {"Content-Type": "application/json"})
        response.end(metadata.replaceAll(provider.issuerUrl, issuerUrl))
      })
      payload = {
        auth: {
          type: "externalSSO",
          oidcProvider: {
            issuerUrl,
            clientId: provider.clientId,
            clientSecret: provider.clientSecret,
            redirectUri: "https://api.example.com/internal/auth/callback"
          },
          superadminGroups: ["operator-admins"]
        }
      }
      return server
    } finally {
      rmSync(directory, {recursive: true, force: true})
    }
  }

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
    oidcServer = await exposeOidcDiscoveryOverHttps()
    first = await createApp()
    second = await createApp()
  }, 30000)

  afterEach(async () => {
    jest.restoreAllMocks()
    await prisma.platformSsoProvider.deleteMany()
  })

  afterAll(async () => {
    setDefaultCACertificates(defaultCertificates)
    oidcServer?.close()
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
