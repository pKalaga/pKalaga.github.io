# Building Multi-Tenant Quota and Rate-Limit Systems

**The problem:** A customer can stay within every API limit and still slow down a shared service for everyone else. How do you let one customer run a large import quickly without making another customer wait for a single lookup?

## One store updates its prices. Another store's checkout stalls.

Imagine you're at a corner shop. The cashier scans a carton of milk. The register says "Looking up price" and stays there.

Across town, a supermarket chain is uploading 50,000 price changes for tomorrow's sale. The two retailers use the same checkout service. Each retailer is a **tenant**: it has its own catalog and subscription, but both retailers draw from the same pool of 100 database connections.

The chain submits one price change per request. Its **quota** limits how much work it can submit in a month. This import uses only 2.5% of that allowance. Its **rate limit** lets it submit 100 updates per second. It's sending 80.

Neither limit tells us **how many updates are still running**.

Each update holds one database connection until it finishes. To estimate how many connections the import needs, multiply the number of updates arriving each second by the time each one takes. Suppose writes slow down from 50 milliseconds to one second, while price lookups across all stores still need 30 connections on average.

| Time per write | Connections needed to keep up with the import | Total demand |
|---|---|---|
| 50 milliseconds | 80 writes/s x 0.05 s = 4 | 4 + 30 = 34 |
| 1 second | 80 writes/s x 1 s = 80 | 80 + 30 = 110 |

The pool has 100 connections, not 110. Requests start lining up. Looking up the price of milk might still take a few milliseconds once the register gets a connection. The cashier is waiting for a turn.

This is the **noisy neighbor problem**. One tenant consumes resources another tenant needs, even though its request rate hasn't changed. The stores and numbers in this example are illustrative.

## Which work should wait?

Tomorrow's prices can arrive a few minutes later. The customer at the register is standing there now. Which of these fixes lets the import absorb the delay?

| Possible fix | What it buys us | What it costs or misses |
|---|---|---|
| Expand the connection pool | More writes can run if the database has spare capacity. | If the database is already saturated, more concurrent queries can make it slower. |
| Lower the chain's rate to 20 writes/s | At one second per write, the import needs about 20 connections. | Even on a healthy day, the import now takes about 42 minutes instead of 10. |
| Put imports in a queue | A brief burst can wait for workers to catch up. | Workers can still take every connection. If arrivals outpace completions, the queue grows. |
| Cap each tenant's simultaneous writes | A slow import occupies a bounded share of the pool. | Several tenants running imports together can still fill the pool. |
| Reserve connections for checkout | Imports can't take the last connection set aside for a cashier. | Reserved connections can sit idle when stores are closed. |

I'd **reserve connections for checkout and cap the number each importer can hold at once**. Suppose we reserve 40 connections for lookups and let imports share the other 60. To leave room for three busy importers, give each tenant a concurrency limit of 20 across all its import jobs.

On a healthy day, the chain needs only four connections on average, so it can keep sending 80 updates per second. When writes take a second, its 20 connections can finish about 20 updates per second. Demand still calls for 110 connections, but **only 50 are in use**: 20 for the import and 30 for lookups.

That leaves 50 connections idle while the import waits. That's the cost of a fixed cap. In a real deployment, size the checkout reserve from peak demand and the latency target, not the average of 30.

### Where do the other 60 updates go?

Once all 20 connections are busy, 80 updates arrive each second and only 20 finish. A queue with room for 120 waiting updates buys about **two seconds**. If the slowdown lasts longer, the service has to ask the importer to slow down.

Give each store a bounded queue. When it fills, finish the jobs already accepted but reject new submissions from that store before charging its monthly quota. The importer can pause and resume from the last accepted update. Other stores can keep submitting work.

## What happens in production when requests back up?

The first warning can be a rise in time spent waiting for a connection while the request rate looks normal. Then callers start timing out. If they retry while the original queries are still running, the service gets more work at the moment it can handle the least.

Two production systems show when it makes sense to reserve capacity and when it's better to share it.

### Stripe reserves capacity for critical requests

