import {validateOperatorBootstrapRequest, type OperatorBootstrapStatus} from "@approvio/api/internal"
import {Body, Controller, Get, Header, HttpCode, HttpStatus, Post, UseGuards} from "@nestjs/common"
import {PublicRoute} from "@app/auth/jwt.authguard"
import {OperatorBootstrapGuard} from "@app/auth/operator-bootstrap.guard"
import {OperatorBootstrapService} from "@services/operator-bootstrap/operator-bootstrap.service"
import {isLeft} from "fp-ts/Either"
import {pipe} from "fp-ts/function"
import * as TE from "fp-ts/TaskEither"
import {mapOperatorBootstrapError} from "./operator-bootstrap.mappers"

@Controller("internal/bootstrap")
export class OperatorBootstrapController {
  constructor(private readonly bootstrap: OperatorBootstrapService) {}

  @PublicRoute()
  @Get("status")
  @Header("Cache-Control", "no-store")
  async status(): Promise<OperatorBootstrapStatus> {
    const result = await this.bootstrap.isBootstrapped()()
    if (isLeft(result)) throw mapOperatorBootstrapError(result.left)
    return {bootstrapped: result.right}
  }

  @PublicRoute() // This endpoint authenticates with the one-time bootstrap credential.
  @Post()
  @UseGuards(OperatorBootstrapGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async initialize(@Body() body: unknown): Promise<void> {
    const result = await pipe(
      TE.fromEither(validateOperatorBootstrapRequest(body)),
      TE.chainW(({auth: {oidcProvider, superadminGroups}}) =>
        this.bootstrap.initialize({
          oidcProvider: {...oidcProvider, groupsClaim: oidcProvider.groupsClaim ?? "groups"},
          superadminGroups
        })
      )
    )()
    if (isLeft(result)) throw mapOperatorBootstrapError(result.left)
  }
}
