import {Test, TestingModule} from "@nestjs/testing"
import {HttpStatus, INestApplication} from "@nestjs/common"
import request from "supertest"
import {AppModule} from "@app/app.module"
import {createFixturePrismaClient, cleanDatabase, prepareDatabase} from "@test/database"
import {ConfigProvider} from "@external/config"
import {OidcBootstrapService} from "@external/oidc/oidc-bootstrap.service"
import {MockConfigProvider, createMockGroupInDb, createUserWithRefreshToken} from "@test/mock-data"
import {PrismaClient} from "@prisma/client"
import "expect-more-jest"
import {GRACE_PERIOD_SECONDS, RefreshTokenStatus} from "@domain"
import {v7 as uuidv7} from "uuid"

describe("Auth Integration", () => {
  let app: INestApplication
  let prisma: PrismaClient
  let configProvider: ConfigProvider

  beforeAll(async () => {
    const isolatedDb = await prepareDatabase()

    let module: TestingModule
    try {
      module = await Test.createTestingModule({
        imports: [AppModule]
      })
        .overrideProvider(ConfigProvider)
        .useValue(MockConfigProvider.fromOriginalProvider({tenantConnectionUrl: isolatedDb}))
        .compile()
    } catch (error) {
      console.error(error)
      throw error
    }

    app = module.createNestApplication({logger: false})
    prisma = createFixturePrismaClient(isolatedDb)
    configProvider = module.get(ConfigProvider)

    await app.init()
  }, 20000)

  afterAll(async () => {
    await prisma.$disconnect()
    await app.close()
  })

  afterEach(async () => {
    await cleanDatabase(prisma)
  })

  beforeEach(async () => {})

  // Helper to create a user and a refresh token
  const setupUserWithRefreshToken = async (
    expiresInSeconds = 3600,
    status: "active" | "used" | "revoked" = "active",
    createdAt = new Date()
  ) => {
    return await createUserWithRefreshToken(prisma, {
      tokenOverrides: {
        expiresInSeconds,
        status,
        createdAt
      },
      userOverrides: {
        displayName: "Test User",
        email: "test@example.com"
      }
    })
  }

  describe("GET /auth/web/login", () => {
    it("should redirect to OIDC provider with PKCE parameters", async () => {
      const response = await request(app.getHttpServer()).get("/auth/web/login")

      expect(response).toHaveStatusCode(302)
      const location = response.headers.location
      expect(location).toContain("response_type=code")
      expect(location).toContain("code_challenge=")
      expect(location).toContain("code_challenge_method=S256")
      expect(location).toContain("state=")
    })

    it("should return 400 when invalid provider is requested", async () => {
      const response = await request(app.getHttpServer()).get("/auth/web/login?provider=nonexistent")

      expect(response).toHaveStatusCode(HttpStatus.BAD_REQUEST)
      expect(response.body).toHaveErrorCode("AUTH_INVALID_OIDC_PROVIDER")
    })

    describe("when multiple providers are configured", () => {
      beforeEach(async () => {
        configProvider.oidcProviders.set("okta", {
          provider: "custom",
          issuerUrl: "http://localhost:4011",
          clientId: "okta-test-client-id",
          clientSecret: "okta-test-client-secret",
          redirectUri: "http://localhost:3000/auth/web/callback",
          displayName: "Okta",
          scopes: "openid profile email groups",
          allowInsecure: true
        })
        const oidcBootstrapService = app.get(OidcBootstrapService)
        await oidcBootstrapService.onApplicationBootstrap()
      })

      afterEach(async () => {
        configProvider.oidcProviders.delete("okta")
        const oidcBootstrapService = app.get(OidcBootstrapService)
        await oidcBootstrapService.onApplicationBootstrap()
      })

      it("should return 400 Bad Request when attempting login without provider", async () => {
        const response = await request(app.getHttpServer()).get("/auth/web/login")

        expect(response).toHaveStatusCode(HttpStatus.BAD_REQUEST)
        expect(response.body).toHaveErrorCode("AUTH_MISSING_OIDC_PROVIDER")
      })

      it("should redirect to the specified OIDC provider with its configured client_id and scopes", async () => {
        const response = await request(app.getHttpServer()).get("/auth/web/login?provider=okta")

        expect(response).toHaveStatusCode(302)
        const location = response.headers.location
        expect(location).toContain("client_id=okta-test-client-id")
        expect(location).toContain("scope=openid+profile+email+groups")
        expect(location).toContain("response_type=code")
        expect(location).toContain("code_challenge=")
      })
    })
  })

  describe("GET /auth/providers", () => {
    it("should return available authentication providers with cache header", async () => {
      const response = await request(app.getHttpServer()).get("/auth/providers")

      expect(response).toHaveStatusCode(HttpStatus.OK)
      expect(response.headers["cache-control"]).toBe("public, max-age=300")
      expect(Array.isArray(response.body)).toBe(true)
      expect(response.body).toHaveLength(1)
      expect(response.body[0]).toMatchObject({
        id: "custom",
        displayName: "Custom OIDC",
        loginUrl: "/auth/web/login?provider=custom"
      })
    })

    describe("when multiple providers are configured", () => {
      beforeEach(() => {
        configProvider.oidcProviders.set("okta", {
          provider: "custom",
          issuerUrl: "http://localhost:4011",
          clientId: "integration-test-client-id",
          clientSecret: "integration-test-client-secret",
          redirectUri: "http://localhost:3000/auth/web/callback",
          displayName: "Okta",
          allowInsecure: true
        })
      })

      afterEach(() => {
        configProvider.oidcProviders.delete("okta")
      })

      it("should return multiple providers", async () => {
        const response = await request(app.getHttpServer()).get("/auth/providers")

        expect(response).toHaveStatusCode(HttpStatus.OK)
        expect(response.body).toHaveLength(2)
        expect(response.body).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              id: "custom",
              displayName: "Custom OIDC",
              loginUrl: "/auth/web/login?provider=custom"
            }),
            expect.objectContaining({id: "okta", displayName: "Okta", loginUrl: "/auth/web/login?provider=okta"})
          ])
        )
      })
    })
  })

  describe("POST /auth/cli/token", () => {
    it("rejects token exchange when the PKCE session does not exist", async () => {
      // Given
      const payload = {code: "authorization-code", state: uuidv7()}

      // When
      const response = await request(app.getHttpServer()).post("/auth/cli/token").send(payload)

      // Expect
      expect(response).toHaveStatusCode(HttpStatus.BAD_REQUEST)
      expect(response.body).toHaveErrorCode("PKCE_CODE_NOT_FOUND")
    })

    it("should return unauthorized without required parameters", async () => {
      // When: No required parameters
      const response = await request(app.getHttpServer()).post("/auth/cli/token")

      // Expect
      expect(response).toHaveStatusCode(HttpStatus.BAD_REQUEST)
    })

    it("should return unauthorized with invalid PKCE verification", async () => {
      const response = await request(app.getHttpServer()).post("/auth/cli/token").send({
        code: "invalid-code",
        state: "invalid-state",
        codeVerifier: "invalid-verifier"
      })

      expect(response).toHaveStatusCode(HttpStatus.BAD_REQUEST)
    })
  })

  describe("GET /auth/info", () => {
    it("should return unauthorized without authentication token", async () => {
      const response = await request(app.getHttpServer()).get("/o/00000000-0000-7000-8000-000000000001/auth/info")

      expect(response).toHaveStatusCode(HttpStatus.UNAUTHORIZED)
    })

    it("should return BAD REQUEST with invalid authentication token", async () => {
      // When: An invalid authentication token is used
      const response = await request(app.getHttpServer())
        .get("/o/00000000-0000-7000-8000-000000000001/auth/info")
        .set("Authorization", "Bearer invalid-jwt-token")

      // Expect
      expect(response).toHaveStatusCode(HttpStatus.BAD_REQUEST)
    })

    it("should return groups for the authenticated user and respect isolation", async () => {
      // Given: A user with a valid access token
      const {user, token} = await setupUserWithRefreshToken()
      const refreshResponse = await request(app.getHttpServer())
        .post("/auth/cli/refresh")
        .send({refreshToken: token.plainToken})
      const validAccessToken = refreshResponse.body.accessToken

      // Given: Two groups, one with the user and one without
      const group1 = await createMockGroupInDb(prisma, {organizationId: user.organizationId})
      await createMockGroupInDb(prisma, {organizationId: user.organizationId})

      await prisma.groupMembership.create({
        data: {
          organizationId: user.organizationId,
          groupId: group1.id,
          userId: user.id,
          createdAt: new Date(),
          updatedAt: new Date()
        }
      })

      // When: Requesting info
      const response = await request(app.getHttpServer())
        .get(`/o/${user.organizationId}/auth/info`)
        .set("Authorization", `Bearer ${validAccessToken}`)

      // Expect
      expect(response).toHaveStatusCode(200)
      expect(response.body).toMatchObject({
        entityType: "user",
        groups: [
          {
            groupId: group1.id,
            groupName: group1.name
          }
        ]
      })
      expect(response.body.groups).toHaveLength(1)
    })

    it("should return empty groups when user has no memberships", async () => {
      // Given: A user with no memberships
      const {user, token} = await setupUserWithRefreshToken()
      const refreshResponse = await request(app.getHttpServer())
        .post("/auth/cli/refresh")
        .send({refreshToken: token.plainToken})
      const validAccessToken = refreshResponse.body.accessToken

      // When: Requesting info
      const response = await request(app.getHttpServer())
        .get(`/o/${user.organizationId}/auth/info`)
        .set("Authorization", `Bearer ${validAccessToken}`)

      // Expect
      expect(response).toHaveStatusCode(200)
      expect(response.body).toMatchObject({
        entityType: "user",
        groups: []
      })
    })
  })

  describe("POST /auth/cli/refresh", () => {
    it("should return new tokens for valid refresh token", async () => {
      // Given: A user with a valid active refresh token
      const {user, token} = await setupUserWithRefreshToken()
      const {plainToken, tokenId} = token
      const {occ} = await prisma.refreshToken.update({where: {id: tokenId}, data: {occ: {increment: 1}}})

      // When: Requesting refresh
      const response = await request(app.getHttpServer()).post("/auth/cli/refresh").send({refreshToken: plainToken})

      // Expect: the API call is successful
      expect(response).toHaveStatusCode(HttpStatus.OK)
      expect(response.body).toMatchObject({
        accessToken: expect.toBeString(),
        refreshToken: expect.toBeString()
      })
      expect(response.body.refreshToken).not.toBe(plainToken)

      // Expect: the refresh token is marked as used
      const usedToken = await prisma.refreshToken.findUnique({where: {id: tokenId}})
      expect(usedToken?.status).toBe(RefreshTokenStatus.USED)
      expect(usedToken?.occ).toBe(occ + 1n)

      // Expect: the token can be used to query the endpoints
      // When: Use JWT token to access /auth/info endpoint
      const infoResponse = await request(app.getHttpServer())
        .get(`/o/${user.organizationId}/auth/info`)
        .set("Authorization", `Bearer ${response.body.accessToken}`)

      // Expect: User info endpoint returns entity type
      expect(infoResponse).toHaveStatusCode(200)
    })

    it("should return 400 for expired refresh token", async () => {
      // Given: A user with an expired refresh token
      // Create at -2h, Expire at -1h (duration 1h). So it is valid at creation, but expired now.
      const createdAt = new Date(Date.now() - 7200 * 1000)
      const {token} = await setupUserWithRefreshToken(3600, "active", createdAt)
      const {plainToken} = token

      // When: Requesting refresh
      const response = await request(app.getHttpServer()).post("/auth/cli/refresh").send({refreshToken: plainToken})

      // Expect
      expect(response).toHaveStatusCode(HttpStatus.BAD_REQUEST)
      expect(response.body).toHaveErrorCode("REFRESH_TOKEN_EXPIRED")
    })

    it("should return 400 and revoke family for used refresh token (Reuse Detection)", async () => {
      // Given: A user with a USED refresh token that was used outside the grace period
      const createdAt = new Date(Date.now() - (GRACE_PERIOD_SECONDS + 1) * 1000)
      const {token} = await setupUserWithRefreshToken(3600, "used", createdAt)
      const {plainToken, familyId} = token

      // When: Requesting refresh with used token
      const response = await request(app.getHttpServer()).post("/auth/cli/refresh").send({refreshToken: plainToken})

      // Expect error
      expect(response).toHaveStatusCode(HttpStatus.CONFLICT)
      expect(response.body).toHaveErrorCode("REFRESH_TOKEN_REUSE_DETECTED")

      // Expect: The family is marked as revoked
      const family = await prisma.refreshToken.findMany({where: {familyId}})
      expect(family?.every(token => token.status === (RefreshTokenStatus.REVOKED as string))).toBe(true)
    })
  })

  describe("POST /auth/web/refresh", () => {
    it("should return new tokens as HttpOnly cookies for valid refresh token", async () => {
      // Given: A user with a valid active refresh token
      const {token} = await setupUserWithRefreshToken()
      const {plainToken, tokenId} = token

      // When: Requesting refresh via web endpoint
      const response = await request(app.getHttpServer())
        .post("/auth/web/refresh")
        .set("Cookie", [`refresh_token=${plainToken}`])

      // Expect: the API call is successful with 204 No Content
      expect(response).toHaveStatusCode(HttpStatus.NO_CONTENT)

      // Expect: new cookies are set
      expect(response.headers["set-cookie"]).toBeDefined()
      const setCookieHeaders = response.headers["set-cookie"] as unknown as string[]
      expect(setCookieHeaders.some(c => c.startsWith("access_token="))).toBeTruthy()
      expect(setCookieHeaders.some(c => c.startsWith("refresh_token="))).toBeTruthy()

      // Expect: the refresh token is marked as used
      const usedToken = await prisma.refreshToken.findUnique({where: {id: tokenId}})
      expect(usedToken?.status).toBe(RefreshTokenStatus.USED)
    })

    it("should return 400 for missing cookie", async () => {
      // When: Requesting refresh without cookie
      const response = await request(app.getHttpServer()).post("/auth/web/refresh")

      // Expect
      expect(response).toHaveStatusCode(HttpStatus.BAD_REQUEST)
      expect(response.body).toHaveErrorCode("REQUEST_MISSING_REFRESH_TOKEN")
    })
  })

  describe("POST /auth/web/logout", () => {
    it("should clear access_token and refresh_token cookies and return 204 No Content", async () => {
      // When: Requesting logout
      const response = await request(app.getHttpServer()).post("/auth/web/logout")

      // Expect: 204 No Content
      expect(response).toHaveStatusCode(HttpStatus.NO_CONTENT)

      // Expect: Set-Cookie headers clear the cookies with exact paths and past expiration
      const setCookieHeaders = response.headers["set-cookie"] as unknown as string[]
      expect(setCookieHeaders).toBeDefined()

      const accessTokenCookie = setCookieHeaders.find(c => c.startsWith("access_token="))
      expect(accessTokenCookie).toBeDefined()
      expect(accessTokenCookie).toContain("access_token=;")
      expect(accessTokenCookie?.toLowerCase()).toContain("path=/")
      expect(accessTokenCookie?.toLowerCase()).toContain("expires=thu, 01 jan 1970")

      const refreshTokenCookie = setCookieHeaders.find(c => c.startsWith("refresh_token="))
      expect(refreshTokenCookie).toBeDefined()
      expect(refreshTokenCookie).toContain("refresh_token=;")
      expect(refreshTokenCookie?.toLowerCase()).toContain("path=/auth/web/refresh")
      expect(refreshTokenCookie?.toLowerCase()).toContain("expires=thu, 01 jan 1970")
    })
  })

  describe("POST /auth/cli/initiate", () => {
    it("should redirect to OIDC provider and return auth URL", async () => {
      // Given: loopback redirect URI
      const redirectUri = "http://127.0.0.1:8080/callback"

      const response = await request(app.getHttpServer()).post("/auth/cli/initiate").send({redirectUri})

      expect(response).toHaveStatusCode(200)
      expect(response.body).toHaveProperty("authorizationUrl")

      const authUrl = response.body.authorizationUrl
      expect(authUrl).toContain("response_type=code")
      expect(authUrl).toContain("code_challenge=")
      expect(authUrl).toContain(encodeURIComponent(redirectUri))
    })

    it("should return 400 when invalid provider is requested", async () => {
      const redirectUri = "http://127.0.0.1:8080/callback"

      const response = await request(app.getHttpServer())
        .post("/auth/cli/initiate")
        .send({redirectUri, provider: "nonexistent"})

      expect(response).toHaveStatusCode(HttpStatus.BAD_REQUEST)
      expect(response.body).toHaveErrorCode("AUTH_INVALID_OIDC_PROVIDER")
    })

    it("should return 400 when provider is not a string", async () => {
      const redirectUri = "http://127.0.0.1:8080/callback"

      const response = await request(app.getHttpServer())
        .post("/auth/cli/initiate")
        .send({redirectUri, provider: 12345})

      expect(response).toHaveStatusCode(HttpStatus.BAD_REQUEST)
      expect(response.body).toHaveErrorCode("REQUEST_INVALID_PROVIDER")
    })

    describe("when multiple providers are configured", () => {
      beforeEach(async () => {
        configProvider.oidcProviders.set("okta", {
          provider: "custom",
          issuerUrl: "http://localhost:4011",
          clientId: "okta-test-client-id",
          clientSecret: "okta-test-client-secret",
          redirectUri: "http://localhost:3000/auth/web/callback",
          displayName: "Okta",
          scopes: "openid profile email groups",
          allowInsecure: true
        })
        const oidcBootstrapService = app.get(OidcBootstrapService)
        await oidcBootstrapService.onApplicationBootstrap()
      })

      afterEach(async () => {
        configProvider.oidcProviders.delete("okta")
        const oidcBootstrapService = app.get(OidcBootstrapService)
        await oidcBootstrapService.onApplicationBootstrap()
      })

      it("should return 400 Bad Request when initiating without provider", async () => {
        const redirectUri = "http://127.0.0.1:8080/callback"
        const response = await request(app.getHttpServer()).post("/auth/cli/initiate").send({redirectUri})

        expect(response).toHaveStatusCode(HttpStatus.BAD_REQUEST)
        expect(response.body).toHaveErrorCode("AUTH_MISSING_OIDC_PROVIDER")
      })

      it("should succeed and return authorizationUrl with provider-specific client_id and scopes", async () => {
        const redirectUri = "http://127.0.0.1:8080/callback"
        const successResponse = await request(app.getHttpServer())
          .post("/auth/cli/initiate")
          .send({redirectUri, provider: "okta"})

        expect(successResponse).toHaveStatusCode(HttpStatus.OK)
        expect(successResponse.body.authorizationUrl).toContain("client_id=okta-test-client-id")
        expect(successResponse.body.authorizationUrl).toContain("scope=openid+profile+email+groups")
      })
    })

    it("should return 400 for non-loopback redirect URI", async () => {
      const response = await request(app.getHttpServer())
        .post("/auth/cli/initiate")
        .send({redirectUri: "https://example.com/callback"})

      expect(response).toHaveStatusCode(HttpStatus.BAD_REQUEST)
      expect(response.body).toHaveErrorCode("AUTH_INVALID_REDIRECT_URI")
    })
  })
})
