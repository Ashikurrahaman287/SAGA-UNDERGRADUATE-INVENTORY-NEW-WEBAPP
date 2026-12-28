# Authorization

## Architecture

Authorization is evaluated at four boundaries: React route and presentation guards, server middleware, server resource lookups, and Supabase RLS. The browser role is derived from the verified `/api/auth/me` response only for presentation. The server derives user, organization, and role from the Supabase session and active `memberships` row; request payloads cannot select a different tenant or Rider.

The shared permission vocabulary is in `src/lib/permissions/permission-registry.ts`. `api/lib/auth/authorization-context.ts` is the backend enforcement boundary and records denied permission checks. Business endpoints use `requirePermission` and must retain that server-side authorization boundary.

OTP login derives the expected role from the server-only authorized email registry. The selected organization must have an active membership for the verified Auth user with that exact role. Frontend role state is presentation-only and no login request accepts a role from the browser.

Database enforcement is defined in migration `20261229124000_authorized_membership_roles.sql`. Its immutable SQL mapping mirrors the eleven-entry OTP registry, including approved legacy addresses. The existing `memberships_admin_safety` trigger resolves each membership's email from `auth.users` and rejects unknown emails or role mismatches on insert and update; deactivation/reactivation is subject to the same check. A guarded Auth email update cannot make an existing membership invalid. The database preflight aborts on pre-existing mismatch rather than changing data. The `@saga.local` entries cannot receive mail on the public Internet and require replacement with deliverable addresses before production OTP use.

## Permission matrix

| Area                                | Admin                         | Moderator                       | Rider                                        |
| ----------------------------------- | ----------------------------- | ------------------------------- | -------------------------------------------- |
| Workspace                           | View                          | View                            | View                                         |
| Dashboard/analytics                 | Full                          | Denied                          | Denied                                       |
| Products/inventory                  | Full                          | View/create/update/stock adjust | Denied                                       |
| Customers                           | Full                          | View/create/update              | Denied except minimal assigned-delivery data |
| Sales/history                       | Full                          | View/create/update              | Denied                                       |
| Packaging                           | Full                          | View/update                     | Denied                                       |
| Delivery                            | Full/assign/reassign/complete | View/update/complete            | Assigned view/update/complete only           |
| Payments                            | Full                          | Not enabled by default          | Collection only in assigned workflow         |
| Suppliers/sellers                   | Full                          | Denied                          | Denied                                       |
| Reports/accounting/costs            | Full                          | Denied                          | Denied                                       |
| Returns/refunds                     | Full                          | Denied by default               | Denied                                       |
| Communications/settings/users/audit | Full                          | Denied                          | Denied                                       |
| Optional CRM/investments            | Full when enabled             | Denied                          | Denied                                       |

The authenticated UI exposes role-appropriate operational modules. Navigation filtering is a usability boundary, not a security control.

## Backend flow

1. OTP verification calls Supabase `auth.verifyOtp()` and then `auth.getUser()` through the SSR cookie client; the email must map to an authorized role.
2. Only active memberships with the registry-derived role are considered at login. Organization selection is verified again server-side and stored in an HttpOnly context cookie.
3. `getAuthContext` reloads the active memberships and matches the organization cookie against them.
4. `requireAuthorization` resolves the trusted organization and role and checks the centralized permission registry.
5. Resource helpers add tenant and ownership predicates. Rider delivery access requires `rider_user_id = auth.uid()` and returns no row for another Rider.
6. Denials use 401 for missing identity, 403 for a verified but disallowed operation, and 404 for intentionally hidden resources.
7. Denials and privileged changes are written to `audit_logs` with actor, organization, action, entity, and request ID where available.

## RLS and database hardening

The numbered migrations enable RLS on application tables. Migration 011 prevents tenant reparenting, prevents membership user/organization reassignment, limits Rider delivery field mutation, and removes normal membership deletion. Migration 012 restricts delivery event inserts to the assigned Rider and preserves append-only history boundaries. RLS policies remain an independent boundary even when an API handler is bypassed.

`SECURITY DEFINER` helpers use fixed search paths and are not executable by `PUBLIC`. Anonymous users have no business-table policies. The service-role client is server-only and is used only for explicitly privileged account operations/audit writes.

Migration 026 grants broad table privileges by default, after migration 025 revoked membership DML. The new guard migration re-revokes `INSERT`, `UPDATE`, and `DELETE` on `public.memberships` from `anon` and `authenticated`, while preserving existing RLS and read behavior. Membership writes continue through the existing restricted `admin_create_membership` / `admin_update_membership` RPCs; the trigger validates those writes too. The email mapping function itself is not exposed as an RPC.

## Frontend guards

`ProtectedRoute` handles authentication and optional permission checks. `PermissionGuard` and `RoleGuard` are reusable presentation guards. `getAuthorizedNavigation` filters destinations by the centralized permission registry. These utilities improve UX but are never treated as authorization; every mutation must call backend middleware and rely on RLS.

## Rider boundary

Rider queries use the authenticated user ID from the session, never `rider_user_id` from the request body. `requireDeliveryAccess` filters by trusted organization and authenticated Rider assignment. The database policy and trigger prevent cross-Rider event writes, assignment changes, tenant changes, and invalid delivery transitions. Rider delivery responses are allowlisted and omit customer email and administrative payment data.

## Testing

Automated tests cover permission rules, frontend navigation, and exact TypeScript/SQL registry parity. Run `npx supabase test db` in an isolated project after applying migrations. `authorized_membership_roles.sql` requires all six approved Auth users and a separate, manually-created unapproved Auth identity with no membership; it creates no Auth users and rolls back its fixture writes. `rbac_rls_release.sql` uses approved Auth identities and continues to verify organization isolation. Direct Supabase/RPC behavior still requires staging validation; local unit tests alone do not verify database boundaries.
