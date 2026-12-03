import {
  BadRequestException,
  Body,
  CanActivate,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Injectable,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  ServiceUnavailableException,
  UnprocessableEntityException,
  UseGuards
} from "@nestjs/common"
import {generateErrorPayload} from "@controllers/error"
import {PublicRoute} from "@app/auth/jwt.authguard"
import {OidcBootstrapService} from "@external/oidc/oidc-bootstrap.service"
import {
  developmentSsoAdminEnabled,
  isSsoProviderId,
  parseSsoProviderCreate,
  parseSsoProviderUpdate
} from "@external/oidc/sso-provider-registry"
import {isLeft} from "fp-ts/Either"

@Injectable()
export class DevelopmentSsoAdminGuard implements CanActivate {
  canActivate(): true {
    if (!developmentSsoAdminEnabled())
      throw new NotFoundException(generateErrorPayload("RESOURCE_NOT_FOUND", "Resource not found"))
    return true
  }
}

@PublicRoute()
@UseGuards(DevelopmentSsoAdminGuard)
@Controller("internal/sso-providers")
export class SsoProvidersController {
  constructor(private readonly oidc: OidcBootstrapService) {}

  @Get()
  list(@Query("page") page: unknown, @Query("limit") limit: unknown) {
    return this.oidc.listSsoProviders(parsePageValue(page, 1), parsePageValue(limit, 20, 100))
  }

  @Post()
  create(@Body() body: unknown) {
    const provider = parseSsoProviderCreate(body)
    if (!provider) throw new BadRequestException(generateErrorPayload("INVALID_SSO_PROVIDER", "Invalid SSO provider"))
    return this.unwrapChange(this.oidc.createSsoProvider(provider))
  }

  @Patch(":providerId")
  update(@Param("providerId") id: string, @Body() body: unknown) {
    const patch = parseSsoProviderUpdate(body)
    if (!isSsoProviderId(id) || !patch)
      throw new BadRequestException(generateErrorPayload("INVALID_SSO_PROVIDER", "Invalid SSO provider update"))
    return this.unwrapChange(this.oidc.changeSsoProvider({action: "update", id, patch}))
  }

  @Post(":providerId/enable")
  @HttpCode(HttpStatus.NO_CONTENT)
  async enable(@Param("providerId") id: string): Promise<void> {
    if (!isSsoProviderId(id))
      throw new BadRequestException(generateErrorPayload("INVALID_SSO_PROVIDER_ID", "Invalid SSO provider ID"))
    await this.unwrapChange(this.oidc.changeSsoProvider({action: "enable", id}))
  }

  @Post(":providerId/disable")
  @HttpCode(HttpStatus.NO_CONTENT)
  async disable(@Param("providerId") id: string): Promise<void> {
    if (!isSsoProviderId(id))
      throw new BadRequestException(generateErrorPayload("INVALID_SSO_PROVIDER_ID", "Invalid SSO provider ID"))
    await this.unwrapChange(this.oidc.changeSsoProvider({action: "disable", id}))
  }

  private async unwrapChange(change: ReturnType<OidcBootstrapService["changeSsoProvider"]>) {
    const result = await change
    if (!isLeft(result)) return result.right

    switch (result.left) {
      case "provider_exists":
        throw new ConflictException(generateErrorPayload("SSO_PROVIDER_EXISTS", "SSO provider ID already exists"))
      case "provider_not_found":
        throw new NotFoundException(generateErrorPayload("SSO_PROVIDER_NOT_FOUND", "SSO provider not found"))
      case "oidc_discovery_failed":
        throw new UnprocessableEntityException(
          generateErrorPayload("OIDC_DISCOVERY_FAILED", "OIDC provider discovery failed")
        )
      case "registry_unavailable":
        throw new ServiceUnavailableException(
          generateErrorPayload("SSO_REGISTRY_UNAVAILABLE", "SSO provider registry is unavailable")
        )
    }
  }
}

function parsePageValue(value: unknown, fallback: number, maximum = Number.MAX_SAFE_INTEGER): number {
  if (value === undefined) return fallback
  if (typeof value === "string" && /^\d+$/.test(value)) {
    const parsed = Number(value)
    if (parsed >= 1 && parsed <= maximum) return parsed
  }
  throw new BadRequestException(generateErrorPayload("INVALID_PAGINATION", "Invalid pagination"))
}
