# Agro Real Gestão — Security Specification (Zero-Trust Firestore TDD)

## 1. Data Invariants

1. **Default-Deny & Verified Identity**: Every path defaults to `allow read, write: if false;`. Every authenticated write requires `request.auth != null && request.auth.token.email_verified == true`. Any email-based admin or team authorization requires `request.auth.token.email_verified == true`.
2. **ID Hardening**: Every single-document target operation (`get`, `create`, `update`, `delete`) validates path parameters via `isValidId(id)` (`1..128` chars matching `^[a-zA-Z0-9_\-]+$`). `isValidId` is never invoked inside `allow list` blocks on the collection variable itself.
3. **Strict Schema Blueprints (`isValid[Entity]`)**: Every `create` and `update` call invokes `isValid[Entity](incoming())`, enforcing exact `keys().hasAll(...)` and `keys().hasOnly(...)`, strict types, `.size()` bounds on every string and array, and non-negative integer constraints on monetary cents and stock quantities.
4. **Identity & Temporal Integrity**: On `create`, `incoming().createdByUid == request.auth.uid` and `incoming().createdAt == request.time && incoming().updatedAt == request.time`. On `update`, `createdByUid` and `createdAt` are immutable (`incoming().createdByUid == existing().createdByUid && incoming().createdAt == existing().createdAt`) and `incoming().updatedAt == request.time`.
5. **PII & Commercial Cost Isolation**:
   - User PII (`email`, `phone`, `notes`) lives in `/users/{userId}/private/{docId}` guarded by parent existence (`get()`/`exists()`) and strictly readable only by `isOwner(userId) || isAdmin()`.
   - Product acquisition costs (`costPriceCents`) live in `/product_costs/{productId}` strictly readable and writable only by `isAdmin()`, preventing sellers from scraping acquisition margins.
   - Client records (`/clients/{clientId}`) are never blanket-readable; `get` and `list` verify `isAdmin()` or explicit email membership (`request.auth.token.email in resource.data.authorizedEmails` or `resource.data.sellerEmail == request.auth.token.email` with `email_verified == true`).
6. **Zero Client Query Delegation & Cost Optimization**: Every `allow list` evaluates `resource.data` (or verified token claims for bootstrapped admin) without delegating filtering to the client and without calling `get()` or `exists()` inside `allow list`.
7. **Relational Consistency & Atomicity**: Creating `/order_items/{itemId}` or `/order_history/{historyId}` requires `exists(...) || existsAfter(...)` on `/orders/$(incoming().orderId)`. Creating `/stock_movements/{movementId}` requires `exists(...) || existsAfter(...)` on `/products/$(incoming().productId)`.
8. **Terminal State Locking & Append-Only Ledgers**:
   - Orders in terminal states (`CONCLUIDO`, `CANCELADO`, `RECUSADO`) reject non-admin updates.
   - `stock_movements` and `audit_logs` forbid all `update` operations (`allow update: if false;`) and forbid deleting non-demo records (`allow delete: if isValidId(...) && isAdmin() && existing().isDemo == true;`).

## 2. The "Dirty Dozen" Adversarial Payloads

1. **Payload 01 — Shadow Field Injection (`products`)**: Authenticated admin creates `/products/prod_01` with all valid fields plus `"isSuperSecret": true`. Expected: `PERMISSION_DENIED` (`hasOnly` rejects unknown keys).
2. **Payload 02 — Unverified Email Spoofing (`admins` / `products`)**: Attacker crafts auth token with `email: "hpff999@gmail.com"` and `email_verified: false` attempting `get` on `/product_costs/prod_01`. Expected: `PERMISSION_DENIED`.
3. **Payload 03 — Identity Spoofing on Order Creation (`orders`)**: Verified seller `uid_seller_1` creates `/orders/ord_01` with `createdByUid: "uid_seller_2"`. Expected: `PERMISSION_DENIED`.
4. **Payload 04 — Self-Privilege Escalation (`users`)**: Verified user `uid_attacker` creates `/users/uid_attacker` with `role: "ADMINISTRADOR"`. Expected: `PERMISSION_DENIED` (non-admin self-registration can only set `VENDEDOR` or pre-authorized non-admin role, never `ADMINISTRADOR`).
5. **Payload 05 — PII Lateral Scraping (`users/{userId}/private/pii`)**: Verified user `uid_seller_2` attempts `get` on `/users/uid_seller_1/private/pii`. Expected: `PERMISSION_DENIED`.
6. **Payload 06 — Acquisition Cost Scraping (`product_costs`)**: Verified seller `uid_seller_1` attempts `get` or `list` on `/product_costs/prod_01`. Expected: `PERMISSION_DENIED`.
7. **Payload 07 — Path ID Poisoning (`clients`)**: Verified admin creates `/clients/` with a 300-character ID or invalid characters `client$bad!id`. Expected: `PERMISSION_DENIED` (`isValidId` rejects).
8. **Payload 08 — Value Poisoning on Update (`orders`)**: Verified seller updates whitelisted `notes` on `/orders/ord_01` with a 50,000-character string or boolean `true`. Expected: `PERMISSION_DENIED` (`isValidOrder(incoming())` wraps entire `allow update`).
9. **Payload 09 — Terminal State Bypass (`orders`)**: Verified seller attempts to update `notes` on `/orders/ord_completed` whose `existing().status == "CONCLUIDO"`. Expected: `PERMISSION_DENIED`.
10. **Payload 10 — Forged Client Timestamp (`orders`)**: Verified seller creates `/orders/ord_02` with `createdAt` set to a past timestamp (`2020-01-01T00:00:00Z`) instead of `request.time`. Expected: `PERMISSION_DENIED`.
11. **Payload 11 — Orphaned Order Item (`order_items`)**: Verified seller creates `/order_items/item_orphan` referencing non-existent `orderId: "ord_ghost_999"` outside an atomic batch creating that order. Expected: `PERMISSION_DENIED`.
12. **Payload 12 — Audit & Stock Ledger Tampering (`audit_logs` / `stock_movements`)**: Verified admin attempts `update` on `/audit_logs/log_01` or `delete` on non-demo `/stock_movements/mov_real_01` (`isDemo: false`). Expected: `PERMISSION_DENIED`.
