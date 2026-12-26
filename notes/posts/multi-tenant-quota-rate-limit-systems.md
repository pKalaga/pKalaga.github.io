# Building Multi-Tenant Quota and Rate-Limit Systems

A customer can stay within its API limits and still slow down a shared service for other customers. The problem is that requests arriving at an acceptable rate can occupy too many resources when they take longer to finish.

This note is for engineers designing a service that handles both background jobs and requests that need a quick response. It follows a price import through admission, durable job storage and execution. The aim is to let imports use available capacity without making checkout wait for them.

Three controls serve different purposes:

| Control | Question it answers | Example |
|---|---|---|
| Quota | How much work can a tenant submit during an accounting period? | Work units spent on accepted jobs each month |
| Rate limit | How quickly can a tenant submit requests? | Requests or estimated work units per second |
| Concurrency limit | How much work can a tenant run at once? | Database connections occupied by active writes |

A **tenant** is a customer with its own identity and allowance, even when it shares infrastructure with other customers. None of these controls replaces the other two. A monthly quota does not prevent a burst, and a rate limit does not bound the resources held by slow requests.

## Why an allowed import can stall checkout

A cashier at a corner shop scans a carton of milk. The register displays "Looking up price" and stops responding. Across town, a supermarket chain is uploading 50,000 price changes for tomorrow's sale.

Both retailers use the same checkout service. They have separate catalogs and subscriptions, but their requests use one pool of 100 database connections. The chain sends one price change per request at 80 updates per second, below its rate limit of 100. The import also fits within its monthly quota: it uses only 2.5% of the allowance.

The request rate and quota usage look acceptable. The number of updates still running does not.

### A slower write holds a connection longer

