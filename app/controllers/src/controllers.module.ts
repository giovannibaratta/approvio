import {Module} from "@nestjs/common"
import {AgentsController} from "./agents"
import {GroupsController} from "./groups"
import {SpacesController} from "./spaces"
import {UsersController} from "./users"
import {ServiceModule} from "@services/service.module"
import {AuthModule} from "@app/auth"
import {WorkflowsController} from "./workflows"
import {WorkflowTemplatesController} from "./workflow-templates"
import {AuthController, WebAuthController, CliAuthController, AuthProvidersController} from "./auth"
import {RolesController} from "./roles"
import {HealthController} from "./internal/health"
import {PingController} from "./ping"
import {QuotasController} from "./quotas"
import {AuditLogsController} from "./audit-logs"
import {ResourcesController} from "./resources"
import {
  InvitationsController,
  MembershipsController,
  OrganizationController,
  AccountOrganizationsController
} from "./organizations"

import {ConfigModule} from "@external/config.module"
import {ThirdPartyModule} from "@external/third-party.module"
import {SsoProvidersController} from "./internal/sso-providers.controller"

// TODO(long-term): Register WorkflowTemplateInternalController once worker authentication can authorize cancellation.
const internalControllers = [HealthController, SsoProvidersController]

@Module({
  imports: [ServiceModule.register({runtime: "api"}), AuthModule, ConfigModule, ThirdPartyModule],
  controllers: [
    AgentsController,
    GroupsController,
    OrganizationController,
    AccountOrganizationsController,
    MembershipsController,
    InvitationsController,
    SpacesController,
    UsersController,
    WorkflowsController,
    WorkflowTemplatesController,
    AuthController,
    WebAuthController,
    CliAuthController,
    AuthProvidersController,
    RolesController,
    PingController,
    QuotasController,
    AuditLogsController,
    ResourcesController,
    ...internalControllers
  ],
  providers: [],
  exports: []
})
export class ControllersModule {}
