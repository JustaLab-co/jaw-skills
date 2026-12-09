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

   `wallet_getPermissions` lists what the wallet stored, and the wallet stores a grant only after its transaction is mined, and removes a revoked one only after the revoke transaction is. The replaced page can stop it between the two, so the list can miss a grant that landed on chain, and `wallet_revokePermissions` cannot revoke that one by `id`, since it reads the permission from the same store. It can also still show a permission whose revoke landed. Check on chain too. For the saved session's own permission, read `permissionOnChain` in the status JSON (`active`, `revoked`, `unapproved`, `mismatch` or `unknown`). `stillLiveOnChain` in the same JSON is not a chain read: it lists the saved orphaned permissions whose expiry has not passed, and one of them can already be revoked. For any other permission, list the account's batches on the permission's `chainId`, newest first, and read the receipt of each batch with status `200`. `wallet_getPermissions` returns `chainId` in hex, and both `-c` and the history filter take a decimal number, so convert it first (`0x14a34` is `84532`):

   ```bash
   jaw rpc call wallet_getCallsHistory '[{"chainId":84532,"limit":100}]' -o json
   jaw rpc call eth_getTransactionReceipt '["0xTRANSACTION_HASH"]' -c 84532 -o json
   ```

   Without `limit`, history returns 20 batches, and without `chainId` it mixes every chain. Pass `-c` with the batch's `chainId`, or the receipt is looked up on the default chain and not found. In a receipt, a log from the permission manager `0xf1b40E3D5701C04d86F7828f0EB367B9C90901D8` whose second topic is the `permissionId` records its grant when the first topic is `0x84b07255c6c3e177513e059044c77d305a6aecf39fbe512d64dcd3cebb59d5ea` (`PermissionApproved`), and its revoke when it is `0x4e675315fe96944f365f4da1440d600a41b31e9484ae6cc0fd9fc7cd4773af67` (`PermissionRevoked`). The manager emits other events with the same second topic, so match both topics. Finding no match in the batches you read does not prove that nothing landed.

   A batch with status `100` can have landed too. It moves to `200` when the page that sent it asks the proxy to check it after the wait, or when the proxy's settlement job finds it, and that job can be off. The replaced page never asks. Look such a batch up by its `id`, which is its userOpHash:

   ```bash
   jaw rpc call eth_getUserOperationReceipt '["0xBATCH_ID"]' -c 84532 -o json
   ```

   A found batch has its transaction receipt under `receipt`, with the manager's logs. The bundler only finds recent operations: one it found 1,000 blocks back answered `null` about an hour later. So `null` does not mean the batch failed. Search the manager's logs instead, or take the batch to the owner as unknown.

   Search the logs by topic. A revoke is the `PermissionRevoked` topic followed by the `permissionId`. A grant missing from `wallet_getPermissions` has no `permissionId` to match, and you cannot recompute it, since the grant hashes a random salt. Search it by the `PermissionApproved` topic alone, on the chain the grant was sent on, which is the `-c` of the failed command or the default chain. Start from a block shortly before the failed command. From `0x0`, the CLI timed out after 120 seconds on Base Sepolia. Blocks come at a different rate on each chain (Base and Base Sepolia make one every 0.2 seconds, 432,000 a day), so do not count back by a fixed number. Read the `number` and `timestamp` of the latest block, pick a candidate `fromBlock`, read its `timestamp`, and step further back until it is earlier than the failed command. Block numbers go in hex:

   ```bash
   jaw rpc call eth_getBlockByNumber '["latest",false]' -c 84532 -o json
   jaw rpc call eth_getBlockByNumber '["0xFROM_BLOCK",false]' -c 84532 -o json
   jaw rpc call eth_getLogs '[{"address":"0xf1b40E3D5701C04d86F7828f0EB367B9C90901D8","topics":["0x84b07255c6c3e177513e059044c77d305a6aecf39fbe512d64dcd3cebb59d5ea"],"fromBlock":"0xFROM_BLOCK","toBlock":"latest"}]' -c 84532 -o json
   ```

   The account is not a topic, so this returns grants of every account. In each log's `data`, the 32-byte words after the first one hold `account`, `spender`, `start` and `end`, in that order. Keep the logs whose `account` is the wallet, then match them against what the failed command asked for. After `wallet_grantPermissions` or `jaw session add`, `spender` and `end` must match exactly, as steps 2 and 3 say. After `jaw session setup`, the spender is a new address that was never saved, so look for a `start` within the failed run and an `end` about `--expiry` days after it, then check its calls and spends as step 3 says. A match's second topic is its `permissionId`.

   When the list and the chain disagree, show both to the owner and let them decide. Do not grant or revoke again on the list alone.
2. After `jaw rpc call wallet_grantPermissions`, a permission whose `spender` is the one you asked for and whose `end` equals the `expiry` you passed means the grant went through. Store its `permissionId` and do not grant again.
3. After `jaw session setup` or `jaw session add`, find the leftover by what the failed command asked for, never by elimination. `wallet_getPermissions` lists every permission on the account, including ones granted by a dApp, from another machine or through the MCP `jaw_rpc_call` tool.
   - `jaw session add`: the leftover's `spender` is the saved `sessionAddress`, its `end` is the saved `expiry`, and its `permissionId` is neither the saved `permissionId` nor one in `orphanedPermissions`.
   - `jaw session setup`: the leftover's `start` falls within the failed run, and its `end` is about `--expiry` days after that (`sessionExpiry` from the config, or 7, when the flag was not passed). Then check that its `calls` have the targets and its `spends` the tokens that setup asked for, and its `note` if one was passed. Do not expect an exact match: before granting, setup may add a `transfer(address,uint256)` call on the first ERC-20 spend token, or raise that token's spend limit to cover network fees, and the list shows calls as selectors and allowances in hex. Its `spender` is usually a new session address that was never saved.
   - `jaw session setup` over an active session, when the owner chose to revoke the old permission: setup sends that revoke before any grant, and the error can come from it. If setup did not print `Old permission revoked.`, no grant was sent. Check the saved `permissionId` as in step 4 before running setup again.

   Revoke a match by `id` before running the command again. Do not revoke a permission for another spender only because the saved session does not name it. When unsure, show it to the owner and let them decide.
4. After `jaw rpc call wallet_revokePermissions`, a permission no longer listed was revoked. One still listed may be revoked on chain already (see step 1). Revoke again only if the chain shows it live.
5. After `jaw session revoke`, look up each id in its `failed` list in `wallet_getPermissions`. If any is still listed and live on chain (see step 1), run `jaw session revoke` again. If every one is gone, the revokes went through, but the CLI kept the local session because they failed. Run `jaw session revoke --force -o json -y`, so that a later `jaw session setup` does not carry those ids over as permissions to revoke. `--force` does not skip the wallet: it opens the approval page again and sends a revoke for every id the session still names. The revokes of ids already gone are expected to fail, and the local session is deleted after those attempts (`localSessionDeleted: true`).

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