In this example, the database uses [synchronous replication](https://www.postgresql.org/docs/current/runtime-config-wal.html#GUC-SYNCHRONOUS-COMMIT). The primary server waits for a standby server to confirm that it recorded each change on disk before reporting success. The service's import worker holds a database connection until that update finishes.

An update normally holds its connection for 50 milliseconds. Now suppose a scheduled backup reads from the same disk that the standby uses to record changes. The standby's writes wait behind those reads, adding 950 milliseconds to the confirmation time. Each update now holds a connection for one second, although the chain still sends 80 updates per second.

To estimate the average connections needed to sustain the import, multiply its arrival rate by its connection hold time. Price lookups across the stores need another 30 connections on average.

| Condition | Connections needed to sustain the import | Connections needed for imports and lookups |
|---|---|---|
| Before the backup: 50 ms per write | 80 writes/s x 0.05 s = 4 | 4 + 30 = 34 |
| During the backup: 1 s per write | 80 writes/s x 1 s = 80 | 80 + 30 = 110 |

The service would need 110 connections to sustain both workloads, but the pool contains only 100. Requests begin waiting for a connection. A price lookup does not need the standby's confirmation, but it still needs a connection from that pool.

The import workers wait for the standby. The cashier waits for a worker to release a connection. This is the **noisy neighbor problem**: one tenant occupies resources that another tenant needs.

The stores, backup behavior and numbers are illustrative. They show how longer connection hold times can cause contention without any increase in request rate.

## Let the import wait, not the cashier

Rescheduling the backup would remove this particular source of disk contention. It would not protect checkout the next time writes slow down. Tomorrow's prices can arrive later; the customer at the register needs a response now.

The service therefore needs to control which workload bears the delay.

| Option | Benefit | Limitation or cost |
|---|---|---|
| Expand the connection pool | More writes can run if the database has spare capacity. | More concurrent queries can worsen performance if the database is already saturated. |
| Lower the chain's rate to 20 writes/s | At one second per write, the import needs about 20 connections. | The import takes about 42 minutes instead of 10, even when writes are healthy. |
| Queue imports | A brief burst can wait for workers to catch up. | Workers can still occupy every connection, and a queue grows if arrivals exceed completions. |
| Cap each tenant's active writes | A slow import occupies a bounded share of the pool. | Several tenants can still fill the pool together. |
| Reserve connections for checkout | Imports cannot occupy connections set aside for lookups. | Reserved connections can remain idle when checkout demand is low. |

I'd combine a checkout reserve with a per-tenant concurrency limit. In this example, lookups have 40 connections and imports share the other 60. Each tenant can occupy at most 20 import connections across all its jobs, leaving room for three busy tenants.

With healthy writes, the chain needs only four connections on average and can sustain 80 updates per second. With one-second writes, its 20 connections complete about 20 updates per second. Sustaining the original arrival rate would still require 110 connections in total, but the cap prevents the import from occupying 80.

With the cap in place, the import occupies 20 connections and lookups occupy 30 on average. That leaves 40 import connections and 10 checkout connections idle while the chain has work waiting. The unused capacity is the cost of the fixed per-tenant cap and the separate checkout reserve.

These allocations illustrate the tradeoff, not a production sizing rule. Size the checkout reserve from peak lookup demand and the latency target, rather than the average of 30 connections.

### Bound the queue and slow new submissions

A concurrency limit moves excess work into a queue; it does not remove that work. Once the chain's 20 connections are busy, 80 updates arrive each second but only 20 finish. The queue grows by 60 updates per second.

An initially empty queue with space for 120 waiting updates fills in about two seconds under those conditions. A longer slowdown requires the importer to reduce its submission rate.

Give each tenant a bounded queue. When that queue is full, reject new jobs before charging monthly quota, but continue processing jobs already accepted. The importer can pause and resume from its last accepted update. One store's full queue should not prevent other stores from submitting work to their own queues.

## Reserve critical capacity and share background capacity fairly

The checkout reserve and the import scheduler solve different problems. The reserve keeps import work out of checkout connections. The scheduler decides which tenant receives the next available import connection.

Production examples illustrate both choices.

### Stripe separates critical requests from less urgent work

Stripe [describes reserving capacity](https://stripe.com/blog/rate-limiters) so that listing past charges does not crowd out creating a charge. The checkout reserve applies the same principle: background work cannot consume all the capacity needed for a critical request.

Stripe also distinguishes the reasons for throttling. Its [API documentation](https://docs.stripe.com/rate-limits) describes a `Stripe-Rate-Limited-Reason` header on rate-limited `429` responses. An `endpoint-rate` response calls for more time between requests; an `endpoint-concurrency` response calls for fewer requests running at once.

### SQS gives quieter tenants a turn

[Amazon SQS fair queues](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-fair-queues.html) track tenants with messages in progress. If one tenant occupies a disproportionate share, SQS prioritizes messages from quieter tenants. If no other tenant is waiting, consumers can continue taking the busy tenant's messages without a fixed per-tenant consumption rate.

Sharing spare capacity improves utilization, but the service must consider how quickly it can make that capacity available to another tenant. A scheduler can select a different tenant when a worker becomes free. It cannot instantly reclaim a connection from a query already running.

For price imports, I'd rotate among tenants within the 60-connection import pool and retain the per-tenant cap. Checkout would keep its separate reserve. Fair scheduling would improve access to background capacity without making checkout depend on an import finishing.

## Apply each control at the right stage

The concurrency cap protects connections, but it does not prevent a tenant from submitting 50,000 requests at once or exhausting its monthly allowance. Rate limits and quotas act before the worker starts.

Each price change follows this path:

| Stage | Decision | Accounting |
|---|---|---|
| API gateway | Does this attempt pass all applicable rate checks? | Request counts and estimated work units per second |
| Durable job store | Can the service accept this new job? | Queue space and monthly quota |
| Import worker | Can this tenant use an import connection now? | Connections occupied across all workers sharing the pool |

Passing the gateway does not guarantee that the job store will accept a new job. Acceptance into the job store does not guarantee that a worker can start it immediately.

### Check every attempt at the gateway

Suppose the chain uses two import clients. Each sends 40 requests per second, below its client limit of 50. Their combined rate of 80 is below the tenant's sustained limit of 100 writes per second. Adding another client must not increase the tenant's allowance.

Derive tenant and client identities from the authenticated caller. An IP address is not a reliable tenant identity: several stores can share one address, and one chain can use many.

Every attempt, including a retry, faces the client, write-endpoint and tenant rate checks. Check all three together and debit their allowances only if every check passes. A rejection by one of these rate checks must not consume tokens from the others.

The tenant also has an API-wide rate budget of 500 **work units** per second. Work units are estimates of request cost: a metadata lookup costs one, a database read two, a price update five and a search across many partitions 20. At 80 updates per second, the import spends 80 x 5 = 400 units per second, leaving 100 for the same tenant's other calls.

The example uses a **token bucket** to allow short bursts. Credit accumulates at the configured refill rate up to a fixed capacity, and requests spend that credit. The tenant bucket refills at 500 units per second and holds at most 1,000 units. This bounds the sustained rate while allowing accumulated credit to fund a burst.

Cost weights do not replace concurrency limits. Compare the estimates with CPU time, connection hold time and downstream calls. Google's SRE book explains in [Handling Overload](https://sre.google/sre-book/handling-overload/) that the cost of serving the same request can change. During the backup, a price update still spends five units but holds its connection 20 times as long.

### Charge monthly quota once per accepted job

The monthly quota is a separate budget from the rate bucket, even though this example uses the same work-unit weights. It allows 10 million units and resets at midnight UTC on the first day of each month. The 50,000 price changes cost 250,000 units, or 2.5% of that allowance.

A lost response must not turn one accepted price change into two quota charges. If the service accepts a job and the importer retries after losing the response, both attempts face the rate checks. Only the first acceptance spends five units of monthly quota.

Identify each job with a unique `(tenant_id, operation_id)` in the durable job store. If that ID already exists, return the existing job when the payload matches. Reject the request if it reuses the ID for a different price change.

For a new ID, check queue space and quota, deduct five units and insert the job in one serializable transaction. If another request inserts the same ID first, roll back and read that job. Apply the same payload check before returning it.

Keep the job's identity and payload record throughout the client's retry window, including retries across a month boundary. Duplicate detection prevents a second acceptance charge; it does not by itself prevent a repeated write during execution. A worker can crash after applying the price but before recording completion, so the destination must also handle a repeated write safely.

### Enforce concurrency across the whole import pool

When an import connection becomes free, select a tenant with queued work and fewer than 20 active writes. Rotate among eligible tenants so one queue does not take every turn.

Enforce the per-tenant ceiling across all workers sharing the pool. If ten workers each enforce a local ceiling of 20, their combined activity can exceed the tenant's intended limit and fill the import pool.

Taking turns works well for jobs of similar size. For mixed sizes, **deficit round robin** assigns scheduling credits to each active queue on every turn. Dispatching a job subtracts its estimated cost, and unused credits carry forward. A 20-unit job at the front of a queue that earns five units per turn can run on the fourth turn.

Scheduling credits are separate from rate tokens and monthly quota. Choose scheduling costs that represent the worker effort you want to share fairly; do not assume the gateway's fixed weights accurately represent connection hold time.

Release a connection only when the database operation finishes or cancellation takes effect. A caller's timeout does not prove that its query stopped.

## Tell the importer why it must stop or wait

When requests back up, connection wait time can rise even though the arrival rate stays normal. Callers then time out and retry. If the original queries continue running, retries add work when the service has less capacity to handle it.

The response should distinguish a rate violation, a full queue, exhausted quota and service-wide overload. Each condition calls for a different client action.

| Condition | API response | Client action |
|---|---|---|
| The tenant submits updates too quickly. | [429 Too Many Requests](https://www.rfc-editor.org/rfc/rfc6585.html#section-4) with the limiting scope and a retry delay | Pace new submissions. |
| The tenant's queue is full. | `429` with a queue-specific reason | Pause new submissions, then resume at a rate the workers can sustain. |
| The tenant has exhausted its monthly allowance. | Quota-exhaustion reason and reset time | Wait for the reset or request more quota. |
| The service is overloaded across tenants. | [503 Service Unavailable](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/503) | Back off; increasing tenant quota will not fix service-wide overload. |
| The importer did not receive the response. | No confirmed outcome | Retry with the same operation ID. |

For a positive [Retry-After](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Retry-After) delay expressed in seconds, round up to a whole second. The importer should wait at least that long and add a small random delay to avoid synchronized retries. It should stop retrying when its deadline expires.

The retry delay estimates when capacity may become available. It does not reserve that capacity for the caller.

### Distinguish missing policy from missing usage data

A cached policy describes a tenant's allowance. It does not establish the tenant's remaining rate tokens or monthly quota.

| Failure | Service behavior |
|---|---|
| The policy service is unavailable. | Use the last valid policy until its cache deadline. Return `503` if no valid policy remains. |
| A policy update is malformed. | Reject the update rather than replacing a valid policy with it. |
| The rate-counter store is unavailable. | Return `503` for new import submissions rather than guessing the remaining rate allowance. |
| The durable quota balance is unavailable. | Return `503` for new import submissions rather than accepting jobs without a reliable quota check. |

For critical price lookups, I'd allow a small emergency rate budget while retaining the checkout connection limit. Allocate that budget across the fleet: if it can spare 100 reads per second across ten gateways, each gateway receives 10, not 100.

Starting another gateway must not increase the fleet's emergency allowance. Cached policy alone is not permission to recreate the normal allowance at every gateway.

## Preserve the global allowance across regions

The design so far assumes one region. All gateways can send a tenant's rate checks to one server that owns its counters. This keeps accounting straightforward, but a busy tenant can overload that server. Gateways farther away also pay for a network round trip on every check.

Local decisions in two regions require a new constraint: regional allowances must add up to no more than the tenant's global allowance.

### A fixed split can leave usable credit in the wrong region

The tenant can spend 500 units per second and accumulate up to 1,000 units for a burst. Giving each region the full refill rate and burst capacity would double both allowances. Instead, split both:

| Allocation | Refill per second | Maximum accumulated credit |
|---|---|---|
| Region A | 300 units | 600 units |
| Region B | 200 units | 400 units |
| Total | 500 units | 1,000 units |

After the database recovers, send all 80 updates per second to region A. Assume the other rate checks have enough credit. The import spends 400 units per second, but A replenishes only 300.

Starting with 600 units, A loses credit at a net rate of 100 units per second and runs out in six seconds. The import is then throttled despite using only 80% of the global refill rate. Region B's unused allowance cannot help A under the fixed split.

A fixed split may be acceptable when traffic is predictable. For shifting traffic, a coordinator can assign each region a **lease**: permission to use a share of the allowance for a limited time. The [Doorman design](https://github.com/youtube/doorman/blob/master/doc/design.md) illustrates leasing shares of a rate limit. At renewal, the coordinator can move more of the rate toward A.

Leases remove coordination from individual request checks. For example, 20,000 active tenant-region leases renewed every five seconds average 4,000 renewals per second, even if gateways make a million local decisions per second. Stagger the renewals to avoid concentrating that load.

### Transfer permission without creating extra credit

A share must not be spendable in two regions at once. Before transferring it, stop the previous owner from spending it or wait for its lease to expire, allowing a margin for clock skew. A disconnected region must stop spending when its lease expires.

Changing a refill allocation changes how quickly the region earns credit; renewal must not refill its bucket. If its burst allocation shrinks, cap saved credit at the new maximum. Start a new allocation empty unless unused credit can be transferred safely from the previous owner.

### Reconcile monthly quota before releasing a reservation

Monthly quota does not replenish like rate credit. If a region reserves 50 of the last 500 monthly units, only 450 remain available elsewhere.

Lease expiry does not prove that the reserved 50 units went unused. Reconcile durable usage before returning any reservation to the available balance. Keeping one authoritative job store is an alternative to distributing monthly quota reservations.

## Verify isolation before rollout

The design succeeds only if checkout remains responsive while imports wait. Test the connection reserve and concurrency cap separately from changes to the rate policy.

### Reproduce the connection shortage

Replay the import at 80 updates per second alongside a steady stream of corner-shop price lookups. Add 950 milliseconds to each write confirmation while the worker holds its connection. A delay before the worker borrows a connection does not reproduce this failure.

Measure checkout's connection wait time separately from its query execution time. Without isolation, the model predicts rising connection wait time while query execution stays roughly unchanged. Repeat with the reserve and cap enabled, then compare the corner shop's 99th-percentile lookup latency between runs and against the healthy baseline.

With isolation enabled, the chain should occupy at most 20 import connections. Once those are busy, its initially empty 120-job queue should fill in about two seconds at the original submission rate. Check checkout latency against the service's target, not only against the unprotected run.

If lookups slow down despite available connections, investigate contention inside the database, such as locks or CPU saturation. Reserving connections cannot eliminate those bottlenecks.

### Evaluate the rate policy without rejecting real work

Before enforcing new rates, evaluate the proposed policy using separate counters. Debit those counters for attempts that pass the simulated rate checks so the evaluation captures credit depletion and bursts. Do not let the evaluation reject real requests or spend real quota.

Record the policy version, limiting scope, queue age, active connections, quota usage, limiter latency and errors. Aggregate metrics by tier, operation and region. Use sampled traces to investigate individual tenants.

### Roll out and preserve accounting

Warn affected clients before enforcement. Begin with a small group of whole tenants, applying the policy consistently across all gateways that serve them. Pause the rollout if checkout misses its latency target.

Keep the previous policy ready for rollback. Preserve rate balances and quota usage when switching versions; a policy change must not create a new allowance.

I'd start with one rate-limit owner per tenant, a durable quota record, bounded queues and concurrency enforcement at the import pool. Add regional leases only when the cost of reaching the rate-limit owner warrants the coordination they require. The outcome to verify is that the cashier can finish the lookup while the supermarket's prices are still loading.

## Appendix: implement the rate check

### Choose the meaning of "100 writes per second"

Different algorithms enforce different contracts. Select the contract before choosing the implementation.

| Algorithm | Behavior | Tradeoff |
|---|---|---|
| Fixed window | Count admitted requests in aligned intervals. | 100 writes just before a boundary and 100 just after can all pass. |
| Sliding-window log | Enforce a strict count in any rolling second. | Store a timestamp per admitted write in the window. |
| Sliding-window counter | Estimate a rolling count from the current window and a fraction of the previous one. | Two counters save space but can overcount or undercount clustered traffic. |
| Token bucket | Replenish credit at a fixed rate and allow accumulated credit to fund bursts. | The sustained rate is bounded, but the count in every rolling second is not. |
| Leaky bucket queue | Release queued work at a controlled pace. | Requests wait, and the queue needs a size limit. |

The example uses a token bucket because an importer may reconnect with a short backlog. Each write spends one token from the write bucket. On each request, calculate the credit earned since the previous update and cap the result at the bucket's capacity. This avoids a refill timer for every tenant.

```text
available = min(capacity, balance + elapsed_seconds * refill_rate)
admit if available >= cost
on admission: balance = available - cost
```

For the example in [Tinkerbox's Python token bucket](https://github.com/pKalaga/tinkerbox/tree/main/snippets/systems/token-bucket-rate-limiter), set `capacity=200` and `refill_rate=100`. Spend 200 tokens, then advance the test clock by 0.25 seconds. `available_tokens` should read 25.

Available rate credit permits admission through the rate check. It does not guarantee queue space or an available database connection.

### Reject jobs whose cost exceeds bucket capacity

An empty bucket can refill. A bucket whose capacity is smaller than the request cost can never admit that request, regardless of the wait.

Consider an export, a background job with a cost that grows with its record count. Suppose it costs 100 units per 10,000 records, rounded up, and has a separate limit of 10 export starts per second.

In the single-region design, a 100,000-record export costs 1,000 units and fits the tenant bucket. If the bucket is empty, its refill rate of 500 units per second provides enough credit in two seconds, assuming no competing spending:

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

One extra record raises the rounded cost to 1,100 units, above the bucket's 1,000-unit capacity. Validate that limit before returning a retry delay. Ask the caller to split the job rather than retry a request that can never fit.

The two-region split creates the same problem for the original 1,000-unit export: neither region's capacity of 600 or 400 is enough. Split the work or safely transfer enough of the existing burst allocation and credit to one owner. Do not create additional global credit to make the job fit.

### Check and debit all three buckets atomically

If two gateways both read the last token before either debits it, both can admit a request. Making each bucket's check and debit atomic prevents that race within one bucket, but not partial spending across buckets.

For example, a gateway could debit the tenant bucket, then reject the write because the client bucket is empty. The rejected request would consume tenant credit that another client needs. The rate check must therefore test all three buckets and debit none unless all can admit the request.

For the example policy `standard-write-v3`, pass the keys to Redis in the order below. Each key receives three arguments: refill rate, capacity and cost per write.

| Redis key | Refill per second, capacity, cost per write |
|---|---|
| `rate:{tenant-123}:all` | `500 1000 5` |
| `rate:{tenant-123}:writes` | `100 200 1` |
| `rate:{tenant-123}:client-a` | `50 100 1` |

The shared `{tenant-123}` hash tag puts all three keys in one Redis Cluster slot. A [Redis Lua script](https://redis.io/docs/latest/develop/programmability/eval-intro/) can then check and update them atomically. Keep a deployment-wide guard, such as 100,000 requests per minute, separate from this per-tenant operation so all tenants do not need to share one slot.

The script returns `[allowed, waitMs]`. With fresh keys, the first write returns `[1, 0]` and leaves 995, 199 and 99 tokens in the three buckets.

If the tenant bucket has enough credit but the write and client buckets are empty, they need 10 ms and 20 ms respectively to admit a write. They refill in parallel, so the required wait is the longer delay. The script returns `[0, 20]` without debiting any bucket. The API rounds that delay up to one second in `Retry-After`.

This Redis 7+ example assumes a fixed policy, distinct keys and validated positive integer inputs. The cost must not exceed the corresponding bucket's capacity. The script uses the [server clock](https://redis.io/docs/latest/commands/time/) and stores thousandths of a token to preserve fractional credit between frequent requests.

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

The stored timestamp never moves backward. Each key expires only after enough idle time to refill an empty bucket. A shorter lifetime, a forward clock jump or eviction could restore a full bucket too soon.

Atomic execution does not make these counters durable quota records. [Redis Cluster replicates asynchronously](https://redis.io/docs/latest/operate/oss_and_stack/reference/cluster-spec/#write-safety), so failover can lose an acknowledged debit. Keep monthly quota accounting in the durable job store rather than relying on Redis rate counters.
