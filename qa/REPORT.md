# Production review · 16 December 2026

The Astro static build and type check passed. 41 of 41 automated checks passed. The rendering target of steady 60 fps was measured separately and remains unconfirmed. [Test results](results.json) · [Accessibility](accessibility.json) · [Lighthouse](lighthouse.json)

| Home page | Measured | Target |
| --- | --- | --- |
| Critical HTML and inline CSS | 8301 B | ≤ 30 KB |
| Complete Tier 0 phone view | 42551 B | ≤ 100 KB |
| Required JavaScript | 0 B | ≤ 5 KB |
| Tier 1 extra, gzip | 47946 B | ≤ 70 KB |
| Tier 2 extra, gzip | 136439 B | ≤ 250 KB |
| LCP | 1324 ms | ≤ 2500 ms |
| CLS | 0 | < 0.05 |
| Lab interaction, mobile menu | 40 ms | < 200 ms |
| Tier 2 phone scroll | 57.5 fps | 60 fps |
| Tier 2 desktop scroll | 52.6 fps | Reference only |

The cold mobile profile applied 400 Kbps, 400 ms latency and 4× CPU throttling. The optional motion loader counts toward first-view transfer. Navigation and content work without any script. Lighthouse mobile scored 100 / 100 / 100 / 100 for performance, accessibility, best practices and SEO respectively.

Real-time Chromium runs counted WebGL draws over five seconds of native scrolling with SwiftShader. The 360 × 800 phone profile used 2× device scale and 4× CPU throttling. Its 95th percentile frame gap was 22.6 ms. The simulated slow-frame test verified the resolution and detail reductions and fallback to Tier 1. Full hardware acceleration on real phones, assistive technology and field INP remain unverified.

## Screenshots from the same build

| Position | Tier 0 | Tier 2 |
| --- | --- | --- |
| Opening | ![Static opening](screenshots/home-360x800.png) | ![Live opening](screenshots/scene-360-0.png) |
| About | ![Static about](screenshots/lite-1.png) | ![Live about](screenshots/scene-360-1.png) |
| Events | ![Static events](screenshots/lite-2.png) | ![Live events](screenshots/scene-360-2.png) |
| Projects | ![Static projects](screenshots/lite-3.png) | ![Live projects](screenshots/scene-360-3.png) |

[Desktop Lite](screenshots/home-1440x900.png) · [Live opening](screenshots/scene-1440-0.png) · [Globe](screenshots/scene-1440-1.png) · [Corridor](screenshots/scene-1440-2.png) · [Blocks](screenshots/scene-1440-3.png) · [Network](screenshots/scene-1440-4.png) · [Join](screenshots/scene-1440-5.png)

The horizon was generated offline to keep the first view light. The optional navigation module swaps the main section while the canvas stays mounted. The official dark logo file, approved site URL, club contacts, events, projects and team information are still needed. No deployment was made. See [maintenance instructions](../README.md) and [design decisions](../DECISIONS.md).
