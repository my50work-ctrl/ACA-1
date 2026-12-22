# Security Specification — 订单管理系统 V1.0

## 1. Data Invariants
1. All reads and writes require verified Google authentication (`request.auth != null && request.auth.token.email_verified == true`).
2. `users/{userId}` restricts self-creation strictly to `role == 'clerk'` unless the caller is the bootstrapped admin email (`pizzinomcgory@gmail.com`). Users cannot escalate their own `role` or `active` flag.
3. Suppliers, projects, orders, and order items can only be created/updated by `admin` or `clerk`; deletion is restricted to `admin` (and business logic blocks deleting orders with movements).
4. Stock movements (`入仓` / `装柜`) can be created/updated by `admin`, `clerk`, or `warehouse`; deletion is restricted to `admin` or `warehouse`.
5. Tail cancellations (`tailCancellations`) are append-only by `admin` or `clerk`.
6. Operation logs (`operationLogs`) are append-only (`create` only, no client `update` or `delete`).
7. All string fields enforce `.size()` limits, all document IDs enforce `^[a-zA-Z0-9_\-]+$`, and timestamps enforce `request.time`.
8. Every `allow list` rule explicitly evaluates `resource.data.workspaceId == 'main'` alongside RBAC checks.

## 2. Dirty Dozen Attack Payloads (Must Return PERMISSION_DENIED)
1. Unauthenticated read on `/orders`: `{}` without auth -> DENIED.
2. Unverified email spoof of admin on `/orders`: `email: 'pizzinomcgory@gmail.com', email_verified: false` -> DENIED.
3. Self-assigned admin role on `/users/{uid}` create: `{ role: 'admin', ... }` by non-admin -> DENIED.
4. Privilege escalation on `/users/{uid}` update: changing `role` from `'warehouse'` to `'admin'` -> DENIED.
5. Shadow field injection on `/suppliers/{id}` create: adding `isVerified: true` -> DENIED.
6. Junk 1.5KB document ID on `/orders/{badId}` -> DENIED.
7. Invalid stock movement type: `{ type: '调拨' }` -> DENIED.
8. Negative or zero stock movement quantity: `{ qty: -10 }` -> DENIED.
9. Client forged timestamp on `/orders/{id}` create: `createdAt: '2020-01-01T00:00:00Z'` -> DENIED.
10. Warehouse role attempting to delete `/orders/{id}` -> DENIED.
11. Deleting or tampering `/operationLogs/{id}` -> DENIED.
12. Unscoped list query without `workspaceId == 'main'` -> DENIED.
