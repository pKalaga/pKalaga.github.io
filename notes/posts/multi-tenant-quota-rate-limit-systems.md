# Building Multi-Tenant Quota and Rate-Limit Systems

Suppose a customer starts a bulk sync of 50,000 records. Two clients each send 40 writes per second. Both stay below their individual limits, and together they stay below the tenant's limit of 100 writes per second. A few minutes later, other customers start waiting for a database connection.

The request rate hasn't changed. But each write now holds a connection for **one second instead of 50 milliseconds**.

Assume each write uses one connection from a pool of 100. Other tenants need 30 connections on average. To keep up with the sync, the pool needs enough connections to cover the arrival rate multiplied by the average time each write holds one.

```text
                         Sync demand              Total demand
Normal writes            80/s x 0.05 s =  4       4 + 30 =  34
Slow writes              80/s x 1.00 s = 80      80 + 30 = 110
```

The pool can't lend out 110 connections. A customer reading a single record can end up waiting behind the sync. Cutting the sync rate from 80 to 20 writes per second would help during the slowdown, but it would also make a healthy sync take four times as long.

I'd keep the rate limit and put a second control at the database: **let this tenant's sync hold at most 20 connections at once**. At 50 ms per write, the sync needs only four on average. At one second per write, its throughput falls to about 20 writes per second without a policy change.

The numbers are a capacity model, not production measurements. Let's follow one write through a shared API to see where each limit belongs, then split the traffic across two regions.

## Follow a write from the gateway to the database

This API accepts writes as background jobs. The gateway authenticates the caller and derives the tenant and client IDs from the verified identity. An IP address would group unrelated customers behind the same corporate proxy, and a client-supplied tenant ID alone wouldn't establish who owns the budget.

```text
Gateway       Check service capacity and estimate the cost
    |
Rate limiter  Debit tenant, endpoint and client buckets together
    |
Job store     Check for a retry, debit quota and enqueue the job
    |
Scheduler     Choose a tenant with work and an available permit
    |
Database      Hold the permit until the write releases its connection
```

A **quota** caps the work accepted over a contract period. A **rate limit** controls how quickly the API admits requests, including retries. A **concurrency limit** bounds the work occupying a resource right now. Each gives capacity back at a different time.

| Scope | Example policy | When capacity returns |
|---|---|---|
| API deployment | 100,000 requests per minute | At the next minute boundary |
| Tenant contract | 10 million work units per calendar month | At the next month boundary in UTC |
| Tenant across all clients | 500 units/s, burst of 1,000 | As the bucket refills |
| Tenant's write endpoint | 100 writes/s, burst of 200 | As the bucket refills |
| Client within the tenant | 50 requests/s, burst of 100 | As the bucket refills |
| Tenant's sync workers | 20 connections from this pool | When a write releases a connection |

The endpoint and client limits sit under the tenant limit. Adding another client gives the sync a new client bucket, but it doesn't buy the customer another 500 units per second.

## Put a price on work before accepting it

At a flat 500 requests per second, a metadata lookup and a search across 100 partitions cost the same. Instead, give clients a price they can calculate before they send a request. Here's an excerpt from the example tenant's policy:

```json
{
  "policyId": "standard-write-v3",
  "tenantId": "tenant-123",
  "ratePerSecond": 500,
  "burst": 1000,
  "window": "month",
  "quota": 10000000,
  "operationCosts": {
    "read": 1,
    "databaseRead": 2,
    "write": 5,
    "search": 20,
    "exportPer10000Records": 100
  },
  "version": 3
}
```

At five units per write, the sync spends 400 units per second and needs 250,000 units for all 50,000 records, or 2.5% of the monthly quota. Both budgets have room. Neither tells us whether the database has a free connection.

For an export, the server validates the requested size and charges 100 units for every 10,000 records, rounding up. A 100,000-record export fits a full 1,000-unit bucket. One more record raises the cost to 1,100. Waiting won't help: the bucket can never hold that much. Ask the client to split the job instead of sending it into a retry loop.

A separate limit of 10 export starts per second can protect the job scheduler from a rush of small jobs.

These prices are estimates. Compare them with connection time, CPU and downstream calls by operation. As Google's SRE book explains in [Handling Overload](https://sre.google/sre-book/handling-overload/), the relationship between request count and resource consumption can change. That's why the worker still needs a connection limit even with a well-calibrated price list.

