# Architecture

## Overview

Smart Woodworking Calculator is a static, single-page JavaScript application. `index.html` loads a project-local lightweight renderer, vendored official Three.js r160, a locally adapted OrbitControls global wrapper, and the application scripts in dependency order. It is not a React application and does not use a custom Three.js engine.

The application keeps quote state in `js/app.js`. Pure CFT and crate helpers live in `js/calculations.js`; UI components, validation, and the 3D scene consume that state. There is no API, database, authentication, save/load, or export pipeline.

## Runtime load order

`index.html` loads these scripts in order:

1. `libs/react-simple.js` — project-local lightweight renderer used by the application.
2. `libs/three.min.js` — vendored official Three.js r160 distribution.
3. `libs/OrbitControlsGlobal.js` — locally adapted OrbitControls wrapper that attaches to the global `THREE` object.
4. `js/constants.js` — constants, icons, and shared validation helpers.
5. `js/calculations.js` — CFT, purchasing-length, size, and crate helpers.
6. `js/preview-model.js` — pure 3D preview model (planks, battens, runners, crate slats); no Three.js.
7. `js/three-scene.js` — Three.js renderer, camera, controls, lifecycle, resize, and reset support.
8. `js/components.js` — reusable form and display components.
9. `js/app.js` — quote state, aggregation, validation, and application render.

If `js/preview-model.js`, `js/three-scene.js` or Three.js fails to load, the calculator still works: `js/app.js` falls back to an empty preview stub, and the preview shows "3D preview is unavailable on this device" instead of throwing.

### Cache-busting

`index.html` adds `?v=<release date>` (currently `?v=20261215`) to local scripts that changed in a release. When you change a local script or stylesheet, set its tag's `?v` to the new release date so phones do not keep a stale copy. Unchanged vendored libraries (`libs/three.min.js`, `libs/OrbitControlsGlobal.js`) keep their plain URLs. Keep changes between files additive: an old cached `index.html` may briefly load new scripts.

## Renderer (`libs/react-simple.js`)

The project-local renderer offers `createElement`, `useState`, `useEffect`, `useRef`, `useMemo`, a minimal `Component`, and `hasPendingRender()`.

- **Coalescing.** Any number of `setState` calls in one task produce one re-render on the next tick. `React.hasPendingRender()` is true while one is queued.
- **Morph.** Each render still builds a complete fresh DOM tree (so component, hook and effect order never change), then reconciles it into the live DOM. Children are matched by tag plus `id`, `aria-label` or `data-testid`, otherwise by tag and position; a mismatch replaces that subtree. Attributes are added, changed and removed; event handlers are swapped to the fresh closures; refs are re-pointed to the surviving node; `value`/`checked`/`select.value` are synced as properties.
- **Typing.** A focused input keeps its text when it means the same number as the new state (`"20."` vs `20`, `"12.50"` vs `12.5`) or is an incomplete entry (`-`, `1e`). This is what keeps the phone keyboard open and allows decimals to be typed.
- **Foreign nodes.** Nodes the renderer did not create (the preview canvas) are never matched, moved or removed.
- **Safety.** Each effect runs in its own try/catch. If a morph throws, the next tick replaces the whole tree as the renderer did before. Setting `window.__RS_VERIFY__ = true` makes every morph compare the live tree with the fresh one and log a console error on mismatch.
- Not supported (unchanged on purpose): `React.Fragment` renders an `<undefined>` element, and SVG is created in the HTML namespace.

Later files use globals established by earlier files, so changing this order can break page startup.

## Quote flow

```text
Internal dimensions and options
            |
            v
js/app.js adaptive recalculation
            |
            +--> main panel rows and support rows
            |             |
            |             v
            |       js/calculations.js line-item CFT
            |
            +--> js/three-scene.js structural preview
            |
            v
Board CFT + support/runner CFT + extras = final CFT and cost
```

`calculateLineCFT()` uses the purchased length, wood width, thickness, and quantity. Purchased length comes from `getPurchasedFeet()`, which preserves the business rule of rounding each piece up to the next half foot.

For an ordinary Simple box, `Top & Bottom` is one visible row representing two boards. `js/app.js` includes that combined row once in the board total; it does not add the matching hidden `bottom` state a second time. Supports and runners are aggregated separately and then included in the final total. Crate logic and crate-gap mathematics remain on their existing path.

Changing internal length, width, or height triggers the adaptive quote calculation. That intentionally replaces manually edited panel and support dimensions/quantities with values for the newly entered main dimensions.

## 3D preview boundary

The preview reads quote state and never writes it.

