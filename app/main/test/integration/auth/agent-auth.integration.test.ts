import {Test, TestingModule} from "@nestjs/testing"
import {HttpStatus, INestApplication} from "@nestjs/common"
import supertest from "supertest"
import {AppModule} from "@app/app.module"
import {createFixturePrismaClient, cleanDatabase, prepareDatabase} from "@test/database"
import {ConfigProvider} from "@external/config"
import {createMockGroupInDb, MockConfigProvider, MockKeyPool, createMockAgentInDb} from "@test/mock-data"
import {PrismaClient} from "@prisma/client"
import {AgentWithPrivateKey} from "@domain"
import {AgentChallengeRequest, AgentTokenRequest} from "@approvio/api"
import {JwtService} from "@nestjs/jwt"

import {constants, privateDecrypt, sign} from "crypto"
import * as jose from "jose"
import "expect-more-jest"
import "@utils/matchers"
import {createMockRefreshTokenInDb} from "@test/mock-data"
import {RefreshTokenStatus, GRACE_PERIOD_SECONDS} from "@domain"
import {createSha256Hash} from "@utils"
import {SilentLogger} from "@test/logger-helpers"
import {v7 as uuidv7} from "uuid"
import {mapAgentToDomain} from "@external/database/shared"
import {unwrapRight} from "@utils/either"
import {AGENT_CHALLENGE_REPOSITORY_TOKEN, AgentChallengeRepository} from "@services"
import {wrapTaskEitherWithSideEffect} from "@test/injectors"