## Decide what a burst means

Does "100 writes per second" mean at most 100 in **any** second, or 100 per second **on average** with room to catch up after an idle period? A client reconnecting after a network interruption will notice the difference.

| Algorithm | What it promises | Tradeoff |
|---|---|---|
| Fixed window | Count up to a limit in each aligned interval | 100 writes just before a boundary and 100 just after can all pass |
| Sliding-window log | Count accepted writes in the preceding interval | Exact, but retains a timestamp per accepted write in the window |
| Sliding-window counter | Add the current count to a fraction of the previous count based on how much of that interval is still in view | Uses two counters but can overcount or undercount clustered traffic |
| Token bucket | Save unused capacity up to a fixed burst size | Bounds the sustained rate, not the count in every rolling second |
| Leaky bucket queue | Release work at a controlled pace | Adds waiting time and needs a queue bound |

The sync API uses token buckets. Each bucket has a refill rate, a capacity and a balance. Refill it when a request arrives rather than running a timer for every idle tenant.

```text
available = min(capacity, balance + elapsed_seconds * refill_rate)
admit if available >= cost
on admission: balance = available - cost
```

A full write bucket can admit 200 writes immediately and another 25 after 250 ms. That's permission to submit work, not a promise to run 225 writes in parallel. The other buckets and the queue must also have room.

