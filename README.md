# AWS Student Builder Group · CBIT

The student community website for Chaitanya Bharatiya Institute of Technology, Gandipet, Hyderabad. Astro builds seven static HTML pages, including the custom 404. TypeScript and Astro content collections validate the club data during the build. Shared .astro layouts and components render the page, metadata and navigation. The sitemap integration generates the sitemap in dist/. The whole site works with JavaScript turned off.

## Run locally

Use Node 24 LTS and its bundled npm. From this folder:

```sh
npm ci
npm run dev
```

For a production preview:

```sh
npm run check
npm run build
npm run preview
```

Open the local address printed by the server. The preview serves the files in `dist/` with compression, cache headers and the production 404. Restart the dev server after editing optional animation code so the standalone enhancement bundles are rebuilt.

## Edit the club information

| Content | File | Required fields per entry |
| --- | --- | --- |
| Events | `src/data/events.json` | `id`, `title`, `date` (YYYY-MM-DD), `description`. Add `location` and `url` when confirmed. |
| Projects | `src/data/projects.json` | `id`, `title`, `description`. Optional `tags` array and `url`. |
| Team | `src/data/team.json` | `id`, `name`, `role`. Optional `bio`, profile `url`, and `photo` (a local path relative to the JSON file, such as `./photos/member.jpg`). |
| Signup, social links and email | `src/data/club.ts` | One `{ label, href }` per contact. Use an HTTPS address or `mailto:` link. |

Replace an empty JSON array with an array of objects. Give each entry a stable, unique string ID. The schema in `src/content.config.ts` checks field types at build time. Empty lists show publication notices. Rebuild after each content edit. Add only confirmed details.

The home page lives in `src/pages/index.astro`. The other pages are beside it. Shared navigation, metadata and footer live in `src/layouts/Layout.astro`. The shared palette is in `src/styles/site.css`. Edit the header and footer in `chrome.css`, the home composition in `home.css` and the other pages in `interior.css`. The header and footer use a plain AWS text placeholder. When you have an authorized official dark-background file, put it in `public/brand/` and replace the two bold AWS text spans in Layout.astro with images using its native proportions. Keep the group name readable and the student-led disclaimer intact.

## How the experience works

* Tier 0 uses the generated horizon, HTML, CSS and SVG drawings. Inter is a locally hosted variable subset under the OFL in `public/inter-license.txt`. Run `node design/dawn.mjs` to regenerate both WebPs and the preview PNG from procedural noise and the text overlay in `design/social.svg`. Normal builds use the checked-in images.
* Tier 1 adds GSAP and ScrollTrigger in `src/motion/light.ts`. Section offsets drive the camera state. Native scrolling and sticky CSS do the positioning. Edit `src/components/Diagram.astro` for the matching SVG illustrations and `World.astro` for the sky routes.
* Tier 2 adds a single Three.js point cloud. Edit `forms.ts` for geometry and `scene.ts` for the shader, camera and frame budget. Keep all geometry procedural.
* `bootstrap.ts` handles preferences and capabilities. `load.ts` checks measured rates, deadlines and the cache. `scripts/build-motion.mjs` bundles these optional layers before dev, check and build. Never edit the generated asset manifest or hashed bundles.
* Enhanced navigation in `navigation.ts` swaps the main content and metadata while keeping the scene. When adding a route, update the allowed paths, stage mapping, shared navigation and route tests. Keep page styles imported by Layout so a direct visit and a client navigation match. Use standard links for routes that need a full document load.

## Test the production build

```sh
npx playwright install chromium
npm run build
npm test
```

Append `?tier=0`, `?tier=1` or `?tier=2` to the home URL to inspect each experience. Turn on reduced motion or data saver to check the static experience. Use the Lite / Full control in the header to change the saved preference. Full requests the highest safe tier. Automatic upgrades need two recent speed samples. Tapping Full can retry with fewer samples when the browser serves the page from cache. The controller is inline so the switch can initialize without a separate network request. Cached enhancements can run without new transfers. URL overrides bypass speed measurement for QA while retaining device and preference safeguards.

The production suite writes viewport screenshots, individual test outcomes, transfer sizes, interaction samples, accessibility findings and the standard mobile Lighthouse report to `qa/`. The cold mobile run applies 400 Kbps throughput, 400 ms latency and 4× CPU slowdown. Lighthouse uses its standard simulated mobile profile. Both profiles use Chromium. The separate phone rendering profile uses 360 × 800, device scale 2 and 4× CPU slowdown. Check the actual renderer, mean FPS and frame gaps under `fps` in `qa/results.json`. A passing functional test alone does not certify 60 fps. Review `qa/screenshots/` and test with real hardware before publishing. The automated accessibility audit should be supplemented with assistive-technology testing on actual student devices.

## Deploy after club approval

Set `SITE_URL` to the approved HTTPS origin before running `npm run build`. The local default `https://builders.example` is a reserved placeholder used for canonical links, Open Graph metadata and the sitemap.

Upload the **contents of `dist/`** to a static host at the domain root. Enable directory indexes, Brotli or gzip for HTML/CSS/JavaScript/SVG, and serve `404.html` with HTTP status 404 for missing paths. Revalidate HTML and sitemap files on each visit (`Cache-Control: no-cache`). Give content-hashed assets under `/motion/` and `/_astro/` a one-year immutable cache lifetime. Mirror the policy in `scripts/serve.mjs`. If the host uses a Content Security Policy, allow same-origin requests, the generated inline styles/scripts, and blob module execution for enhancements.

After uploading with approval, open Home and Events on the approved domain, follow the Join link, inspect the social image and sitemap, then visit an unknown URL to confirm the 404 status.
