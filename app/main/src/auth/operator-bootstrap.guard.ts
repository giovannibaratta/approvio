import {ConfigProvider} from "@external/config"
import {CanActivate, ExecutionContext, Injectable} from "@nestjs/common"
import {createHash, timingSafeEqual} from "node:crypto"
import {Request} from "express"
import {isLeft} from "fp-ts/Either"
import {OperatorBootstrapService} from "@services/operator-bootstrap/operator-bootstrap.service"
import {mapOperatorBootstrapError} from "@controllers/internal/operator-bootstrap.mappers"

@Injectable()
export class OperatorBootstrapGuard implements CanActivate {
  constructor(
    private readonly bootstrap: OperatorBootstrapService,
    private readonly config: ConfigProvider
  ) {}

  async canActivate(context: ExecutionContext): Promise<true> {
    const secret = this.config.operatorBootstrapSecret
    if (!secret || !/^[A-Za-z0-9._~+/-]+=*$/.test(secret)) throw mapOperatorBootstrapError("bootstrap_disabled")

    const status = await this.bootstrap.isBootstrapped()()
    if (isLeft(status)) throw mapOperatorBootstrapError(status.left)
    if (status.right) throw mapOperatorBootstrapError("bootstrap_already_completed")

    const header = context.switchToHttp().getRequest<Request>().headers.authorization
    const token = header?.match(/^Bearer ([A-Za-z0-9._~+/-]+=*)$/i)?.[1]
    if (!token || !timingSafeEqual(hash(token), hash(secret)))
      throw mapOperatorBootstrapError("invalid_bootstrap_credential")

    return true
  }
}

function hash(value: string): Buffer {
  return createHash("sha256").update(value).digest()
}
