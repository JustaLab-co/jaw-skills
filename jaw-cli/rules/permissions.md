## Permissions

Grant, revoke, and query ERC-7715 permissions on smart accounts. Permissions allow third-party execution of specific operations (spend limits, contract calls) without per-transaction approval.

The `wallet_grantPermissions` params object takes:
- `expiry` — Unix timestamp (seconds) when the permission expires
- `spender` — address of the entity being granted execution rights (your app's backend/signer)
- `permissions.spends` — array of spend limits (native ETH or ERC-20)
- `permissions.calls` — array of contract call permissions

### Grant spend + call permissions

Always include both `spends` and `calls` in the `permissions` object. Providing only one may cause the request to fail.

**ERC-20 spend (100 USDC/day) + call permission:**

```bash
jaw rpc call wallet_grantPermissions \
  '{"expiry":1893456000,"spender":"0xSPENDER_ADDRESS","permissions":{"spends":[{"token":"0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913","allowance":"100000000","unit":"day","multiplier":1}],"calls":[{"target":"0xCONTRACT","selector":"0xSELECTOR"}]}}' \
  -o json -y
```

`allowance` is in the token's smallest unit as a decimal string (USDC has 6 decimals: 100 USDC = `"100000000"`).
`expiry` is a Unix timestamp in seconds.

Spend `unit` options: `minute` | `hour` | `day` | `week` | `month` | `year` | `forever`

**Native ETH spend (0.1 ETH/day) + call permission:**

Use `0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE` (ERC-7528 native token address) for ETH:

```bash
jaw rpc call wallet_grantPermissions \
  '{"expiry":1893456000,"spender":"0xSPENDER_ADDRESS","permissions":{"spends":[{"token":"0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE","allowance":"100000000000000000","unit":"day","multiplier":1}],"calls":[{"target":"0xCONTRACT","selector":"0xSELECTOR"}]}}' \
  -o json -y
```

### Grant multiple spend permissions + call permissions

```bash
jaw rpc call wallet_grantPermissions \
  '{"expiry":1893456000,"spender":"0xSPENDER_ADDRESS","permissions":{"spends":[{"token":"0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE","allowance":"1000000000000000000","unit":"week","multiplier":1},{"token":"0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913","allowance":"100000000","unit":"day","multiplier":1}],"calls":[{"target":"0xCONTRACT","selector":"0xSELECTOR"}]}}' \
  -o json -y
```

Returns an object including a `permissionId` that can be used to revoke the permission later.

### Query active permissions

```bash
jaw rpc call wallet_getPermissions -o json
```

Returns an array of active permission objects. Each has `permissionId`, `account`, `spender`, `start`, `end`, `calls`, `spends`, `chainId`, and `note` when one was given. There is no `expiry` field: the expiry you granted is `end`, in Unix seconds.

### Revoke a permission

Use the `id` field (the `permissionId` returned by `wallet_grantPermissions`):

```bash
jaw rpc call wallet_revokePermissions \
  '[{"id":"0xPERMISSION_ID"}]' \
  -o json -y
```

### Outcome unknown

If another page replaces the approval page while `wallet_grantPermissions` or `wallet_revokePermissions` waits for it, the CLI fails with `Outcome unknown`. The owner may have approved on the first page, so the change may already be on chain. The same applies to `jaw session setup`, `jaw session add` and `jaw session revoke`, which send these methods.

`jaw session setup` saves the session key only after the grant returns. If the owner approved on the replaced page, a live permission, prefunded transfer included, now belongs to a session address whose key was never saved, and `jaw session revoke` does not know about it. Running setup again leaves two live permissions.

1. List the live permissions with `jaw rpc call wallet_getPermissions -o json`, and the saved session with `jaw session status -o json`. If status prints ``No session configured. Run `jaw session setup`.`` instead of JSON, there is no saved session, so it names no permission and no session address.
2. After `jaw rpc call wallet_grantPermissions`, a permission whose `spender` is the one you asked for and whose `end` equals the `expiry` you passed means the grant went through. Store its `permissionId` and do not grant again.
3. After `jaw session setup` or `jaw session add`, find the leftover by what the failed command asked for, never by elimination. `wallet_getPermissions` lists every permission on the account, including ones granted by a dApp, from another machine or through the MCP `jaw_rpc_call` tool.
   - `jaw session add`: the leftover's `spender` is the saved `sessionAddress`, its `end` is the saved `expiry`, and its `permissionId` is neither the saved `permissionId` nor one in `orphanedPermissions`.
   - `jaw session setup`: the leftover's `start` falls within the failed run, its `end` is about `--expiry` days after that (`sessionExpiry` from the config, or 7, when the flag was not passed), and its `calls`, `spends` and `note` match what setup asked for. Its `spender` is usually a new session address that was never saved.

   Revoke a match by `id` before running the command again. Do not revoke a permission for another spender only because the saved session does not name it. When unsure, show it to the owner and let them decide.
4. After `jaw rpc call wallet_revokePermissions`, a permission no longer listed was revoked. Revoke again only if it is still there.
5. After `jaw session revoke`, look up each id in its `failed` list in `wallet_getPermissions`. If any is still listed, run `jaw session revoke` again. If every one is gone, the revokes went through, but the CLI kept the local session because they failed. Run `jaw session revoke --force -o json -y` to delete it, so that a later `jaw session setup` does not carry those ids over as permissions to revoke.

### Key rules

- You MUST provide `spender` — the address of the entity being granted execution rights
- You MUST provide `expiry` as a Unix timestamp in seconds (not milliseconds)
- You MUST encode token amounts in the token's smallest unit (USDC: 6 decimals, ETH: 18 decimals)
- You MUST include both `spends` and `calls` in the `permissions` object — providing only one may cause the request to fail
- You MUST include `multiplier` in each spend object (e.g. `"multiplier": 1`)
- Use `unit` (not `period`) for the spend period: `minute | hour | day | week | month | year | forever`
- For native ETH spend, set `token` to `"0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE"` (ERC-7528 native token address)
- You MUST store the returned `permissionId` to revoke the permission later
- For `wallet_revokePermissions`, pass `id` (not `permissionId`) in the revoke object
- You MUST pass `-y` in AI agent contexts to skip confirmation prompts
- Do NOT resend a grant or revoke that failed with `Outcome unknown`. Check the live permissions first, see above
