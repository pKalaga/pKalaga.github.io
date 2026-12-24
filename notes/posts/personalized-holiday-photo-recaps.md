# How Photo Platforms Generate Personalized Holiday Recaps for a Billion Users

## The holiday recap is a scheduling problem before it is a video problem

Imagine producing a personalized 30-second, 1080p video for every eligible photo-library user. At one billion users, eager rendering consumes about **5.00 million vCPU-hours** and creates **18 petabytes** of transient storage before the holiday begins. The expensive work also has low expected value: in the model used here, 65% of recipients never open the recap and 94% never export an MP4.

A more efficient design separates work by how often it is useful:

- Analyze each photo once, when it enters the library.
- Curate a recap from compact metadata before the holiday.
- Store the result as a **2-4 KB declarative JSON recipe**.
- Render the experience in the client when a user opens it.
- Encode MP4 bytes only when a user asks to save or share a video.

This is a reference architecture, not a claim about the proprietary implementation used by any particular photo provider. The capacity figures come from a transparent parametric model. The companion [Python and Go reference engine](https://github.com/pKalaga/tinkerbox/tree/main/snippets/architecture/holiday-memory-engine) and [interactive browser lab](https://pkalaga.github.io/tinkerbox/snippets/architecture/holiday-memory-engine/demo.html) make the assumptions inspectable.

## Audience and scope

This deep dive is for engineers designing large-scale media pipelines, personalized experiences, or distributed batch systems. It covers indexing, curation, recipe compilation, live policy validation, rollout, and lazy export.

It does not model computer-vision inference at production scale, distributed object storage, CDN cache hit ratios, or a multi-million-QPS load test.

## The system model: four decoupled planes

The architecture avoids one large holiday-time pipeline. It assigns work to four planes with different latency, cost, and failure characteristics.

```text
[1. Continuous ingestion: year-round, asynchronous]
Photo -> EXIF cleanup -> face boxes -> quality scores -> pHash -> utility class
      -> compact metadata record (~500 B / asset)

[2. Pre-holiday curation: metadata only]
Metadata store -> safety gates -> burst deduplication -> diversity ranking
               -> eligibility check (at least 4 assets)

[3. Recipe store: ~2.4 KB / user]
Asset IDs + version ETags + collage layout + crops
+ Ken Burns keyframes + shared theme and audio references

[4. Client playback and lazy export: on demand]
Open -> live ETag and policy check -> GPU compositor
Save/Share -> on-device encoder or quota-bounded server worker
```

This boundary matters because the first three planes handle small records, while only the fourth produces pixels. A deleted photo can therefore invalidate a recipe before playback without requiring a pre-rendered MP4 to be regenerated.

The design also aligns three product constraints:

- **Availability:** Recaps are ready when the holiday campaign opens.
- **Safety:** Live policy checks prevent deleted or hidden content from flashing on screen.
- **Cost control:** Infrastructure does not reserve tens of thousands of idle video-encoding cores for a short event.

## Compare the three viable architectures

Three options cover the practical design space. Each moves complexity to a different part of the system.

| Approach | Server compute and storage | Freshness after deletion | Cross-device reach | Main tradeoff |
|---|---|---|---|---|
| **Eager server MP4** | Very high | Poor: deleted assets remain in rendered bytes | High | Creates pixels for users who may never open the recap |
| **Pure on-device ML** | Near zero | High for local library state | Limited on web, low-memory devices, and cloud-only libraries | Depends on local assets, models, and client release cadence |
| **Cloud metadata + declarative recipe** | Low | High: checks ETags and policy at open time | High | Requires coordinated iOS, Android, and web renderers |

The chosen model is not universally superior. It works well when the system has a large user base, recurring metadata indexing, and mostly standard visual effects. A small fleet or a workflow that requires server-generated previews may justify eager rendering.

## Quantify the cost boundary

The reference model evaluates a rollout for **1.00 billion eligible users** over **96 hours**. It assumes:

- 350 million opens, or 35%.
- 60 million exports, or 6%.
- 18 vCPU-seconds per 30-second, 1080p MP4 transcode.
- 12 ms of metadata curation CPU per user.
- 18 MB per exported MP4.
- 3 KB per recipe.
- 640 KB of screen-sized thumbnails per open.
- Shared holiday audio served from CDN edge cache.

| Resource metric | Eager server MP4 | Declarative recipe + lazy export | Difference |
|---|---:|---:|---:|
| Compute | 5.00M vCPU-hours | 303.3K vCPU-hours | **16.5x less** |
| Storage | 18,000 TB (18.0 PB) | 1,083 TB (1.1 PB) | **16.6x less** |
| CDN egress | 6,300 TB (6.3 PB) | 1,305 TB (1.3 PB) | **4.8x less** |

These numbers explain the architecture's economic value. A pre-holiday job writes recipes for every eligible user, but the expensive encoding path runs only after a user chooses to export. The system reduces a large pre-holiday video footprint to roughly 3 TB of recipe JSON plus short-lived exported clips.

Every assumption can be changed in the [Billion-User Cost & Rollout Simulator](https://pkalaga.github.io/tinkerbox/snippets/architecture/holiday-memory-engine/demo.html#tab=scale). Treat the ratios as consequences of the stated model, not production benchmarks from a named provider.

## Index photos continuously; curate compact metadata

Decoding a trillion photos during holiday week is not practical. If one billion accounts average 1,000 photos per year, the December pipeline must stay away from raw JPEG and HEIC data.

The ingestion plane computes a roughly 500-byte metadata record for each asset:

| Metadata field | Computation at upload | Use during curation |
|---|---|---|
| **Split quality scores** | Separate technical quality from aesthetic quality | Prevents a crisp receipt or screenshot from outranking a warm but less technically perfect portrait |
| **Face clusters and boxes** | Store stable person-cluster IDs and normalized `[x, y, w, h]` bounds in `[0, 1]` space | Supports hidden-person suppression and face-safe crops without another face-detection pass |
| **64-bit perceptual hash** | Compute a compact visual fingerprint | Detects near-duplicate burst frames with bitwise XOR and popcount |
| **Utility class and EXIF cleanup** | Classify screenshots, receipts, documents, whiteboards, and sensitive assets; flag invalid clocks such as `1970-01-01` | Removes non-memories and corrupt imports before ranking |

The curation job can then operate on records that are small enough to scan, sort, and retry independently of the media blobs.

## Safety is a hard precondition, not a ranking feature

Memory curation has an asymmetric error cost. A dull sunset is harmless; showing a hidden person, hospital visit, or sensitive document can damage trust.

For that reason, safety must run as a deterministic filter before ranking. A 0.95 aesthetic score must not overwhelm a hidden-person policy through a soft score penalty.

The reference engine's `evaluate_safety_and_quality` function applies four invariants in order:

1. **Short-circuit an opt-out.** Return `ineligible` immediately when `opt_out_recaps` is enabled.
2. **Suppress ineligible assets.** Reject deleted photos, timestamps earlier than `min_valid_year` (`1995` by default), excluded utility classes, hidden people, and hidden date ranges.
3. **Enforce a quality floor.** Remove assets below `min_technical_score` (`0.45` by default) or `min_aesthetic_score` (`0.40` by default).
4. **Require enough content.** Do not generate a recap unless at least `min_eligibility_count` assets survive. The default is four.

The last rule is a product safeguard as well as a technical one. A two-photo card can feel awkward; no recap is preferable to a low-confidence recap that does not meet the campaign's quality contract.

## Deduplicate bursts, then optimize for diversity

Sorting only by aesthetic quality produces two common failure modes.

First, a group pose often contains five to ten nearly identical frames. The engine compares frames within `burst_window_seconds <= 90` and removes near-duplicates whose 64-bit perceptual hashes differ by `hamming_distance_64 <= 8`. It keeps the highest-scoring frame regardless of arrival order.

Second, one visually strong vacation can dominate the entire selection. A Maximal Marginal Relevance (MMR) selector balances quality with novelty and enforces `max_per_event = 2`:

```text
score(asset) = (1 - w_div) * quality(asset) + w_div * novelty(asset)

novelty(asset) = 0.45 / (1 + count(event_id))
               + 0.35 / (1 + count(year_month))
               + 0.20 * avg(1 / (1 + count(person_id)))
```

Scenic images without detected faces receive neutral person novelty (`0.50`), so landscapes neither dominate nor disappear because of missing people. After selection, the engine restores chronological order for narrative flow and places the highest-scoring image in the hero collage slot.

## Store a recipe, not an encoded video

`compile_recipe` produces a deterministic 2,418-byte JSON manifest. It is **7,806 times smaller** than an 18 MB MP4 in this model.

The recipe carries asset identifiers, version ETags, layout, crop keyframes, and shared CDN references. It does not contain video pixels.

```json
{
  "schemaVersion": "1.0",
  "recipeId": "rcp_26c9c26c2f38",
  "campaignId": "holiday-recap-2026",
  "themeId": "warm-winter-2026",
  "audioTrackId": "cdn://themes/holiday-acoustic-v2.aac",
  "fallbackMode": "static_collage",
  "assetManifest": {
    "p01": "v1", "p04": "v1", "p06": "v1",
    "p07": "v1", "p10": "v1", "p11": "v1"
  },
  "collage": [{
    "slot": 0, "assetId": "p01", "aspectRatio": 1.0,
    "grid": { "col": 0, "row": 0, "colSpan": 2, "rowSpan": 2 },
    "crop": { "x": 0.105, "y": 0.0, "w": 0.75, "h": 1.0 }
  }],
  "slideshow": {
    "totalDurationMs": 19200,
    "scenes": [{
      "index": 0, "assetId": "p01", "startMs": 0, "durationMs": 3200,
      "transition": "fade_in",
      "kenBurns": {
        "start": { "x": 0.0, "y": 0.0, "w": 1.0, "h": 0.75 },
        "end": { "x": 0.0414, "y": 0.0, "w": 0.8772, "h": 0.6579 }
      }
    }]
  }
}
```

This format lets a client GPU composite the same experience at 60 fps while the campaign team updates themes and audio references independently.

### Preserve faces across aspect-ratio changes

A center crop fails when a 3:4 portrait enters a 2:1 collage banner or a 16:9 slideshow frame. It can cut off foreheads, eyes, or people at the edge of a group.

`compute_face_safe_crop` handles that mismatch in four steps:

1. Compute the largest normalized window that matches the target aspect ratio.
2. Scale it inward by `zoom_factor`, from `1.0` to `1.14` for Ken Burns motion.
3. Center the window on the union of detected face boxes.
4. If a wide group cannot fit, fall back to the largest primary face and clamp the result to `[0, 1]`.

This keeps crop policy in shared metadata rather than duplicating face detection in every rendering path.

### Revalidate recipes at playback time

A recipe created two to seven days before delivery can become stale. The user can delete or edit a photo, change a crop, hide a person, or opt out.

When a user opens the card, `validate_recipe_against_live_library` resolves current state before rendering anything:

| Live state at open | Validator behavior | User-visible result |
|---|---|---|
| Asset ETags and policies match | Use the cached recipe | No extra rendering latency |
| Asset ETag changed | Refresh crop metadata for that asset | Updated edit appears |
| One or two assets are removed, but at least four remain | Prune the IDs and recompile the layout | Removed or hidden content never appears |
| Fewer than four assets remain, or the user opted out | Invalidate the card | No broken or policy-violating recap |

The validator is part of the safety boundary. A syntactically valid recipe is not sufficient; the referenced assets must remain eligible at playback time.

## Flatten the holiday thundering herd

Even a 2.4 KB recipe can create a traffic spike when push systems notify one billion accounts at 00:00 UTC. The rollout plane must control demand before the metadata and thumbnail paths receive it.

`assign_rollout_slot` hashes `user_id` into a deterministic day:

```text
sha256(user_id) mod rollout_days
```

Notifications then arrive at 08:00 local time across UTC-12 through UTC+14. Across four rollout days, the model reduces peak hourly traffic from 100% in one hour to about 5.5% per hour. Deterministic cohort assignment also prevents retries from notifying a user twice.

The export path applies the same isolation strategy. For the roughly 6% of users who choose **Save** or **Share**:

- Mobile clients use `MediaCodec` on Android or `AVFoundation` on iOS.
- Web and unsupported clients use a server worker only when required.
- Worker pools enforce per-tenant quotas and backpressure.
- Heavy FFmpeg jobs remain separate from feed-read traffic.
- Clients fall back to a static collage when GPU capacity is limited or `prefers-reduced-motion` is enabled.

This arrangement keeps the uncommon write-heavy path away from the common read path.

## Know when this architecture is the wrong choice

Declarative recipes add client-side complexity. Eager or hybrid server rendering still wins when:

- **Effects exceed client budgets.** Neural relighting, depth-mesh parallax, diffusion motion, or other 3D synthesis cannot reliably sustain 30 fps on low-end devices.
- **A destination cannot run client code.** Email previews, MMS shares, and rich push attachments need pre-encoded bytes.
- **The fleet is small.** For 50,000 users, maintaining equivalent iOS, Android, and web compositors may cost more than batch-rendering MP4s on spot compute.

The architecture's practical boundary is therefore not "client is always cheaper." It is "the system should defer pixel generation until the demand for pixels is known."

## Run the reference engine

The [Holiday Memory Engine](https://github.com/pKalaga/tinkerbox/tree/main/snippets/architecture/holiday-memory-engine) implements the pipeline in zero-dependency **Python 3.12** and **Go 1.24** with matching contracts. The repository includes 9 deterministic Python unit tests and 7 Go `-race` tests.

Run the Python sample:

```bash
cd snippets/architecture/holiday-memory-engine
python3 memory_engine.py
```

The 12-asset sample reports:

```text
Eligible: True | Selected: ['p01', 'p04', 'p06', 'p07', 'p10', 'p11']
Recipe ID: rcp_26c9c26c2f38 | Payload: 2418 bytes
1B-user comparison -> Compute: 16.5x less | Storage: 16.6x less | Egress: 4.8x less
```

At this scale, holiday recaps are primarily a metadata-indexing, policy-enforcement, and late-binding problem. Video encoding remains necessary, but it belongs at the point where a person has demonstrated that a portable video is worth producing.
