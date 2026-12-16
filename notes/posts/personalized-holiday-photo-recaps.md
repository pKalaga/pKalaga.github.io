# How Photo Platforms Generate Personalized Holiday Recaps for a Billion Users

Pre-rendering a 30-second 1080p holiday video for 1 billion eligible users burns roughly **5.00 million vCPU-hours** and **18 petabytes** of transient storage before holiday eve—even though most recipients never open the card and roughly 94% never export a video. Consumer photo platforms such as Google Photos and Apple Photos avoid that compute cliff by splitting year-round metadata indexing from pre-holiday curation, shipping a **2–4 KB declarative JSON recipe** rendered on the client GPU, and encoding MP4 pixels lazily only when someone taps **Save** or **Share**.

This deep dive walks through that four-plane architecture for platform and distributed-systems engineers building personalized media pipelines. All capacity comparisons below use a transparent parametric back-of-the-envelope model rather than proprietary vendor telemetry, backed by a zero-dependency [Python and Go reference engine](https://github.com/pKalaga/tinkerbox/tree/main/snippets/architecture/holiday-memory-engine) and an [interactive browser lab](https://pkalaga.github.io/tinkerbox/snippets/architecture/holiday-memory-engine/demo.html).

## Architecture: Four Decoupled Planes

Instead of running computer vision and video encoding during holiday week, photo platforms move each stage onto the plane that matches its latency and cost profile. Pixels are analyzed once at upload, seasonal batch jobs touch only compact metadata, and rendering waits until a user opens the card.

```text
[Plane 1: Continuous Ingestion (Year-Round, Async on Upload)]
  Raw Photo -> EXIF Fix + Face Boxes + NIMA Quality + pHash + Class
            -> Compact Metadata Store (~500 B / asset)

[Plane 2: Pre-Holiday Batch Curation (Days T-7..T-2, Metadata Only)]
  Metadata Store -> Hard Safety Gate -> Burst Dedup -> MMR Ranking
                 -> Cold-Start Eligibility Floor (>= 4 assets)

[Plane 3: Declarative Recipe Store (~2.4 KB JSON / User)]
  Asset Manifest (ID + ETag) + Collage Grid + Face-Safe Crops
  + Ken Burns Keyframes + Shared CDN Theme/Audio Reference

[Plane 4: Client Playback + Lazy MP4 Export (Staggered Waves)]
  App Open -> Live ETag & Policy Check -> Local GPU Compositor
  Save/Share (~6%) -> On-Device Encoder / Quota-Bounded Worker Pool
```

This four-plane split reconciles three competing constraints at once. Product teams get personalized recaps ready on holiday morning, users get immediate protection against deleted or newly hidden photos leaking into cards, and infrastructure teams avoid provisioning 50,000+ video-transcoding cores that sit idle 51 weeks a year.

## Tradeoffs: Eager MP4s, Pure On-Device, and Declarative Recipes

Three candidate architectures span the design space, each trading server cost against client complexity and cross-device reach:

| Approach | Server Compute & Storage | Freshness After Deletions | Cross-Device & Theme Agility |
|---|---|---|---|
| **Eager server MP4** | Very high; transcodes and stores unopened clips | Poor; deleted photos stay baked into rendered bytes | High; plays as plain video on any client |
| **Pure on-device ML** | Near zero; runs on user handset | High; queries local library state | Limited on web, low-RAM phones, and cloud-only originals; theme updates often require app releases |
| **Cloud metadata + declarative recipe (chosen)** | Low; batch reads metadata and encodes MP4s only on export | High; validates ETags and safety rules at open time | High; one manifest drives mobile GPU, web canvas, and CDN-hosted seasonal themes |

To quantify the resource gap between eager server MP4 pre-rendering and declarative recipes, consider a capacity model for **1.00 billion eligible users** over a **96-hour (4-day)** rollout window. The model assumes a 35% card open rate (350M opens), a 6% Save/Share MP4 export rate (60M exports), 18 vCPU-seconds per 30-second 1080p MP4 transcode, 12 ms of metadata curation CPU per user, an 18 MB MP4, a 3 KB recipe JSON, and 640 KB of screen-sized thumbnails fetched on open (with shared holiday audio cached globally at CDN edge).

| Resource Metric | Eager Server MP4 | Declarative Recipe + Lazy Export | Savings |
|---|---|---|---|
| Compute (vCPU-hours) | 5.00M h (52.1K avg cores) | 303.3K h (3.2K avg cores) | **16.5× less** |
| Storage footprint (TB) | 18,000 TB (18.0 PB) | 1,083 TB (1.1 PB) | **16.6× less** |
| CDN egress (TB) | 6,300 TB (6.3 PB) | 1,305 TB (1.3 PB) | **4.8× less** |

Because 94% of eligible users never export a video, deferring MP4 encoding eliminates almost all transcoding load and turns an 18.0 PB pre-holiday storage spike into ~3 TB of recipe JSON plus short-lived exported clips. You can vary every assumption live in the [Billion-User Cost & Rollout Simulator](https://pkalaga.github.io/tinkerbox/snippets/architecture/holiday-memory-engine/demo.html#tab=scale).

## Indexing Year-Round and Curating Without Pixels

If 1 billion accounts average 1,000 photos per year, scanning raw JPEGs or HEICs in December requires decoding a trillion images under a fixed holiday deadline. Photo platforms eliminate that bottleneck by running vision models asynchronously once per upload and writing a ~500 B metadata row per asset:

| Metadata Field | Computed at Upload | Role in Pre-Holiday Curation |
|---|---|---|
| Split quality scores | Separate technical (sharpness, exposure) and aesthetic (framing, lighting) scores, inspired by models such as Google NIMA | Keeps crisp receipt scans from outranking warm family portraits |
| Face clusters & boxes | Stable person cluster IDs plus normalized `[x, y, w, h]` face bounds in `[0, 1]` space | Enables hidden-person suppression and face-safe crops without re-running face detection |
| 64-bit perceptual hash (`pHash`) | Compact 64-bit visual fingerprint | Collapses near-duplicate bursts via bitwise XOR and popcount instead of pixel decoding |
| Utility class & EXIF hygiene | Tags `screenshot`, `receipt`, `document`, `whiteboard`, and `sensitive` assets; flags broken clocks such as `1970-01-01` | Filters non-memories and corrupt imports before ranking runs |

### Hard Emotional Safety Gates Before Ranking

Memory curation has an asymmetric failure cost. Showing a slightly dull sunset carries little penalty, whereas greeting someone on holiday morning with a hidden ex-partner, a hospital stay, or a tax receipt breaks trust permanently. Because a 0.95 aesthetic score could overpower a soft negative weight inside an ML ranker, safety and privacy rules must execute as a **deterministic hard filter before ranking starts**.

In `evaluate_safety_and_quality`, every library passes four non-negotiable invariants in order:

- **Global opt-out short-circuit:** Return `ineligible` immediately when `opt_out_recaps` is enabled, without querying assets or compiling a recipe.
- **Zero-leakage suppression:** Reject deleted photos, timestamps earlier than `min_valid_year` (1995), excluded utility classes, any asset matching `hidden_person_ids`, and any date inside `hidden_date_ranges`.
- **Visual quality floor:** Drop blurry or poorly exposed shots below `min_technical_score` (0.45) or `min_aesthetic_score` (0.40).
- **Cold-start eligibility floor:** Skip card generation when fewer than `min_eligibility_count` (default 4) safe, non-duplicate photos survive; shipping no recap beats shipping an awkward two-photo greeting.

### Burst Deduplication and Diversity Ranking

Even after safety filtering, ranking strictly by visual quality produces weak recaps for two reasons. First, users frequently shoot 5 to 10 frames of the same group pose, so sorting chronologically and collapsing pairs taken within `burst_window_seconds <= 90` whose 64-bit perceptual hashes fall within `hamming_distance_64 <= 8` removes duplicates while keeping the highest-scoring frame regardless of arrival order. Second, pure top-K selection lets one standout vacation—such as a sunny week in Kyoto—take every slot and crowd out winter trips, spring parks, and autumn hikes.

To balance visual quality against breadth across the year, `select_diverse_candidates` runs a Maximal Marginal Relevance (MMR) greedy selector bounded by a hard per-event cap (`max_per_event = 2`):

```text
score(asset) = (1 - w_div) * quality(asset) + w_div * novelty(asset)

novelty(asset) = 0.45 / (1 + count(event_id))
               + 0.35 / (1 + count(year_month))
               + 0.20 * avg(1 / (1 + count(person_id)))
```

Scenic photos with no detected faces receive neutral person novelty (0.50) so landscapes neither dominate nor disappear. After selection, the engine sorts the slideshow chronologically to preserve narrative arc across the year, while placing the single highest-scoring photo in the hero collage tile.

## Declarative Recipes, Face-Safe Crops, and Live Validation

Rather than encoding video frames during batch curation, `compile_recipe` serializes a deterministic 2,418-byte (~2.4 KB) JSON manifest—**7,806× smaller** than an 18 MB MP4. Because the manifest carries only asset IDs, version ETags, collage grid coordinates, crop keyframes, and shared CDN audio references, any client GPU can composite the slideshow live at 60 fps:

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
        "end":   { "x": 0.0414, "y": 0.0, "w": 0.8772, "h": 0.6579 }
      }
    }]
  }
}
```

### Keeping Faces Intact Across Aspect Ratios

Naive center crops break as soon as a 3:4 portrait lands inside a 2:1 collage banner or 16:9 slideshow frame, slicing off foreheads and eyes. To prevent that, `compute_face_safe_crop` computes the largest normalized window `(base_w, base_h)` matching the target aspect ratio and scales it inward by `zoom_factor` (1.0 to 1.14 for subtle Ken Burns motion). It then centers that window on the union of detected `face_boxes`—falling back to the largest primary face when a wide group cannot fit inside the zoomed box—and clamps the result inside `[0, 1]`.

### Validating Cached Recipes Against Live Mutations

Pre-holiday recipes are compiled 2 to 7 days before delivery, leaving a window in which users delete photos, rotate or crop an image (mutating its `version_etag`), or hide a person. Pre-rendered MP4s lock stale or deleted photos into immutable video bytes; declarative recipes re-verify every asset in `validate_recipe_against_live_library` when the user taps the card:

| Live State at Card Open | Validator Action | User Experience |
|---|---|---|
| All asset ETags and safety policies match | Render cached recipe immediately | Zero extra latency |
| Photo edited (`version_etag` changed) | Refresh crop metadata for that asset | Updated edit appears on open |
| 1–2 photos deleted or person hidden (at least 4 left) | Prune removed IDs and recompile layout locally | Deleted or hidden photo never flashes on screen |
| Survivors drop below floor (fewer than 4 left) or user opted out | Invalidate card and suppress display | No broken or policy-violating card |

## Surviving Holiday Eve: Staggered Waves and Lazy Export

Even with ~2.4 KB JSON payloads, sending push notifications to a billion accounts at 00:00 UTC creates a global thundering herd across push gateways, metadata APIs, and thumbnail CDNs. To flatten that cliff, `assign_rollout_slot` hashes `user_id` into a deterministic cohort day (`sha256(user_id) mod rollout_days`) and schedules delivery at 08:00 local time across UTC-12 through UTC+14. Across a 4-day rollout, peak hourly traffic drops from 100% in 1 hour to roughly 5.5% per hour, while deterministic bucketing guarantees retries never double-notify a user.

Lazy export protects the write-heavy video path the same way. When the ~6% of users who want a portable clip tap **Save** or **Share**, mobile apps run local hardware encoders (`MediaCodec` on Android, `AVFoundation` on iOS) against the same declarative recipe. Server transcoding workers serve only web clients or unsupported devices behind per-tenant quotas and backpressure queues, isolating heavy FFmpeg jobs from feed reads. On constrained GPUs or when `prefers-reduced-motion` is enabled, clients honor `fallbackMode: "static_collage"` so every user sees a clean collage rather than stuttering video.

## Limits, Unverified Boundaries, and When Server Rendering Wins

Declarative recipes and client compositors are not universally superior. Eager or hybrid server-side pre-rendering still wins under three concrete conditions:

- **Heavy neural or 3D video synthesis:** Effects such as depth-mesh parallax, generative relighting, or diffusion motion exceed low-end mobile GPU budgets and cannot hold 30 fps reliably inside a client compositor.
- **Static external preview surfaces:** Email digests, MMS shares, and rich push attachments cannot execute a custom client renderer and require pre-encoded image or video bytes before delivery.
- **Small user fleets:** At 50,000 users, maintaining cross-platform iOS, Android, and Web compositors with identical typography, easing curves, and audio sync costs more engineering time than batch-rendering MP4s on spot compute.

**Verification boundary of the companion reference engine:** The code below runs in-process on pre-indexed metadata structs so every safety, dedup, crop, invalidation, and cost invariant stays deterministic and inspectable. It does not exercise live CNN inference, distributed object storage, CDN cache hit ratios, or multi-million-QPS production load tests.

## Run the Reference Engine and Interactive Lab

The companion [Holiday Memory Engine in `tinkerbox`](https://github.com/pKalaga/tinkerbox/tree/main/snippets/architecture/holiday-memory-engine) implements every stage above in zero-dependency **Python 3.12** (9 deterministic unit tests) and **Go 1.24** (7 `-race` tests) with matching contracts. To experiment visually without cloning the repo, open the [interactive HTML5 Canvas lab](https://pkalaga.github.io/tinkerbox/snippets/architecture/holiday-memory-engine/demo.html) to toggle hidden people, date windows, burst dedup, diversity weights, face-safe vs. center crops, live playback deletions, and billion-user capacity sliders.

Run the Python smoke test locally:

```bash
cd snippets/architecture/holiday-memory-engine
python3 memory_engine.py
```

Verified output on the 12-asset sample library:

```text
Eligible: True | Selected: ['p01', 'p04', 'p06', 'p07', 'p10', 'p11']
Recipe ID: rcp_26c9c26c2f38 | Payload: 2418 bytes
1B-user comparison -> Compute: 16.5x less | Storage: 16.6x less | Egress: 4.8x less
```

> Takeaway: Billion-user holiday recaps are a metadata-indexing, safety-filtering, and late-binding systems problem first—and a video-encoding problem last. Keep the pre-holiday output as a 2–4 KB declarative recipe, validate live safety rules on open, and encode MP4 pixels only when a person asks to keep or share them.
