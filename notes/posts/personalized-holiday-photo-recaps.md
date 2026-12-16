# How Photo Platforms Generate Personalized Holiday Recaps for a Billion Users

Consumer photo platforms such as Google Photos and Apple Photos deliver personalized holiday slideshows, highlight reels, and collages to hundreds of millions—or billions—of users during peak seasonal windows. If a platform eagerly pre-renders a 30-second 1080p MP4 on servers for 1 billion eligible accounts before holiday eve, the math breaks immediately: roughly **5.00 million vCPU-hours** and **18 petabytes** of transient storage burned on videos that most users never open and even fewer export.

This note breaks down the four-plane systems architecture that makes fleet-scale holiday recaps tractable—written for platform and distributed-systems engineers designing personalized media pipelines. All capacity comparisons below come from a transparent parametric back-of-the-envelope model (not proprietary vendor telemetry), implemented and tested in a zero-dependency [Python and Go reference engine](https://github.com/pKalaga/tinkerbox/tree/main/snippets/architecture/holiday-memory-engine) and an [interactive browser lab](https://pkalaga.github.io/tinkerbox/snippets/architecture/holiday-memory-engine/demo.html).

## The Core Architectural Bet: Decouple Indexing, Curation, and Rendering

Large photo platforms avoid holiday-week compute cliffs by splitting work across four independent planes. Heavy computer vision runs once per upload year-round, pre-holiday batch jobs touch only compact metadata, users receive a **2–4 KB declarative JSON recipe** instead of a video file, and MP4 encoding happens lazily only when someone taps **Save** or **Share**.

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

This separation resolves three conflicting stakeholder goals at once: product teams want rich seasonal recaps ready the morning a holiday begins, users expect zero private or painful photo leaks even after last-minute deletions, and infrastructure teams cannot provision 50,000+ idle video-transcoding cores for one week a year.

## Options Considered: Eager Server MP4 vs. Declarative Recipes

Three designs cover the solution space:

- **Eager server MP4 pre-rendering:** Transcode one personalized video per eligible user during the week before the holiday and serve it from object storage and CDN. Simple clients, massive wasted compute and storage on unopened cards, and stale output whenever a user deletes or hides a photo before opening.
- **Pure on-device indexing and generation:** Run ML tagging, clustering, and video compilation strictly on the user's phone. Strong privacy and near-zero server compute, but inconsistent across web clients, low-RAM handsets, cloud-archived libraries whose originals are not local, and seasonal theme launches that should not wait for an app-store release.
- **Cloud metadata curation + declarative JSON recipe + late-bound playback (chosen pattern):** Keep ingestion metadata and lightweight selector jobs in the cloud, ship a tiny recipe manifest plus shared CDN theme assets to the client, render live on the client GPU (with a static collage fallback), and transcode an MP4 lazily on export.

To quantify the gap between eager MP4 pre-rendering and declarative recipes, consider an explicit capacity model for **1.00 billion eligible users** over a **96-hour (4-day)** rollout window:

- **Model assumptions:** `35%` card open rate (`350M` opens), `6%` Save/Share MP4 export rate (`60M` exports), `18 vCPU-seconds` per 30-second 1080p MP4 transcode, `12 ms` metadata curation CPU per user, `18 MB` rendered MP4, `3 KB` recipe JSON, and `640 KB` of screen-sized thumbnails fetched on card open (with shared holiday audio cached globally at CDN edge).

| Resource Metric | Eager Server MP4 | Declarative Recipe + Lazy Export | Savings |
|---|---|---|---|
| Compute (vCPU-hours) | 5.00M h (52.1K avg cores) | 303.3K h (3.2K avg cores) | **16.5× less** |
| Storage footprint (TB) | 18,000 TB (18.0 PB) | 1,083 TB (1.1 PB) | **16.6× less** |
| CDN egress (TB) | 6,300 TB (6.3 PB) | 1,305 TB (1.3 PB) | **4.8× less** |

Because `94%` of eligible users never export an MP4, deferring video encoding eliminates almost all transcoding work and turns an 18 PB pre-holiday storage spike into `~3 TB` of recipe JSON plus short-lived exported clips. You can adjust every parameter in the [Billion-User Cost & Rollout Simulator](https://pkalaga.github.io/tinkerbox/snippets/architecture/holiday-memory-engine/demo.html#tab=scale).

## Plane 1: Continuous Ingestion Indexing (Why December Never Touches Pixels)

If a billion accounts average even 1,000 photos per year, scanning raw JPEGs or HEICs during holiday week would mean decoding a trillion images under a hard deadline. Photo platforms avoid that entirely by indexing every photo once at upload time into a compact per-asset metadata row:

- **Split quality scores:** Compute technical quality (sharpness, exposure, motion blur) separately from aesthetic appeal (composition, lighting)—a pattern popularized by published models such as Google's Neural Image Assessment (NIMA). Separating the two keeps crisp, high-contrast scans of coffee receipts from outranking slightly grainy family portraits.
- **Face clusters and normalized boxes:** Detect faces once, link each face to a stable person cluster ID, and persist normalized `[x, y, w, h]` coordinates in `[0, 1]` space so downstream cropping never re-runs face detection.
- **64-bit perceptual hash (`pHash`):** Store a 64-bit visual fingerprint per photo so burst deduplication compares frames with one bitwise XOR and population count instead of pixel decoding.
- **Utility classification and EXIF validation:** Tag screenshots, receipts, documents, whiteboards, and sensitive frames at ingest, and flag malformed EXIF clocks (such as `1970-01-01` from stripped imports) before seasonal queries touch them.

## Plane 2: Hard Emotional Safety Gates Before Visual Ranking

Resurfacing memories carries a sharply asymmetric failure cost. Including a slightly repetitive sunset costs almost nothing; surprising a user on holiday morning with a photo of a hidden ex-partner, a hospital stay, or a tax receipt destroys trust in the entire product.

For that reason, emotional safety and privacy rules must run as a **deterministic hard filter before ranking**, never as soft negative weights inside a neural ranker where a `0.95` aesthetic score could overpower a penalty. In `evaluate_safety_and_quality`, every candidate passes strict invariants in order:

- **Global opt-out short-circuit:** Return `ineligible` immediately when `opt_out_recaps` is enabled without querying photos or emitting a recipe.
- **Zero-leakage suppression:** Reject deleted assets, timestamps earlier than `min_valid_year` (`1995`), excluded utility classes (`receipt`, `screenshot`, `document`, `whiteboard`, `sensitive`), any photo containing a person in `hidden_person_ids`, and any date inside `hidden_date_ranges`.
- **Visual floor:** Drop blurry or underexposed shots below `min_technical_score` (`0.45`) or `min_aesthetic_score` (`0.40`).
- **Cold-start eligibility floor:** Skip generating a recap if fewer than `min_eligibility_count` (default `4`) safe, non-duplicate photos survive. Shipping no card is better than shipping a sparse two-photo greeting.

## Plane 2 (Continued): Burst Deduplication and MMR Diversity Ranking

After safety filtering, naive top-K quality ranking still produces poor stories. Two failure modes dominate:

- **Near-duplicate bursts:** Users routinely shoot 5 to 10 consecutive frames of the same group pose. Sorting candidates chronologically and collapsing pairs captured within `burst_window_seconds <= 90` whose 64-bit perceptual hashes sit within Hamming distance `<= 8` eliminates redundant frames while retaining whichever frame scored highest, regardless of arrival order.
- **Single-event monopoly:** One sunny week in Kyoto can easily hold the user's six highest-scoring photos of the year, crowding out winter trips, spring parks, and autumn hikes.

To balance quality against breadth, `select_diverse_candidates` uses a Maximal Marginal Relevance (MMR) greedy loop with a hard per-event cap (`max_per_event = 2`):

```text
score(asset) = (1 - w_div) * quality(asset) + w_div * novelty(asset)

novelty(asset) = 0.45 / (1 + count(event_id))
               + 0.35 / (1 + count(year_month))
               + 0.20 * avg(1 / (1 + count(person_id)))
```

Scenic photos without detected faces receive a neutral person novelty (`0.50`) so landscapes neither dominate nor vanish. Once the target count is chosen, the engine sorts the slideshow chronologically for narrative arc while placing the single highest-scoring photo in the hero collage slot.

## Plane 3: The Declarative JSON Recipe and Face-Safe Cropping

Instead of rendering pixels in the batch job, `compile_recipe` serializes a deterministic `2,418-byte` (`~2.4 KB`) JSON manifest—**7,806× smaller** than an `18 MB` MP4—containing the asset manifest, a 4-column collage layout, and a Ken Burns slideshow timeline:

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

### Aspect-Accurate Face-Safe Cropping

A center crop breaks immediately when a `3:4` portrait lands inside a `2:1` collage banner or a `16:9` slideshow frame, slicing off foreheads and eyes. In `compute_face_safe_crop`, the compiler computes the largest aspect-matched normalized window `(base_w, base_h)`, scales it inward by `zoom_factor` (`1.0` to `1.14` for gentle Ken Burns motion), centers on the union of detected `face_boxes` (falling back to the largest primary face when a wide group cannot fit inside the zoomed box), and clamps the rectangle inside `[0, 1]`.

### Playback-Time Stale-Asset Validation

Because pre-holiday recipes compile days before delivery, users frequently delete a photo, crop or edit it (mutating its `version_etag`), or hide a person before opening the holiday card. Pre-rendered MP4s bake those deleted photos into immutable video bytes.

Declarative recipes solve this cleanly in `validate_recipe_against_live_library`. At open time, the client or edge layer checks each manifest entry against live deletions, ETags, and safety policies:

| Live Mutation Between Pre-Gen and Open | Validator Action | User Experience |
|---|---|---|
| All asset ETags and policies match | Render cached recipe immediately | Zero extra latency |
| Photo edited (ETag changed) | Refresh crop metadata for that asset | Updated edit appears on open |
| 1–2 photos deleted or person hidden (`>= 4` left) | Prune removed IDs and recompile layout locally | Deleted or hidden photo never flashes on screen |
| Survivors drop below floor (`< 4` left) or user opted out | Invalidate card and suppress display | No broken or policy-violating card |

## Plane 4: Surviving Holiday Eve Traffic and Lazy Export Spikes

Even with tiny JSON recipes, waking up a billion devices at `00:00 UTC` creates a global thundering herd across push gateways, metadata APIs, and thumbnail CDNs.

- **Timezone-staggered multi-day waves:** `assign_rollout_slot` hashes `user_id` into a deterministic cohort day (`sha256(user_id) mod rollout_days`) and delivers at `08:00` local time across `UTC-12` through `UTC+14`. Across a 4-day window, peak hourly delivery drops from `100%` in 1 hour to roughly `5.5%` per hour, while deterministic bucketing prevents duplicate notifications across retries.
- **Hardware-first lazy MP4 export:** When the `~6%` of users who want a portable video tap **Save** or **Share**, mobile clients prefer local hardware encoders (`MediaCodec` on Android, `AVFoundation` on iOS) using the exact same declarative recipe. Server transcoding workers serve only web clients or unsupported handsets behind per-tenant quotas and backpressure queues—keeping slow FFmpeg jobs isolated from feed reads.
- **Graceful visual fallback:** Devices with constrained GPUs or `prefers-reduced-motion` preferences honor `fallbackMode: "static_collage"`, rendering the same curated recipe as a crisp collage without dropped video frames.

## Try the Reference Engine and Interactive Lab

The companion [Holiday Memory Engine in `tinkerbox`](https://github.com/pKalaga/tinkerbox/tree/main/snippets/architecture/holiday-memory-engine) implements every stage above in zero-dependency **Python 3.12** (`9` deterministic unit tests) and **Go 1.24** (`7` race-tested cases) with matching contracts, plus an offline [interactive HTML5 Canvas lab](https://pkalaga.github.io/tinkerbox/snippets/architecture/holiday-memory-engine/demo.html) where you can toggle hidden people, date windows, burst dedup, diversity weights, face-safe vs. center crops, playback deletions, and billion-user capacity sliders.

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

## When Declarative Recipes Are the Wrong Choice

Declarative manifests plus client rendering are not universally optimal. Eager or hybrid server-side pre-rendering still wins under three concrete conditions:

- **Heavy neural or 3D video synthesis:** Effects such as depth-mesh parallax, generative relighting, or diffusion-based motion exceed low-end mobile GPU budgets and cannot play reliably at 30 fps from a client compositor.
- **Static external preview surfaces:** Email digests, MMS shares, or rich push attachments cannot run a custom client renderer and require a pre-encoded image or video artifact before delivery.
- **Small user fleets:** At 50,000 users, maintaining cross-platform iOS, Android, and Web compositors with identical typography, easing curves, and audio sync costs far more engineering effort than batch-rendering MP4s on spot compute.

> Takeaway: Billion-user holiday recaps are a data-indexing, safety-filtering, and late-binding architecture problem first—and a video-encoding problem last. Keep the batch output as a 2–4 KB declarative recipe, validate live safety policies on open, and encode MP4 pixels only when a human asks to keep or share them.
