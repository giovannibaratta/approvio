# Operator bootstrap

Set `PLATFORM_BOOTSTRAP_SECRET` to a high-entropy Bearer token before exposing a fresh
installation. If the variable is absent, the bootstrap POST is disabled. Share the
same environment secret across API instances during initial deployment.

Read `GET /internal/bootstrap/status` to check the committed bootstrap state. When
`bootstrapped` is false, submit `POST /internal/bootstrap` with that secret in the
Authorization header. The body contains an `auth` object with `type: "externalSSO"`. It includes `oidcProvider` with `issuerUrl`, `redirectUri`,
`clientId`, `clientSecret`, and an optional `groupsClaim` (defaults to `groups`),
plus `superadminGroups` with one to five exact group IDs. Both URLs use HTTPS.
Keep the header and body out of deployment logs.

A successful POST returns 204. If the response is lost, read status again before retrying.
A committed bootstrap disables the POST even if the environment secret is still configured.
The configuration and mappings are shared in PostgreSQL across instances. Bootstrap status
reports persistence of the operator configuration and group mappings, and does not verify
an operator login.

## Deployment sequence

```mermaid
sequenceDiagram
    participant Operator
    participant API as Approvio API
    participant IdP as Operator identity provider
    participant DB as PostgreSQL
    Operator->>API: Deploy with the bootstrap secret
    Operator->>API: GET /internal/bootstrap/status
    API->>DB: Look up platform SSO
    API-->>Operator: bootstrapped is false
    Operator->>API: POST /internal/bootstrap with Bearer secret and auth config
    API->>IdP: Discover OIDC endpoints
    API->>DB: Save platform SSO and group mappings atomically
    API-->>Operator: 204 No Content
    Operator->>API: Configure user-facing SSO through operator administration
```

The last step requires the authenticated operator APIs once they are available.