- `js/preview-model.js` turns panel rows, supports, runner direction and crate settings into boxes: planks (solid panels split into boards about 6" wide with dark seams), battens and runners/skids at the selected cross-sections, and crate slats. It also produces the debug snapshot (support counts, cross-sections and side-support placements) that the Playwright tests read, and a content key. It sanitises every number, so blank, zero, negative or huge values never throw or produce NaN, and caps drawn battens at 60 per group (debug counts stay real).
- Crate slats use the calculator's plank count rule, `ceil(span / (plank + gap))`, with end slats flush and the free space spread evenly. When plank or gap is blank, 0 or negative, or more than 60 slats would be needed, a solid wall is drawn. Simple-crate top and floor stay solid; the Bottom-crate lid is slatted. Slat layout is illustrative.
- Scene-only corrections: Bottom-type runners run along the length (the UI shows "Fixed: Horizontal"), Bottom-type end battens start at the ground, and end battens and runners sit inside the panel instead of overhanging it.
- `js/three-scene.js` owns one WebGL renderer and one canvas for the page lifetime. The drawing buffer is resized only when the container's CSS size or the capped pixel ratio (1.5 on screens under 600 px wide, otherwise 2) changes. A re-attached canvas is redrawn in the same task. Frames render on demand (after a model change, a resize, or while the view is moving); an idle page renders nothing. Geometry is rebuilt only when the content key changes, and only from settled state (`React.hasPendingRender()` is false). All wood is one merged geometry with one seeded canvas wood texture and per-board seeded colour variation, lit by a hemisphere and a directional light.
- Camera: the initial view and Reset fit the whole box for the current aspect ratio. After edits the viewing angles are kept; small size changes leave the camera still, larger ones scale the distance and follow the box centre.
- WebGL context loss and restore, back/forward cache restore, and WebGL creation failure (cached, shown once as the unavailable message) are handled.
- Extra supports and non-standard panel quantities still affect the calculation but are not placed in the assembled preview.

The scene helps explain a quote; it is not a fabrication drawing or a substitute for shop verification.

## Tests and deployment

Customer pages load only the runtime scripts above. They do not load or run `js/tests.js` or `js/tests-comprehensive.js`; those legacy files are retained as historical source, not production tests.

The maintained browser suite is `tests/e2e/calculator.spec.js` (customer journey and preview contract) and `tests/e2e/stability.spec.js` (real-keystroke typing, preview stability, failure isolation, preview-model hardening), run with Playwright:

```bash
npm ci
npx playwright install chromium
npm test
```

`playwright.config.js` starts a local Python static server for the suite. GitHub Actions runs `npm ci`, installs Chromium with dependencies, and runs `npm test` using Node 22 on pushes and pull requests.

The deployed static site is GitHub Pages at [https://jay-2212.github.io/Smart-Woodworking-Calculator/](https://jay-2212.github.io/Smart-Woodworking-Calculator/). CI is not a Pages deployment gate. Verify the Pages build for the intended `main` commit and inspect the live desktop and phone flows before declaring a release complete.

## Maintaining changes safely

- Keep calculation changes in `js/calculations.js` and the matching state/aggregation changes in `js/app.js` aligned.
- Add or update Playwright coverage for any changed quote rule, validation behaviour, or preview boundary.
- Do not reintroduce legacy test scripts into `index.html`.
- Update [README.md](README.md) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) whenever the public workflow or vendored libraries change.
- Bump the `?v=` value on any changed local script tag in `index.html`.

## Known calculation questions for the owner

These were found during the 2026-12-15 review. They are reported only; none was changed, because the calculator must keep producing the same quotes until the owner decides.

1. **Simple crate counts Top & Bottom twice.** Crate, Simple Crate, 40×20×20, plank 4, gap 4: the rows show 1.22 + 0.67 + 0.17 = 2.06 CFT but the board total is 3.278 CFT (₹2,552 instead of about ₹1,788).
2. **Crate Kara and Bottom-crate lid shrink both dimensions** for gaps, as if slats ran both ways.
3. **Blank crate plank or gap becomes 0** and silently prices solid walls; gap 0 skips the gap maths; a negative gap prices crate walls at 0.
4. **Changing a support size, runner count or direction** recalculates and overwrites manual panel edits.
5. **Runner recommendation applies only to Simple boxes.** A Bottom box 80" long keeps 2 runners (₹1,354 less than with 5).
6. **Displayed CFT × rate can differ from the displayed rupees** because the rupees use the unrounded CFT (3.69 × 625 = 2,306, shown ₹2,309; ₹2,309 is the correct unrounded result).
7. **Direction buttons show rounded runner lengths** while the support card uses the unrounded length.
8. **Section totals still show numbers when the quote is incomplete**, and an invalid support count is still added.
9. **Decimal and very large values are accepted** everywhere; choosing "Custom" for an extra support resets its width and thickness.
10. **Half-foot threshold 0.5001 creates floating-point edges:** 30.0012" rounds up to a full foot, 18.0012" to a half foot.
11. **Typed runner override depends on typing path.** With a global runner override set, typing a new length digit by digit passes through intermediate lengths whose recommendation resets the override (`app.js` runner-recommendation effect), so the result can differ from pasting the whole number.
12. **Rupee grouping follows the browser locale** (`toLocaleString()` without a locale).