describe("Agent Authentication Integration", () => {
  let app: INestApplication
  let prisma: PrismaClient
  let jwtService: JwtService
  let configProvider: ConfigProvider
  let testAgent: AgentWithPrivateKey

  const agentAuthEndpoint = (suffix: "challenge" | "token" | "refresh"): string =>
    `/o/${testAgent.organizationId}/auth/agents/${suffix}`

  beforeAll(async () => {
    const isolatedDb = await prepareDatabase()

    let module: TestingModule
    try {
      module = await Test.createTestingModule({
        imports: [AppModule]
      })
        .overrideProvider(ConfigProvider)
        .useValue(MockConfigProvider.fromTenantConnectionUrl(isolatedDb))
        .setLogger(new SilentLogger())
        .compile()
    } catch (error) {
      console.error(error)
      throw error
    }

    app = module.createNestApplication({logger: false})
    prisma = createFixturePrismaClient(isolatedDb)
    jwtService = module.get(JwtService)
    configProvider = module.get(ConfigProvider)

    await app.init()
  }, 20000)

  beforeEach(async () => {
    // Create a test agent for authentication tests using pre-generated keys from the pool
    const keyPair = MockKeyPool.getKeyPairByIndex(0)

    const agent = await createMockAgentInDb(prisma, {
      agentName: "test-agent",
      keyPair: keyPair
    })

    // Manually construct AgentWithPrivateKey since createMockAgentInDb returns PrismaAgent
    testAgent = {...unwrapRight(mapAgentToDomain(agent)), privateKey: keyPair.privateKey}
  })

  afterEach(async () => {
    jest.restoreAllMocks()
    await cleanDatabase(prisma)
  })

  afterAll(async () => {
    await prisma.$disconnect()
    await app.close()
  })

  describe("POST /auth/agents/challenge", () => {
    const challengeEndpoint = (): string => agentAuthEndpoint("challenge")

    describe("bad cases", () => {
      it("should return 400 when agentName is missing", async () => {
        // Given: Request without agentName
        const challengeRequest: Partial<AgentChallengeRequest> = {}

        // When
        const response = await supertest(app.getHttpServer()).post(challengeEndpoint()).send(challengeRequest)

        // Expect
        expect(response).toHaveStatusCode(400)
        expect(response.body).toHaveErrorCode("REQUEST_INVALID_AGENT_NAME")
      })

      it("should return 400 when agentName is empty", async () => {
        // Given: Request with empty agentName
        const challengeRequest: AgentChallengeRequest = {
          agentName: ""
        }

        // When
        const response = await supertest(app.getHttpServer()).post(challengeEndpoint()).send(challengeRequest)

        // Expect
        expect(response).toHaveStatusCode(400)
        expect(response.body).toHaveErrorCode("REQUEST_INVALID_AGENT_NAME")
      })

      it("should return 400 when agent does not exist", async () => {
        // Given: Request for non-existent agent
        const challengeRequest: AgentChallengeRequest = {
          agentName: "non-existent-agent"
        }

        // When
        const response = await supertest(app.getHttpServer()).post(challengeEndpoint()).send(challengeRequest)

        // Expect
        expect(response).toHaveStatusCode(HttpStatus.BAD_REQUEST)
        expect(response.body).toHaveErrorCode("AGENT_NOT_FOUND")
      })
    })

    describe("good cases", () => {
      it("should generate encrypted challenge for existing agent", async () => {
        // Given: Valid challenge request
        const challengeRequest: AgentChallengeRequest = {
          agentName: testAgent.agentName
        }

        // When
        const response = await supertest(app.getHttpServer()).post(challengeEndpoint()).send(challengeRequest)

        // Expect
        expect(response).toHaveStatusCode(200)
        expect(response.body).toHaveProperty("challenge")
        expect(typeof response.body.challenge).toBe("string")
        expect(response.body.challenge.length).toBeGreaterThan(0)

        // Verify challenge can be decrypted with agent's private key
        const encryptedChallenge = response.body.challenge
        const challengeBuffer = Buffer.from(encryptedChallenge, "base64")

        const decrypted = privateDecrypt(
          {
            key: testAgent.privateKey,
            padding: constants.RSA_PKCS1_OAEP_PADDING,
            oaepHash: "sha256"
          },
          challengeBuffer
        )

        const challengePayload = JSON.parse(decrypted.toString("utf8"))

        expect(challengePayload).toHaveProperty("audience", testAgent.id)
        expect(challengePayload).toHaveProperty("issuer", configProvider.jwtConfig.issuer)
        expect(challengePayload).toHaveProperty("nonce")
        expect(challengePayload).toHaveProperty("expiresAt")
        expect(typeof challengePayload.nonce).toBe("string")
        expect(challengePayload.nonce.length).toBeGreaterThan(0)

        // Verify challenge is stored in database
        const storedChallenge = await prisma.agentChallenge.findFirst({
          where: {nonce: challengePayload.nonce}
        })
        expect(storedChallenge).not.toBeNull()
        expect(storedChallenge?.agentId).toBe(testAgent.id)
        expect(storedChallenge?.usedAt).toBeNull()
      })
    })
  })

  describe("POST /auth/agents/token", () => {
    const tokenEndpoint = (): string => agentAuthEndpoint("token")

    // Helper method to generate a challenge and get its payload
    const generateChallengeAndGetPayload = async (): Promise<{
      challenge: string
      payload: Record<string, unknown>
      nonce: string
    }> => {
      const challengeRequest: AgentChallengeRequest = {
        agentName: testAgent.agentName
      }

      const challengeResponse = await supertest(app.getHttpServer())
        .post(agentAuthEndpoint("challenge"))
        .send(challengeRequest)

      expect(challengeResponse).toHaveStatusCode(200)

      const challengeBuffer = Buffer.from(challengeResponse.body.challenge, "base64")
      const decrypted = privateDecrypt(
        {
          key: testAgent.privateKey,
          padding: constants.RSA_PKCS1_OAEP_PADDING,
          oaepHash: "sha256"
        },
        challengeBuffer
      )

      const payload = JSON.parse(decrypted.toString("utf8"))
      return {
        challenge: challengeResponse.body.challenge,
        payload,
        nonce: payload.nonce
      }
    }

    // Helper method to create JWT assertion
    const createJwtAssertion = (nonce: string, exp?: number): string => {
      const header = {
        alg: "RS256",
        typ: "JWT"
      }

      const payload = {
        iss: testAgent.id, // Issuer - immutable agent ID
        sub: testAgent.id, // Subject - immutable agent ID
        aud: configProvider.jwtConfig.audience, // Audience - authorization server
        exp: exp || Math.floor(Date.now() / 1000) + 300, // Expiration time - 5 minutes from now
        jti: nonce, // JWT ID - unique nonce from challenge
        iat: Math.floor(Date.now() / 1000) // Issued at time
      }

      const headerB64 = Buffer.from(JSON.stringify(header)).toString("base64url")
      const payloadB64 = Buffer.from(JSON.stringify(payload)).toString("base64url")
      const signingData = `${headerB64}.${payloadB64}`

      const signature = sign("RSA-SHA256", Buffer.from(signingData), testAgent.privateKey)
      const signatureB64 = signature.toString("base64url")

      return `${signingData}.${signatureB64}`
    }

    describe("JWT assertion flow (RFC 7523)", () => {
      describe("bad cases", () => {
        it("should return 400 when grantType is missing", async () => {
          // Given: JWT assertion request without grantType
          const jwtTokenRequest = {
            clientAssertionType: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
            clientAssertion: "some-jwt"
          }

          // When
          const response = await supertest(app.getHttpServer()).post(tokenEndpoint()).send(jwtTokenRequest)

          // Expect
          expect(response).toHaveStatusCode(HttpStatus.BAD_REQUEST)
          expect(response.body).toHaveErrorCode("REQUEST_INVALID_GRANT_TYPE")
        })

        it("should return 400 when clientAssertionType is invalid", async () => {
          // Given: JWT assertion request with invalid assertion type
          const jwtTokenRequest = {
            grantType: "urn:ietf:params:oauth:grant-type:jwt-bearer",
            clientAssertionType: "invalid-type",
            clientAssertion: "some-jwt"
          }

          // When
          const response = await supertest(app.getHttpServer()).post(tokenEndpoint()).send(jwtTokenRequest)

          // Expect
          expect(response).toHaveStatusCode(HttpStatus.BAD_REQUEST)
          expect(response.body).toHaveErrorCode("REQUEST_INVALID_CLIENT_ASSERTION_TYPE")
        })

        it("should return 400 when clientAssertion is missing", async () => {
          // Given: JWT assertion request without clientAssertion
          const jwtTokenRequest = {
            grantType: "urn:ietf:params:oauth:grant-type:jwt-bearer",
            clientAssertionType: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer"
          }

          // When
          const response = await supertest(app.getHttpServer()).post(tokenEndpoint()).send(jwtTokenRequest)

          // Expect
          expect(response).toHaveStatusCode(HttpStatus.BAD_REQUEST)
          expect(response.body).toHaveErrorCode("REQUEST_MISSING_CLIENT_ASSERTION")
        })

        it("should return 400 when JWT assertion is malformed", async () => {
          // Given: JWT assertion request with malformed JWT
          const jwtTokenRequest: AgentTokenRequest = {
            grantType: "urn:ietf:params:oauth:grant-type:jwt-bearer",
            clientAssertionType: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
            clientAssertion: "invalid-jwt-format"
          }

          // When
          const response = await supertest(app.getHttpServer()).post(tokenEndpoint()).send(jwtTokenRequest)

          // Expect
          expect(response).toHaveStatusCode(HttpStatus.BAD_REQUEST)
          expect(response.body).toHaveErrorCode("AGENT_CHALLENGE_INVALID_JWT_FORMAT")
        })

        it("should return 400 when JWT signature is invalid", async () => {
          // Given: Generate valid challenge and create JWT with wrong signature
          const {nonce} = await generateChallengeAndGetPayload()

          // Create JWT with valid payload but tamper with it
          const validJwt = createJwtAssertion(nonce)
          const parts = validJwt.split(".")
          // Tamper with signature
          const tamperedJwt = `${parts[0]}.${parts[1]}.${Buffer.from("invalid-signature").toString("base64url")}`

          const jwtTokenRequest: AgentTokenRequest = {
            grantType: "urn:ietf:params:oauth:grant-type:jwt-bearer",
            clientAssertionType: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
            clientAssertion: tamperedJwt
          }

          // When
          const response = await supertest(app.getHttpServer()).post(tokenEndpoint()).send(jwtTokenRequest)

          // Expect
          expect(response).toHaveStatusCode(HttpStatus.BAD_REQUEST)
          expect(response.body).toHaveErrorCode("AGENT_CHALLENGE_INVALID_JWT_SIGNATURE")
        })

        it("should return 422 when JWT has expired", async () => {
          // Given: Generate valid challenge and create expired JWT
          const {nonce} = await generateChallengeAndGetPayload()
          const expiredJwt = createJwtAssertion(nonce, Math.floor(Date.now() / 1000) - 10) // 10 seconds ago

          const jwtTokenRequest: AgentTokenRequest = {
            grantType: "urn:ietf:params:oauth:grant-type:jwt-bearer",
            clientAssertionType: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
            clientAssertion: expiredJwt
          }

          // When
          const response = await supertest(app.getHttpServer()).post(tokenEndpoint()).send(jwtTokenRequest)

          // Expect
          expect(response).toHaveStatusCode(HttpStatus.UNPROCESSABLE_ENTITY)
          expect(response.body).toHaveErrorCode("AGENT_CHALLENGE_JWT_EXPIRED")
        })

        it("should return 400 when challenge nonce does not exist", async () => {
          // Given: Valid JWT with non-existent nonce
          const nonExistentNonce = "non-existent-nonce-12345678901234567890123456789012"
          const jwtAssertion = createJwtAssertion(nonExistentNonce)

          const jwtTokenRequest: AgentTokenRequest = {
            grantType: "urn:ietf:params:oauth:grant-type:jwt-bearer",
            clientAssertionType: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
            clientAssertion: jwtAssertion
          }

          // When
          const response = await supertest(app.getHttpServer()).post(tokenEndpoint()).send(jwtTokenRequest)

          // Expect
          expect(response).toHaveStatusCode(HttpStatus.BAD_REQUEST)
          expect(response.body).toHaveErrorCode("AGENT_CHALLENGE_NOT_FOUND")
        })
      })

      it("rejects an assertion for a challenge that has already been consumed", async () => {
        // Given
        const {nonce} = await generateChallengeAndGetPayload()
        const body: AgentTokenRequest = {
          grantType: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          clientAssertionType: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
          clientAssertion: createJwtAssertion(nonce)
        }
        await supertest(app.getHttpServer()).post(tokenEndpoint()).send(body).expect(HttpStatus.OK)

        // When
        const response = await supertest(app.getHttpServer()).post(tokenEndpoint()).send(body)

        // Expect
        expect(response).toHaveStatusCode(HttpStatus.UNPROCESSABLE_ENTITY)
        expect(response.body).toHaveErrorCode("AGENT_CHALLENGE_CHALLENGE_ALREADY_USED")
      })

      it("rejects consuming a challenge whose version changed after the read", async () => {
        // Given
        const {nonce} = await generateChallengeAndGetPayload()
        const body: AgentTokenRequest = {
          grantType: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          clientAssertionType: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
          clientAssertion: createJwtAssertion(nonce)
        }
        const repository = app.get<AgentChallengeRepository>(AGENT_CHALLENGE_REPOSITORY_TOKEN)
        const where = {organizationId_nonce: {organizationId: testAgent.organizationId, nonce}}
        wrapTaskEitherWithSideEffect(repository, "getChallengeByNonce", async () => {
          await prisma.agentChallenge.update({where, data: {occ: {increment: 1}}})
        })

        // When
        const response = await supertest(app.getHttpServer()).post(tokenEndpoint()).send(body)

        // Expect
        expect(response).toHaveStatusCode(HttpStatus.CONFLICT)
        expect(response.body).toHaveErrorCode("AGENT_CHALLENGE_CONCURRENT_UPDATE")
        expect(await prisma.agentChallenge.findUniqueOrThrow({where})).toMatchObject({usedAt: null})
      })

      describe("good cases", () => {
        it("should exchange valid JWT assertion for JWT token", async () => {
          // Given: Generate valid challenge and create JWT assertion
          const {nonce} = await generateChallengeAndGetPayload()
          const jwtAssertion = createJwtAssertion(nonce)

          const jwtTokenRequest: AgentTokenRequest = {
            grantType: "urn:ietf:params:oauth:grant-type:jwt-bearer",
            clientAssertionType: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
            clientAssertion: jwtAssertion
          }

          // When
          const response = await supertest(app.getHttpServer()).post(tokenEndpoint()).send(jwtTokenRequest)

          // Expect
          expect(response).toHaveStatusCode(200)
          expect(response.body).toMatchObject({
            accessToken: expect.toBeVisibleString(),
            refreshToken: expect.toBeVisibleString()
          })

          // Verify JWT token content
          const decodedToken = jwtService.decode(response.body.accessToken)
          expect(decodedToken).toHaveProperty("sub", testAgent.id)
          expect(decodedToken).toHaveProperty("entityType", "agent")
          expect(decodedToken).toHaveProperty("name", testAgent.agentName)
          expect(decodedToken).toHaveProperty("iss", configProvider.jwtConfig.issuer)
          expect(decodedToken).toHaveProperty("aud", [configProvider.jwtConfig.audience])
          expect(decodedToken).not.toHaveProperty("email") // Agents don't have email

          // Verify challenge is marked as used in database
          const storedChallenge = await prisma.agentChallenge.findFirst({
            where: {nonce}
          })
          expect(storedChallenge).not.toBeNull()
          expect(storedChallenge?.usedAt).not.toBeNull()

          // Verify token can be used to authenticate
          const infoResponse = await supertest(app.getHttpServer())
            .get(`/o/${testAgent.organizationId}/auth/info`)
            .set("Authorization", `Bearer ${response.body.accessToken}`)

          expect(infoResponse).toHaveStatusCode(200)
          expect(infoResponse.body).toHaveProperty("entityType", "agent")
        })

        it("should return groups for the authenticated agent and respect isolation", async () => {
          // Given: An agent with a valid access token
          const {nonce} = await generateChallengeAndGetPayload()
          const jwtAssertion = createJwtAssertion(nonce)
          const tokenResponse = await supertest(app.getHttpServer()).post(tokenEndpoint()).send({
            grantType: "urn:ietf:params:oauth:grant-type:jwt-bearer",
            clientAssertionType: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
            clientAssertion: jwtAssertion
          })
          expect(tokenResponse).toHaveStatusCode(200)
          const validAccessToken = tokenResponse.body.accessToken

          // Given: Two groups, one with the agent and one without
          const group1 = await createMockGroupInDb(prisma, {organizationId: testAgent.organizationId})
          await createMockGroupInDb(prisma, {organizationId: testAgent.organizationId})

          await prisma.agentGroupMembership.create({
            data: {
              organizationId: testAgent.organizationId,
              groupId: group1.id,
              agentId: testAgent.id,
              createdAt: new Date(),
              updatedAt: new Date()
            }
          })

          // When: Requesting info
          const infoResponse = await supertest(app.getHttpServer())
            .get(`/o/${testAgent.organizationId}/auth/info`)
            .set("Authorization", `Bearer ${validAccessToken}`)

          // Expect
          expect(infoResponse).toHaveStatusCode(200)
          expect(infoResponse.body).toMatchObject({
            entityType: "agent",
            groups: [
              {
                groupId: group1.id,
                groupName: group1.name
              }
            ]
          })
          expect(infoResponse.body.groups).toHaveLength(1)
        })

        it("should return empty groups when agent has no memberships", async () => {
          // Given: An agent with no memberships
          const {nonce} = await generateChallengeAndGetPayload()
          const jwtAssertion = createJwtAssertion(nonce)
          const tokenResponse = await supertest(app.getHttpServer()).post(tokenEndpoint()).send({
            grantType: "urn:ietf:params:oauth:grant-type:jwt-bearer",
            clientAssertionType: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
            clientAssertion: jwtAssertion
          })
          const validAccessToken = tokenResponse.body.accessToken

          // When: Requesting info
          const infoResponse = await supertest(app.getHttpServer())
            .get(`/o/${testAgent.organizationId}/auth/info`)
            .set("Authorization", `Bearer ${validAccessToken}`)

          // Expect
          expect(infoResponse).toHaveStatusCode(200)
          expect(infoResponse.body).toMatchObject({
            entityType: "agent",
            groups: []
          })
        })

        it("should work by extracting agent name from JWT issuer claim", async () => {
          // Given: Generate valid challenge and create JWT assertion
          const {nonce} = await generateChallengeAndGetPayload()
          const jwtAssertion = createJwtAssertion(nonce)

          const jwtTokenRequest: AgentTokenRequest = {
            grantType: "urn:ietf:params:oauth:grant-type:jwt-bearer",
            clientAssertionType: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
            clientAssertion: jwtAssertion
            // Note: Agent name is extracted from JWT issuer claim automatically
          }

          // When
          const response = await supertest(app.getHttpServer()).post(tokenEndpoint()).send(jwtTokenRequest)

          // Expect
          expect(response).toHaveStatusCode(200)
          expect(response.body).toMatchObject({
            accessToken: expect.toBeVisibleString(),
            refreshToken: expect.toBeVisibleString()
          })

          // Verify JWT token content matches
          const decodedToken = jwtService.decode(response.body.accessToken)
          expect(decodedToken).toHaveProperty("name", testAgent.agentName)
        })
      })

      describe("POST /auth/agents/refresh", () => {
        const refreshEndpoint = (): string => agentAuthEndpoint("refresh")
        const host = "localhost:3000"
        const expectedHtu = () => `http://${host}${refreshEndpoint()}`

        const createDpopJwt = async (
          privateKeyPem: string,
          publicKeyPem: string,
          payload: jose.JWTPayload
        ): Promise<string> => {
          const privateKey = await jose.importPKCS8(privateKeyPem, "RS256")
          const publicKey = await jose.importSPKI(publicKeyPem, "RS256")
          const jwk = await jose.exportJWK(publicKey)

          return await new jose.SignJWT(payload)
            .setProtectedHeader({
              alg: "RS256",
              typ: "dpop+jwt",
              jwk: jwk
            })
            .setIssuedAt()
            .setJti(uuidv7())
            .sign(privateKey)
        }

        const setupAgentWithRefreshToken = async (
          expiresInSeconds = 3600,
          status: "active" | "used" | "revoked" = "active",
          createdAt = new Date()
        ) => {
          return await createMockRefreshTokenInDb(prisma, {
            agentId: testAgent.id,
            status,
            expiresInSeconds,
            createdAt
          })
        }

        it("should return new tokens for valid refresh token and DPoP", async () => {
          // Given: Agent with active refresh token
          const {plainToken, tokenId} = await setupAgentWithRefreshToken()
          const {occ} = await prisma.agentRefreshToken.update({where: {id: tokenId}, data: {occ: {increment: 1}}})

          // Create valid DPoP
          const dpopJwt = await createDpopJwt(testAgent.privateKey, testAgent.publicKey, {
            htm: "POST",
            htu: expectedHtu()
          })

          // When: Requesting refresh
          const response = await supertest(app.getHttpServer())
            .post(refreshEndpoint())
            .set("Host", host)
            .set("DPoP", dpopJwt)
            .send({refreshToken: plainToken})

          // Expect
          expect(response).toHaveStatusCode(HttpStatus.OK)
          expect(response.body).toMatchObject({
            accessToken: expect.toBeString(),
            refreshToken: expect.toBeString()
          })
          expect(response.body.refreshToken).not.toBe(plainToken)

          // Verify token became used
          const usedToken = await prisma.agentRefreshToken.findUnique({where: {id: tokenId}})
          expect(usedToken?.status).toBe(RefreshTokenStatus.USED)
          expect(usedToken?.occ).toBe(occ + 1n)
        })

        it("should return 400/401 when DPoP is invalid", async () => {
          // Given: Agent with active refresh token
          const {plainToken} = await setupAgentWithRefreshToken()

          // Create DPoP signed with WRONG key (from the pool to be fast)
          // Use index 1 (different from index 0 used for agent)
          const otherKey = MockKeyPool.getKeyPairByIndex(1)

          const dpopJwt = await createDpopJwt(otherKey.privateKey, testAgent.publicKey, {
            htm: "POST",
            htu: expectedHtu()
          })

          // When: Requesting refresh
          const response = await supertest(app.getHttpServer())
            .post(refreshEndpoint())
            .set("Host", host)
            .set("DPoP", dpopJwt)
            .send({refreshToken: plainToken})

          // Expect
          expect(response).not.toHaveStatusCode(HttpStatus.OK)
          expect(response.body).toHaveErrorCode("DPOP_INVALID_SIGNATURE")
        })

        it("should return 401 when DPoP JTI is reused (replay attack)", async () => {
          // Given: Valid refresh token
          const {plainToken: refreshToken1} = await setupAgentWithRefreshToken()

          // Create valid DPoP
          const dpopJwt = await createDpopJwt(testAgent.privateKey, testAgent.publicKey, {
            htm: "POST",
            htu: expectedHtu()
          })

          // First request: Should succeed
          const response1 = await supertest(app.getHttpServer())
            .post(refreshEndpoint())
            .set("Host", host)
            .set("DPoP", dpopJwt)
            .send({
              grantType: "refresh_token",
              refreshToken: refreshToken1
            })

          expect(response1.status).toBe(HttpStatus.OK)

          // Second request: Replay the same DPoP JWT (with a new valid refresh token so only DPoP fails)
          const {plainToken: refreshToken2} = await setupAgentWithRefreshToken()

          const response2 = await supertest(app.getHttpServer())
            .post(refreshEndpoint())
            .set("Host", host)
            .set("DPoP", dpopJwt)
            .send({
              grantType: "refresh_token",
              refreshToken: refreshToken2
            })

          // Then: Validation fails due to JTI reuse
          expect(response2.status).toBe(HttpStatus.UNAUTHORIZED)
          expect(response2.body).toHaveErrorCode("DPOP_JTI_REUSED")
        })

        it("should return 400 for expired refresh token", async () => {
          // Given: Expired token
          const createdAt = new Date(Date.now() - 7200 * 1000)
          const {plainToken} = await setupAgentWithRefreshToken(3600, "active", createdAt)

          // DPoP
          const dpopJwt = await createDpopJwt(testAgent.privateKey, testAgent.publicKey, {
            htm: "POST",
            htu: expectedHtu()
          })

          // When
          const response = await supertest(app.getHttpServer())
            .post(refreshEndpoint())
            .set("Host", host)
            .set("DPoP", dpopJwt)
            .send({refreshToken: plainToken})

          // Expect
          expect(response).toHaveStatusCode(HttpStatus.BAD_REQUEST)
          expect(response.body).toHaveErrorCode("REFRESH_TOKEN_EXPIRED")
        })

        it("should return 409 and revoke family for used refresh token (Reuse Detection)", async () => {
          // Given: Used token outside grace period
          const createdAt = new Date(Date.now() - (GRACE_PERIOD_SECONDS + 1) * 1000)
          const {plainToken, familyId} = await setupAgentWithRefreshToken(3600, "used", createdAt)

          // Create another active token in same family to verify revocation
          await prisma.agentRefreshToken.create({
            data: {
              id: uuidv7(),
              tokenHash: createSha256Hash("sibling-token"),
              organizationId: testAgent.organizationId,
              familyId: familyId,
              agentId: testAgent.id,
              status: "active",
              expiresAt: new Date(Date.now() + 3600000),
              createdAt: new Date(),
              occ: BigInt(0)
            }
          })

          // DPoP
          const dpopJwt = await createDpopJwt(testAgent.privateKey, testAgent.publicKey, {
            htm: "POST",
            htu: expectedHtu()
          })

          // When
          const response = await supertest(app.getHttpServer())
            .post(refreshEndpoint())
            .set("Host", host)
            .set("DPoP", dpopJwt)
            .send({refreshToken: plainToken})

          // Expect
          expect(response).toHaveStatusCode(HttpStatus.CONFLICT)
          expect(response.body).toHaveErrorCode("REFRESH_TOKEN_REUSE_DETECTED")

          // Expect family revocation
          const family = await prisma.agentRefreshToken.findMany({where: {familyId}})
          expect(family?.every(token => token.status === (RefreshTokenStatus.REVOKED as string))).toBe(true)
        })
      })
    })
  })
})
