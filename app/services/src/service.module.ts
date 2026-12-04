import {OperatorBootstrapService} from "./operator-bootstrap/operator-bootstrap.service"
import {EventReceiptService} from "./durable-work/event-receipt.service"
import {DispatchService} from "./durable-work/dispatch.service"
import {DynamicModule, Module} from "@nestjs/common"
import {AgentService} from "./agent"
import {GroupService} from "./group"
import {PersistenceModule, ThirdPartyModule, QueueModule, RateLimiterModule} from "@external"
import {GroupMembershipService} from "./group-membership"
import {SpaceService} from "./space"
import {UserService} from "./user"
import {WorkflowService} from "./workflow"
import {WorkflowRecalculationService} from "./workflow/workflow-recalculation.service"
import {TaskService} from "./task/task.service"
import {WorkflowTemplateService} from "./workflow-template"
import {VoteService} from "./vote"
import {EmailService} from "./email/email.service"
import {WebhookService} from "./webhook/webhook.service"
import {SlackService} from "./slack/slack.service"
import {AuthService, PkceService, IdentityService} from "./auth"
import {RoleService} from "./role"
import {QueueService} from "./queue"
import {HealthService} from "./health"
import {ConfigModule} from "@external/config.module"
import {ConfigProvider} from "@external/config"
import {JwtModule} from "@nestjs/jwt"
import {RateLimiterService} from "./rate-limiter"
import {QuotaService} from "./quota"
import {HierarchyService} from "./hierarchy/hierarchy.service"
import {AuditLogService} from "./audit-log"
import {LeverService} from "./lever"
import {ResourcesService} from "./resources"
import {FeatureGateService} from "./feature-gate"
import {UsageMeteringService} from "./usage-metering"
import {
  InvitationManagementService,
  MembershipManagementService,
  OrganizationLifecycleService,
  OrganizationService,
  OrganizationEntitlementService
} from "./tenancy"
import {JwtPrincipalService} from "./auth/jwt-principal.service"
import {WorkerOutboxService} from "./durable-work/worker-outbox.service"
import {TenantOutboxService} from "./durable-work/tenant-outbox.service"
import {TenantOutboxRelayService} from "./durable-work/tenant-outbox-relay.service"
import {OrganizationAdmissionService} from "./tenancy/organization-admission.service"

const services = [
  OperatorBootstrapService,
  AgentService,
  AuditLogService,
  GroupService,
  GroupMembershipService,
  SpaceService,
  UserService,
  WorkflowService,
  WorkflowRecalculationService,
  WorkflowTemplateService,
  VoteService,
  EmailService,
  WebhookService,
  SlackService,
  AuthService,
  JwtPrincipalService,
  OrganizationAdmissionService,
  RoleService,
  QueueService,
  TaskService,
  IdentityService,
  HealthService,
  RateLimiterService,
  QuotaService,
  HierarchyService,
  LeverService,
  ResourcesService,
  FeatureGateService,
  UsageMeteringService,
  OrganizationService,
  OrganizationEntitlementService,
  OrganizationLifecycleService,
  MembershipManagementService,
  InvitationManagementService,
  TenantOutboxRelayService,
  EventReceiptService,
  TenantOutboxService,
  WorkerOutboxService,
  DispatchService
]

const internalServices = [PkceService]

const jwtModule = JwtModule.registerAsync({
  global: false,
  imports: [ConfigModule],
  useFactory: (configProvider: ConfigProvider) => ({
    secret: configProvider.jwtConfig.secret,
    signOptions: {expiresIn: "60s"}
  }),
  inject: [ConfigProvider]
})

@Module({
  imports: [ThirdPartyModule, ConfigModule, QueueModule, jwtModule, RateLimiterModule],
  providers: [...internalServices, ...services],
  exports: [...services]
})
export class ServiceModule {
  // Nest identifies dynamic modules by reference; repeated imports must share one definition per runtime.
  private static readonly modules: Partial<Record<"api" | "worker", DynamicModule>> = {}

  static register(options: {runtime: "api" | "worker"}): DynamicModule {
    const module = this.modules[options.runtime] ?? {
      module: ServiceModule,
      imports: [PersistenceModule.register(options)]
    }
    this.modules[options.runtime] = module
    return module
  }
}