Stripe [describes reserving part of its capacity](https://stripe.com/blog/rate-limiters) so that listing past charges doesn't crowd out creating a charge. That's the same choice we made for price lookups.

Stripe also tells clients which behavior to change. Its [API documentation](https://docs.stripe.com/rate-limits) describes a `Stripe-Rate-Limited-Reason` header on rate-limited `429` responses. For `endpoint-rate`, space requests farther apart. For `endpoint-concurrency`, reduce the number running at once.

### Amazon SQS lets a busy tenant use spare capacity

[SQS fair queues](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-fair-queues.html) track which tenants have messages in progress. When one tenant occupies a disproportionate share, SQS prioritizes messages from quieter tenants. If nobody else is waiting, consumers can keep taking the busy tenant's messages. There's no fixed per-tenant consumption rate.

**How quickly can you give borrowed capacity back?** A scheduler can choose a different tenant for the next free worker. It can't instantly reclaim a connection from a query already running. That's why I'd rotate among stores waiting to import prices but keep checkout capacity separate.

## Where quotas, rate limits and concurrency limits belong

If the connection cap protects checkout, why keep the other limits? A cap on active writes doesn't stop a store from submitting 50,000 requests at once or spending its entire monthly allowance. Follow one price change through the service:

| Where | Decision | What counts |
|---|---|---|
| API gateway | Can the store send another request now? | **Rate limit:** requests and their estimated cost per second |
| Job store | Can we accept another price change this month? | **Quota:** units spent on accepted jobs |
| Worker | Can the update use a connection now? | **Concurrency limit:** connections currently in use |

### At the gateway, count attempts

The chain runs two import clients. Each sends 40 requests per second, below its individual limit of 50. Together they send 80, below the store's sustained limit of 100 writes per second. Starting a third client shouldn't buy the chain another 100 writes per second.

Derive the tenant and client IDs from the authenticated caller. Several stores can share an IP address, and one chain can use many addresses. Check the client, write endpoint and tenant together so a request rejected at one level doesn't spend the other levels' allowances.

The tenant also has a budget of 500 **work units** per second across the API. A metadata lookup costs one unit, a database read two, a price update five and a search across many partitions 20. The import uses 80 x 5 = 400 units per second. That leaves 100 units per second for other calls from the same store.

Those weights are estimates. Compare them with CPU time, connection hold time and downstream calls. As Google's SRE book explains in [Handling Overload](https://sre.google/sre-book/handling-overload/), the cost of serving the same request can change. The slow writes at checkout are one example.

### At the job store, count accepted work once

The monthly quota in this example is 10 million units, resetting at midnight UTC on the first day of each month. The 50,000 price changes cost 250,000 units, or 2.5% of that allowance. A store can afford the whole import and still need to spread it out.

Suppose the service accepts an update, but the response never reaches the importer. The importer retries. That's **two requests, one price change**. Both attempts pass through the rate limiter. Only the first accepted job should cost five units of monthly quota.

Use a unique `(tenant_id, operation_id)` in the durable job store. For a new ID, check queue space and quota, deduct five units and insert the job in one serializable transaction. If another request wins the race, roll back and read its job. Return that job for a matching payload; reject reuse of the ID for a different price change.

Keep the record through the client's retry window, even across a month boundary. The worker can also crash after applying the price but before recording completion, so the destination must handle a repeated write safely.

### At the worker, count connections in use

When an import connection becomes free, rotate among tenants with queued work and fewer than 20 active writes. Enforce that ceiling across **all** workers sharing the pool. If ten workers each enforce their own limit of 20, one store could still occupy every import connection.

For jobs of similar size, giving each tenant a turn works well. For mixed sizes, **deficit round robin** gives each active queue credits per turn, subtracts the cost of dispatched jobs and carries the balance forward. A 20-unit job at the front of a queue earning five units per turn can run on the fourth turn.

Release a connection only when the database operation finishes or cancellation takes effect. A caller timing out doesn't mean the query stopped.

## What the importer should do when it can't proceed

The importer needs to know whether to wait, reduce parallelism or change the request. Returning the same "try again" message for every failure can turn a slowdown into a wave of retries.

| What happened | API response | Client action |
|---|---|---|
| The store is sending updates too quickly. | [429 Too Many Requests](https://www.rfc-editor.org/rfc/rfc6585.html#section-4) with the limiting scope and a retry delay | Pace new submissions. |
| The store's queue is full. | `429` with a queue-specific reason | Reduce parallel submissions until workers catch up. |
| The store used its monthly allowance. | Quota exhaustion and the reset time | Wait for the reset or request more quota. |
| The service is overloaded across tenants. | [503 Service Unavailable](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/503) | Back off. Raising the store's quota won't help. |
| The response was lost. | No confirmed outcome | Retry with the same operation ID. |

Round a positive [Retry-After](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Retry-After) delay up to whole seconds. The importer should wait at least that long, add a small random delay so clients don't all retry together, and stop at its deadline. The delay is an estimate, not a reservation.

### What if the limiter itself fails?

A cached policy tells a gateway how much a tenant is allowed to spend. It doesn't tell the gateway how much is left.

If the policy service is down, keep using the last valid version until its cache deadline. Reject malformed updates. If no valid policy remains, return `503`. If the balance store is down, pause new imports and exports with `503` rather than guessing how much capacity remains.

For critical price lookups, I'd allow a small emergency budget while keeping the connection cap in place. If the fleet can spare 100 reads per second across ten gateways, allocate 10 to each, not 100 to each. Starting another gateway must not increase that budget.

## What changes when the same store uses two regions?

With one region, all gateways can send a tenant's rate checks to one server that owns its counters. That keeps the accounting straightforward. As traffic grows, a busy tenant can overload that server, and distant gateways pay for a network round trip on every request.

To decide locally, each region needs a share of the budget. Suppose the store can spend 500 units per second and save up to 1,000 units for a burst. Copying both limits into both regions would double the allowance. Splitting them avoids that problem but creates another.

| Allocation | Refill per second | Maximum saved for a burst |
|---|---|---|
| Region A | 300 units | 600 units |
| Region B | 200 units | 400 units |
| Total | 500 units | 1,000 units |

Send the same 80 updates per second to region A after the database recovers. Assume the other limits have room. The import spends 400 units per second, but A replenishes only 300. Starting with 600 saved units, A runs out in **six seconds**. Now the store gets throttled at 80% of its global rate while B sits idle.

For predictable traffic, a fixed split may be worth the occasional unused capacity. For shifting traffic, a coordinator can **lease** each region a share of the rate for a limited time, as in the [Doorman design](https://github.com/youtube/doorman/blob/master/doc/design.md). At renewal, it can shift more of the allowance toward A.

That moves coordination off the path of each request. For example, 20,000 active tenant-region leases renewed every five seconds average 4,000 renewals per second, even if regional gateways make a million decisions per second. Stagger renewals to spread out that load.

Renewal changes how quickly a region earns credit. It must not grant a fresh burst. Stop the previous owner from spending a share before transferring it, or wait for the lease to expire with a margin for clock skew. A disconnected region must stop spending when its lease expires. Cap saved credit at the new maximum when a share shrinks, and start new allocations empty unless you can safely transfer unused credit.

Monthly quota works differently. If a region reserves 50 of the last 500 units, only 450 remain available elsewhere. An expired lease doesn't prove those 50 went unused. Reconcile durable usage before returning any balance, or keep one authoritative job store.

## How to tell whether checkout is protected

Replay the supermarket's import alongside a steady stream of price lookups from the corner shop. Slow writes from 50 milliseconds to one second. Watch the **other store's** connection wait and 99th-percentile lookup latency, not the fleet's average request rate.

In the model, the import should occupy at most 20 connections and fill its queue in about two seconds once those connections are busy. Compare checkout latency with the baseline and the service's target. If lookups still slow down despite free connections, check for contention inside the database, such as locks or CPU saturation. Reserving connections can't fix either.

Before enforcing new rates, run the proposed policy against a separate set of counters. Deduct each simulated request's cost so the simulation captures bursts, but don't reject real requests or spend real quota. Record the policy version, limiting scope, queue age, active connections, quota usage, limiter latency and errors. Aggregate metrics by tier, operation and region; use sampled traces for individual tenants.

Warn affected clients and roll out to a small group of whole tenants across all gateways. Pause if checkout misses its latency target. Keep the previous policy ready for rollback and preserve balances when switching versions.

I'd start with one rate-limit owner per tenant, a durable quota record and a cap at the pool. Add regional leases only when the cost of reaching that owner warrants it. The test that matters is whether the cashier can ring up the milk while the supermarket's sale prices are still loading.

## Appendix: implementing the rate check

### Choose what "100 writes per second" means

| Algorithm | When to use it | Tradeoff |
|---|---|---|
| Fixed window | Count requests in aligned intervals. | 100 writes just before a boundary and 100 just after can all pass. |
| Sliding-window log | Enforce a strict limit in any rolling second. | Store a timestamp per accepted write in the window. |
| Sliding-window counter | Estimate the rolling count using the current window and a fraction of the previous one. | Two counters save space but can overcount or undercount clustered traffic. |
| Token bucket | Allow short bursts after idle periods. | The sustained rate is bounded, not the count in every rolling second. |
| Leaky bucket queue | Release work at a controlled pace. | Requests wait, and the queue needs a size limit. |

The importer benefits from a **token bucket** because it may reconnect with a short backlog. Each write spends one token from the write bucket. Refill it when a request arrives, up to its capacity, instead of running a timer for every tenant.

```text
available = min(capacity, balance + elapsed_seconds * refill_rate)
admit if available >= cost
on admission: balance = available - cost
```

In [Tinkerbox's Python token bucket](https://github.com/pKalaga/tinkerbox/tree/main/snippets/systems/token-bucket-rate-limiter), set `capacity=200` and `refill_rate=100`. Spend 200 tokens and advance the test clock by 0.25 seconds. `available_tokens` should read 25. The bucket allows the burst; the queue and connection pool still decide how much work can wait or run.

### Distinguish an empty bucket from a job that can never fit

Suppose an export costs 100 units per 10,000 records, rounded up, with a separate limit of 10 export starts per second. In the single-region design, a 100,000-record export costs 1,000 units. An empty tenant bucket refilling at 500 units per second needs two seconds:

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

One extra record raises the cost to 1,100 units. Waiting won't help because the bucket holds only 1,000. Validate the size up front and ask the caller to split the job. The regional split introduces the same problem for the original export: neither 600 nor 400 is enough. Split the work or transfer enough of the existing burst budget to one owner.

### Check all three buckets before spending any tokens

Two gateways can both read the last token and accept a request. Making each bucket's check and debit atomic fixes that race but leaves another problem: a gateway could debit the tenant, discover an empty client bucket and reject the write. One client's rejected traffic would consume another client's allowance.

For the example policy `standard-write-v3`, pass these three keys to Redis in order, with a triple of arguments per key:

| Redis key | Refill per second, capacity, cost per write |
|---|---|
| `rate:{tenant-123}:all` | `500 1000 5` |
| `rate:{tenant-123}:writes` | `100 200 1` |
| `rate:{tenant-123}:client-a` | `50 100 1` |

The shared `{tenant-123}` hash tag puts the keys in one Redis Cluster slot. A [Redis Lua script](https://redis.io/docs/latest/develop/programmability/eval-intro/) checks every balance before writing any of them. Keep a deployment-wide guard, such as 100,000 requests per minute, separate so all tenants don't have to share one slot.

The result is `[allowed, waitMs]`. With fresh keys the first write returns `[1, 0]` and leaves 995, 199 and 99 tokens. If the tenant has credit but both child buckets are empty, the write bucket needs 10 ms and the client bucket needs 20 ms. They refill in parallel, so the script returns `[0, 20]` without debiting anything. That delay rounds up to one second in `Retry-After`.

This Redis 7+ example assumes a fixed policy, distinct keys and validated positive integer inputs with cost no greater than capacity. It uses the [server clock](https://redis.io/docs/latest/commands/time/) and stores thousandths of a token so frequent requests don't lose fractional credit.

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

The script keeps the stored timestamp from moving backward and lets a key expire only after enough idle time to refill an empty bucket. A shorter lifetime, a forward clock jump or eviction could give the tenant a fresh burst too soon. [Redis Cluster replicates asynchronously](https://redis.io/docs/latest/operate/oss_and_stack/reference/cluster-spec/#write-safety), so failover can also lose an acknowledged debit. That's why the durable job store, not Redis, records monthly usage.