Try the same burst in [Tinkerbox's Python token bucket](https://github.com/pKalaga/tinkerbox/tree/main/snippets/systems/token-bucket-rate-limiter). Set `capacity=200` and `refill_rate=100`, spend 200 tokens and advance the test clock by 0.25 seconds. `available_tokens` should read 25. A lock protects this balance across threads in one process. What happens when two gateways share it?

## Debit all the rate buckets or none of them

If two gateways both read the last token before either subtracts it, both can accept the write. Making the check and debit atomic for each bucket fixes that race but leaves another problem. A gateway can debit the tenant, discover an empty client bucket and reject the request. One busy client's rejected requests can now drain the budget shared by the other clients.

For each write, check these three buckets together. Each row supplies one Redis key and three arguments: refill per second, burst capacity and cost.

| Redis key | Refill, burst, cost |
|---|---|
| `rate:{tenant-123}:all` | `500 1000 5` |
| `rate:{tenant-123}:writes` | `100 200 1` |
| `rate:{tenant-123}:client-a` | `50 100 1` |

The shared `{tenant-123}` hash tag puts the keys in one Redis Cluster slot. A short [Redis Lua script](https://redis.io/docs/latest/develop/programmability/eval-intro/) can inspect all three without another request interleaving. Keep the service-wide gate separate: putting every tenant in one slot to share a global counter would undo the partitioning.

This Redis 7+ example assumes a fixed policy, distinct keys and validated positive integer inputs with cost no greater than capacity. It uses the [server clock](https://redis.io/docs/latest/commands/time/) and stores thousandths of a token. At 50 tokens per second, each millisecond adds 50 thousandths, so frequent requests don't lose fractional credit.

```lua
local t = redis.call("TIME")
local now = t[1] * 1000 + math.floor(t[2] / 1000)
local updates, waitMs = {}, 0

for i, key in ipairs(KEYS) do
  local j = 3 * i
  local rate = tonumber(ARGV[j - 2])
  local capacity = tonumber(ARGV[j - 1]) * 1000
  local cost = tonumber(ARGV[j]) * 1000
  local row = redis.call("HMGET", key, "milli", "updated_ms")
  local balance, last = capacity, now
  if row[1] or row[2] then
    balance, last = tonumber(row[1]), tonumber(row[2])
  end

  local at = math.max(now, last)
  balance = math.min(capacity, balance + (at - last) * rate)
  if balance < cost then
    local refillMs = math.ceil((cost - balance) / rate)
    waitMs = math.max(waitMs, at - now + refillMs)
  end
  local ttl = at - now + math.ceil(capacity / rate)
  updates[i] = {balance - cost, at, ttl}
end

if waitMs > 0 then return {0, waitMs} end
for i, key in ipairs(KEYS) do
  local u = updates[i]
  redis.call("HSET", key, "milli", u[1], "updated_ms", u[2])
  redis.call("PEXPIRE", key, u[3])
end
return {1, 0}
```

The result is `[allowed, waitMs]`. With fresh keys, the first write returns `[1, 0]` and leaves balances of 995, 199 and 99 tokens. Now suppose the write and client buckets are both empty. They need 10 ms and 20 ms respectively to refill one token. The script returns `[0, 20]` and debits nothing. The waits overlap, so the client needs the longer delay, not their sum.

The script keeps the stored timestamp from moving backward and sets each key's lifetime long enough to refill an empty bucket. Expire it sooner and the next request gets a fresh burst. A forward clock jump, eviction or a failover that loses an acknowledged debit can also give capacity back early. [Redis Cluster replicates asynchronously](https://redis.io/docs/latest/operate/oss_and_stack/reference/cluster-spec/#write-safety), so this rate limiter isn't the record of what a customer owes.

## Charge a retry for traffic, not for a second job

Suppose the job store commits a write and the gateway loses the response. The client retries. The second HTTP request consumes capacity, but the customer still wants one record written.

The retry passes through the rate limiter again. In the durable job store, a unique key on `(tenant_id, operation_id)` identifies the original submission. If the payload matches, return the existing job. If the client reused the ID for different work, reject the conflict.

For a new submission, check queue space and the remaining monthly quota, debit five units and insert the queued job in one serializable transaction. If another request wins the race for the same ID, roll back and read its job. Keep the deduplication record through the retry window, even across a month boundary.

This contract charges for **accepted** work. A rejected submission can spend rate tokens but never consumes monthly quota. Recording one job doesn't guarantee that a worker runs once: a worker that retries after a crash also needs an idempotent write at the destination.

## Give the next free connection to the right tenant

The 20-connection cap applies across all workers using that pool. Giving each of ten workers its own 20 permits would let the tenant occupy all 100 connections. Acquire a shared permit at dispatch. If a worker times out, don't release the permit until the database operation finishes or cancellation takes effect.

Even with that cap, five busy tenants can fill the pool. A sixth tenant with one small update shouldn't have to wait for five bulk syncs to finish. Keep a queue per tenant and rotate among nonempty queues that have a free permit. Reserve a separate share of connections for interactive reads if they need guaranteed headroom.

For mixed job sizes, use **deficit round robin**. Give each active queue a credit allowance per turn, deduct job costs and carry unused credit forward. A 20-unit job in a queue earning five units per turn can run on the fourth turn instead of losing out to cheaper work on every pass.

During the slowdown, 80 writes arrive each second and about 20 finish. Once the workers are busy, **the backlog grows by 60 writes per second**. A queue with room for 120 waiting writes buys about two seconds. When it fills, reject new submissions for that tenant before charging quota. An unbounded queue would turn a short database slowdown into a long recovery.

## Split a tenant's budget across regions

Start with one owner per tenant. Routing every gateway to that owner keeps the balances together. The tradeoff is a network round trip for distant callers and a hot partition when one tenant generates a large share of traffic.

Giving two regions a copy of the 500-unit rate and 1,000-unit burst doubles both allowances. Instead, divide **both** numbers between the regions. For a fixed allocation, the most a bucket can admit over any interval is its initial capacity plus the refill during that interval.

```text
Region A:  600 + 300 x seconds
Region B:  400 + 200 x seconds
Combined: 1000 + 500 x seconds
```

Now replay the sync after the database recovers. Route all 400 units per second to A and leave B idle. Assuming the other limits have room, A drains its full bucket at 100 units per second. **Six seconds later, A starts throttling a tenant that's using only 80% of its global rate.** The missing capacity is sitting unused in B.

The split also changes which jobs can run. The 1,000-unit export used to fit. Now even a full bucket holds only 600 units in A or 400 in B. Retrying in the other region won't help. Either split the export into smaller jobs or let one owner acquire enough of the existing burst budget before accepting it.

### Lease a rate, not a fresh bucket

A coordinator can periodically grant each region a share of the rate for a limited time. The [Doorman design](https://github.com/youtube/doorman/blob/master/doc/design.md) describes this pattern. Apply it to each scope that needs a global bound, not just the parent bucket.

Renewal must preserve the balance. When moving a share, stop the previous owner from spending it before the new owner starts. If an owner is unreachable, wait for its lease to expire with a margin for clock skew. Clamp balances when capacity shrinks, and start newly assigned capacity empty unless unused credit can be transferred safely. Otherwise every rebalance creates another burst.

For an illustrative fleet handling a million requests per second across many deployments, 20,000 active tenant-region leases renewed every five seconds average 4,000 renewals per second. Stagger renewals to avoid a synchronized spike. The coordinator handles those renewals; regional limiters still handle a million decisions per second.

The monthly quota has different rules. If the ledger reserves 50 of the last 500 units for a region, only 450 remain available elsewhere. An expired lease doesn't tell the ledger how many of those 50 units the region spent. Reconcile the durable usage record before returning unused units, or keep the quota check with one authoritative job store.

## Tell clients when waiting will help

Use [429 Too Many Requests](https://www.rfc-editor.org/rfc/rfc6585.html#section-4) when the caller hits its own limit. Use [503 Service Unavailable](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/503) when the shared service is overloaded or cannot safely make a decision. A client shouldn't have to guess whether it exhausted its quota or the platform lost its limiter.

Back in the single-region design, the 100,000-record export fits the bucket. If the bucket is empty, it needs two seconds to accumulate 1,000 units at 500 units per second:

```http
HTTP/1.1 429 Too Many Requests
Content-Type: application/json
Retry-After: 2

{
  "error": {
    "code": "rate_limit_exceeded",
    "scope": "tenant",
    "retryAfterSeconds": 2
  }
}
```

Round a positive delay up to whole seconds for [Retry-After](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Retry-After). The 20 ms wait from the Lua example becomes one second. The delay is an estimate, not a reservation. Other clients can spend the next tokens first.

Clients should wait at least that long, add jitter and bound retries by a deadline. Reuse the operation ID for writes. For an exhausted monthly quota, return a distinct error and the reset time instead of encouraging a retry every few seconds. Expose the policy scope, not internal keys or partition names.

## Decide what survives a limiter outage

A cached policy tells a gateway the size of a bucket. It doesn't tell the gateway how many tokens are left. Treat the policy store and the balance store as separate failure cases.

| Failure | Behavior in this design |
|---|---|
| Policy service unavailable | Use the last valid policy until its cache deadline, then return `503` if no valid policy is available. |
| Invalid policy update | Reject the update. Keep the previous version only while it's valid. |
| Rate store unavailable for a critical read | Fail open only within a preallocated emergency allowance. Keep the connection cap in force. |
| Rate store unavailable for a write or export | Fail closed with `503` rather than starting expensive work without a decision. |
| Regional lease expires during a partition | Stop spending that share. Don't assume the other region is idle. |
| Job store times out during acceptance | Treat the outcome as unknown. Look up the same operation ID before attempting another charge. |

An emergency allowance of 100 reads per second **per gateway** becomes 1,000 across ten gateways. If the fleet can spare only 100, divide those 100 among the gateways in advance. A new replica must not increase the emergency budget.

## Test the tenant that didn't run the sync

Start with a second set of buckets that records what the new policy would reject without changing real admissions or charging quota. Those shadow buckets must spend tokens too. A dry run that only reads a full bucket will approve every request.

Replay the 50,000-record sync beside a small, steady stream of reads from another tenant. Vary one condition at a time:

- **Slow the writes from 50 ms to one second.** Check that the sync holds at most 20 connections. Compare the other tenant's p99 connection wait and read latency with its baseline.
- **Lose a response after the job commits.** Retry with the same operation ID. Expect one job and one five-unit quota debit, even though the gateway handled two attempts.
- **Send all traffic to region A.** With the static split, look for throttling around six seconds and unused capacity in B. That combination points to allocation, not a need to raise the global limit.

Record the policy version and limiting scope with each decision. Track queue age, active connections, quota consumption, limiter latency and errors alongside rejection rates. Aggregate by tier, operation and region; use sampled traces for individual tenants rather than a metric label for every tenant ID.

Warn affected clients, then enforce the policy for a small group of tenants across all gateways. Rolling out by random request would give one customer two policies at once. If other tenants' read latency exceeds its target, pause the rollout and investigate. Keep the previous version available for rollback, and preserve existing balances when switching versions instead of creating full buckets.

For a single region, I'd start with one owner per tenant, a durable quota record and a limit at the connection pool. Add regional leases when the cost of reaching that owner justifies the extra coordination. In the original 50,000-record sync, the result to look for is simple: when writes get slower, the sync takes longer, but the customer reading one record still gets a timely response.
