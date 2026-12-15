/**
 * ================================================================================
 * AMBICA WOODEN WORKS - SMART CFT CALCULATOR
 * 3D PREVIEW MODEL (pure, no Three.js)
 * ================================================================================
 *
 * Turns the calculator's panel and support state into a list of wooden boxes
 * (planks, battens, runners/skids and crate slats) for js/three-scene.js.
 *
 * This file never changes quote state and never feeds back into a calculation.
 * Planks and slats are illustrative: they are not derived from panel quantity
 * and are not a cutting plan.
 *
 * Coordinate convention (inches): length = X, width = Z, height = Y, ground at y = 0.
 *
 * EXPORTS (via window.AppPreviewModel):
 * - buildModel(props, options) -> { parts, debug, key, bbox }
 *     parts: [{ id, kind, size: [x, y, z], position: [x, y, z], grain: 0|1|2 }]
 *       kind: 'plank' | 'slat' | 'batten' | 'backing'
 *       grain: axis index the wood grain runs along
 *     debug: the support placement contract read by tests (unchanged keys)
 *     key: content key; equal keys mean identical geometry
 *     bbox: { min, max, center, radius }
 * - splitIntoPlanks(span), layoutSlats(span, plank, gap): helpers, exported for tests
 * ================================================================================
 */
(function (global) {
    'use strict';

    if (global.AppPreviewModel) return;

    const MAX_DRAWN_PER_GROUP = 60;   // battens drawn per support group / face
    const MAX_PLANKS_PER_PANEL = 60;
    const MAX_SLATS_PER_FACE = 60;
    const MAX_DEBUG_POSITIONS = 5000;
    const MIN_DRAWN_SIZE = 0.1;       // inches; no zero-thickness geometry
    const PLANK_TARGET_WIDTH = 6;
    const PLANK_MIN_WIDTH = 3;
    const PLANK_SEAM = 0.3;

    const fallbackSizeDims = sizeStr => {
        const map = {
            '3x1': { w: 3, t: 1 }, '4x1': { w: 4, t: 1 }, '3x1.5': { w: 3, t: 1.5 }, '4x1.5': { w: 4, t: 1.5 },
            '3x2': { w: 3, t: 2 }, '4x2': { w: 4, t: 2 }, '4x3': { w: 4, t: 3 }, '4x4': { w: 4, t: 4 }
        };
        return map[sizeStr] || { w: 3, t: 1 };
    };

    // Positive finite number, else fallback (same rule the previous scene used).
    const number = (value, fallback = 0) => {
        const parsed = Number(value);
        return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
    };
    const count = value => {
        const parsed = Math.floor(Number(value) || 0);
        return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
    };
    const drawn = size => Math.max(MIN_DRAWN_SIZE, number(size, MIN_DRAWN_SIZE));
    const distributeAcrossPairs = total => [Math.ceil(count(total) / 2), Math.floor(count(total) / 2)];
    const evenlySpaced = (total, span) => {
        if (total < 1) return [];
        if (total === 1) return [0];
        return Array.from({ length: total }, (_, index) => -span / 2 + (span * index) / (total - 1));
    };
    // Evenly spaced centres for pieces of `width`, with the end pieces flush inside the span.
    const evenlyInside = (total, span, width) => evenlySpaced(total, Math.max(0, span - width));
    const interiorSpaced = (total, span) => {
        if (total < 1) return [];
        const step = span / (total + 1);
        return Array.from({ length: total }, (_, index) => -span / 2 + step * (index + 1));
    };
    // Draw at most `limit` items, sampled evenly, when a count is very large.
    const sample = (items, limit) => {
        if (items.length <= limit) return items;
        return Array.from({ length: limit }, (_, index) => items[Math.round((index * (items.length - 1)) / (limit - 1))]);
    };
    const getBounds = (dimensions, position) => ({
        xMin: position.x - dimensions.x / 2,
        xMax: position.x + dimensions.x / 2,
        yMin: position.y - dimensions.y / 2,
        yMax: position.y + dimensions.y / 2,
        zMin: position.z - dimensions.z / 2,
        zMax: position.z + dimensions.z / 2
    });

    // Number of illustrative planks across a solid panel: about 6" wide, never under 3".
    function splitIntoPlanks(span) {
        const width = number(span, 0);
        if (!width) return 1;
        let planks = Math.ceil(width / PLANK_TARGET_WIDTH);
        while (planks > 1 && width / planks < PLANK_MIN_WIDTH) planks--;
        return Math.max(1, Math.min(MAX_PLANKS_PER_PANEL, planks));
    }

    // Crate slats, mirroring the plank count rule in calculateCrateEffectiveLength:
    // n = ceil(span / (plank + gap)), end slats flush, free space spread evenly.
    // Returns null (draw a solid wall) when the settings cannot describe slats.
    function layoutSlats(span, plank, gap) {
        const s = Number(span);
        const p = Number(plank);
        const g = Number(gap);
        if (!(Number.isFinite(s) && s > 0 && Number.isFinite(p) && p > 0 && Number.isFinite(g) && g > 0)) return null;
        const n = Math.ceil(s / (p + g));
        if (!Number.isFinite(n) || n < 1 || n > MAX_SLATS_PER_FACE) return null;
        if (n === 1) return { width: Math.min(p, s), offsets: [0] };
        let width = p;
        if (n * p + (n - 1) * g > s) width = (s - (n - 1) * g) / n;
        if (!(width > 0)) return null;
        const step = (s - width) / (n - 1);
        return { width, offsets: Array.from({ length: n }, (_, index) => -s / 2 + width / 2 + index * step) };
    }

    function buildModel(props, options) {
        const getSizeDims = (options && options.getSizeDims) ||
            (global.AppCalculations && global.AppCalculations.getSizeDims) || fallbackSizeDims;
        const p = props || {};
        const mainRows = p.mainRows || {};
        const supps = p.supps || {};
        const runnerConfig = p.runnerConfig || {};
        const crateSettings = p.crateSettings || {};
        const boxType = p.boxType;
        const crateType = p.crateType;
        const row = name => mainRows[name] || {};
        const supp = name => supps[name] || {};

        const top = row('top');
        const bottom = row('bottom');
        const sides = row('sides');
        const kara = row('kara');
        const bottomSize = getSizeDims(supp('bottom').size);
        const sideSize = getSizeDims(supp('sides').size);
        const topSize = getSizeDims(supp('top').size);
        const karaHorizontalSize = getSizeDims(supp('karaHorz').size);
        const karaVerticalSize = getSizeDims(supp('karaVert').size);
        const isBottom = boxType === 'bottom' || (boxType === 'crate' && crateType === 'bottom');
        const isCrate = boxType === 'crate';
        // The Bottom type UI fixes bottom runners to Horizontal (along the length).
        const runnerDir = isBottom ? 'length' : (runnerConfig.bottomDir === 'length' ? 'length' : 'width');

        const baseL = number(bottom.l);
        const baseW = number(bottom.w);
        const baseT = number(bottom.t, 1);
        const sideL = number(sides.l);
        const sideH = number(sides.w);
        const sideT = number(sides.t, 1);
        const karaL = number(kara.l);
        const karaH = number(kara.w);
        const karaT = number(kara.t, 1);
        const topL = number(top.l);
        const topW = number(top.w);
        const topT = number(top.t, 1);
        const supportCounts = {
            bottom: count(supp('bottom').count), sides: count(supp('sides').count), top: count(supp('top').count),
            karaHorz: count(supp('karaHorz').count), karaVert: count(supp('karaVert').count)
        };
        const plank = Number(crateSettings.plank);
        const gap = Number(crateSettings.gap);

        const key = JSON.stringify([
            boxType, crateType, runnerDir,
            isCrate ? [plank, gap] : null,
            [baseL, baseW, baseT, sideL, sideH, sideT, karaL, karaH, karaT, topL, topW, topT],
            ['bottom', 'sides', 'top', 'karaHorz', 'karaVert'].map(name => [supp(name).size, number(supp(name).dim), supportCounts[name]])
        ]);

        const parts = [];
        const addPart = (id, kind, size, position, grain) => {
            parts.push({ id, kind, size: size.map(drawn), position, grain });
        };
        // Batten with the placement record used by the debug contract.
        const batten = (id, x, y, z, position, grain) => {
            const dimensions = { x: number(x, 0.01), y: number(y, 0.01), z: number(z, 0.01) };
            const normalizedPosition = { x: position[0], y: position[1], z: position[2] };
            addPart(id, 'batten', [dimensions.x, dimensions.y, dimensions.z], position, grain);
            return { ...normalizedPosition, dimensions, bounds: getBounds(dimensions, normalizedPosition) };
        };

        // A solid panel drawn as planks with thin dark seams. `grain` is the axis
        // the planks run along, `across` the axis they are laid side by side on.
        const solidPanel = (id, size, position, grain, across) => {
            const span = size[across];
            const planks = splitIntoPlanks(span);
            const seam = planks > 1 ? Math.min(PLANK_SEAM, span / (planks * 8)) : 0;
            const width = (span - (planks - 1) * seam) / planks;
            for (let index = 0; index < planks; index++) {
                const plankSize = size.slice();
                plankSize[across] = width;
                const plankPosition = position.slice();
                plankPosition[across] += -span / 2 + width / 2 + index * (width + seam);
                addPart(`${id}:plank${index}`, 'plank', plankSize, plankPosition, grain);
            }
            if (planks > 1) {
                // Dark inset backing so the seams read as dark lines.
                const thicknessAxis = 3 - grain - across;
                const backing = size.slice();
                backing[thicknessAxis] = size[thicknessAxis] * 0.6;
                backing[grain] = Math.max(MIN_DRAWN_SIZE, size[grain] - 0.04);
                addPart(`${id}:backing`, 'backing', backing, position.slice(), grain);
            }
        };
        // Crate wall: slats when plank/gap describe them, otherwise a solid panel.
        const slattedPanel = (id, size, position, grain, across) => {
            const layout = layoutSlats(size[across], plank, gap);
            if (!layout) {
                solidPanel(id, size, position, grain, across);
                return;
            }
            layout.offsets.forEach((offset, index) => {
                const slatSize = size.slice();
                slatSize[across] = layout.width;
                const slatPosition = position.slice();
                slatPosition[across] += offset;
                addPart(`${id}:slat${index}`, 'slat', slatSize, slatPosition, grain);
            });
        };
        const wall = isCrate ? slattedPanel : solidPanel;

        // ---------------------------------------------------------------- layout
        const floor = bottomSize.w + baseT;
        const sideY = (isBottom ? bottomSize.w : floor) + sideH / 2;
        const sideOffset = isBottom ? baseW / 2 + sideT / 2 : baseW / 2 - sideT / 2;
        const karaY = (isBottom ? bottomSize.w : floor) + karaH / 2;
        const karaOffset = isBottom ? baseL / 2 + karaT / 2 : baseL / 2 - karaT / 2;
        const [frontSideCount, backSideCount] = distributeAcrossPairs(supportCounts.sides);
        const sideSupportLength = Math.min(number(supp('sides').dim, sideH), sideH);
        const sideFaces = [
            { name: 'positive-z', count: frontSideCount, panelInnerFaceZ: sideOffset - sideT / 2, positions: [] },
            { name: 'negative-z', count: backSideCount, panelInnerFaceZ: -sideOffset + sideT / 2, positions: [] }
        ];
        const debug = {
            coordinateConvention: { length: 'x', width: 'z', height: 'y' },
            supportCounts,
            supportCrossSections: {
                bottom: { width: bottomSize.w, thickness: bottomSize.t },
                sides: { width: sideSize.w, thickness: sideSize.t },
                top: { width: topSize.w, thickness: topSize.t },
                karaHorz: { width: karaHorizontalSize.w, thickness: karaHorizontalSize.t },
                karaVert: { width: karaVerticalSize.w, thickness: karaVerticalSize.t }
            },
            supportPlacements: {
                sides: {
                    axis: 'y',
                    totalCount: supportCounts.sides,
                    faceCounts: [frontSideCount, backSideCount],
                    length: sideSupportLength,
                    crossSection: { width: sideSize.w, thickness: sideSize.t },
                    panel: {
                        length: sideL,
                        height: sideH,
                        thickness: sideT,
                        yMin: sideY - sideH / 2,
                        yMax: sideY + sideH / 2
                    },
                    faces: sideFaces
                }
            }
        };

        // Bottom runners / skids, standing on edge (selected cross-section).
        const bottomDim = number(supp('bottom').dim);
        if (runnerDir === 'width') {
            sample(evenlyInside(supportCounts.bottom, baseL, bottomSize.t), MAX_DRAWN_PER_GROUP).forEach((x, index) =>
                batten(`runner${index}`, bottomSize.t, bottomSize.w, bottomDim, [x, bottomSize.w / 2, 0], 2));
        } else {
            sample(evenlyInside(supportCounts.bottom, baseW, bottomSize.t), MAX_DRAWN_PER_GROUP).forEach((z, index) =>
                batten(`runner${index}`, bottomDim, bottomSize.w, bottomSize.t, [0, bottomSize.w / 2, z], 0));
        }

        // Floor: planks run across the runners. Always solid, also for crates.
        solidPanel('floor', [baseL, baseT, baseW], [0, bottomSize.w + baseT / 2, 0],
            runnerDir === 'width' ? 0 : 2, runnerDir === 'width' ? 2 : 0);

        // Long sides: horizontal boards along the length, held by vertical supports.
        [1, -1].forEach(sign => wall(`side${sign}`, [sideL, sideH, sideT], [0, sideY, sign * sideOffset], 0, 1));

        // Kara (ends). Simple type has horizontal battens, so boards run vertically;
        // Bottom type has only vertical battens, so boards run horizontally.
        // Crate kara slats always stack in height (illustration only).
        const karaVerticalBoards = !isCrate && !isBottom && supportCounts.karaHorz > 0;
        [1, -1].forEach(sign => wall(`kara${sign}`, [karaT, karaH, karaL], [sign * karaOffset, karaY, 0],
            karaVerticalBoards ? 1 : 2, karaVerticalBoards ? 2 : 1));

        // Side supports are vertical on the inner face of each long side panel.
        // Odd totals are intentionally split ceil/floor across the two matching faces.
        sideFaces.forEach(face => {
            const z = face.name === 'positive-z'
                ? face.panelInnerFaceZ - sideSize.t / 2
                : face.panelInnerFaceZ + sideSize.t / 2;
            const xs = interiorSpaced(Math.min(face.count, MAX_DEBUG_POSITIONS), sideL);
            xs.forEach((x, index) => {
                const placement = batten(`sideSupport${face.name}${index}`, sideSize.w, sideSupportLength, sideSize.t, [x, sideY, z], 1);
                face.positions.push(placement);
            });
        });
        // Keep only a capped number of drawn side supports per face.
        if (sideFaces.some(face => face.positions.length > MAX_DRAWN_PER_GROUP)) {
            const keep = new Set();
            sideFaces.forEach(face => sample(face.positions.map((_, index) => `sideSupport${face.name}${index}`), MAX_DRAWN_PER_GROUP).forEach(id => keep.add(id)));
            for (let index = parts.length - 1; index >= 0; index--) {
                if (parts[index].id.startsWith('sideSupport') && !keep.has(parts[index].id)) parts.splice(index, 1);
            }
        }

        // Kara battens on the outside of each end.
        const karaVerticalDim = number(supp('karaVert').dim);
        if (isBottom) {
            const [leftCount, rightCount] = distributeAcrossPairs(supportCounts.karaVert);
            [[1, leftCount], [-1, rightCount]].forEach(([sign, faceCount]) => {
                const x = sign * (karaOffset + karaT / 2 + karaVerticalSize.t / 2);
                // Bottom type end battens run from the ground to the lid.
                sample(evenlyInside(faceCount, karaL, karaVerticalSize.w), MAX_DRAWN_PER_GROUP).forEach((z, index) =>
                    batten(`karaVert${sign}:${index}`, karaVerticalSize.t, karaVerticalDim, karaVerticalSize.w, [x, karaVerticalDim / 2, z], 1));
            });
        } else {
            const [leftHorizontal, rightHorizontal] = distributeAcrossPairs(supportCounts.karaHorz);
            const [leftVertical, rightVertical] = distributeAcrossPairs(supportCounts.karaVert);
            const karaHorizontalDim = number(supp('karaHorz').dim);
            [[1, leftHorizontal, leftVertical], [-1, rightHorizontal, rightVertical]].forEach(([sign, horizontalCount, verticalCount]) => {
                const x = sign * (karaOffset + karaT / 2 + karaHorizontalSize.t / 2);
                sample(evenlyInside(horizontalCount, karaH, karaHorizontalSize.w), MAX_DRAWN_PER_GROUP).forEach((offset, index) =>
                    batten(`karaHorz${sign}:${index}`, karaHorizontalSize.t, karaHorizontalSize.w, karaHorizontalDim, [x, karaY + offset, 0], 2));
                // Vertical "gap" battens sit between the horizontal ones.
                const xv = sign * (karaOffset + karaT / 2 + karaVerticalSize.t / 2);
                sample(evenlyInside(verticalCount, karaL, karaVerticalSize.w), MAX_DRAWN_PER_GROUP).forEach((z, index) =>
                    batten(`karaVert${sign}:${index}`, karaVerticalSize.t, karaVerticalDim, karaVerticalSize.w, [xv, karaY, z], 1));
            });
        }

        // Lid. Simple: battens across the width, boards along the length.
        // Bottom: battens along the length, boards across the width.
        const topY = (isBottom ? bottomSize.w : floor) + sideH + topT / 2;
        const lidGrain = isBottom ? 2 : 0;
        const lid = isCrate && isBottom ? slattedPanel : solidPanel;
        lid('lid', [topL, topT, topW], [0, topY, 0], lidGrain, isBottom ? 0 : 2);
        const topDim = number(supp('top').dim);
        const battenY = topY + topT / 2 + topSize.w / 2;
        if (isBottom) {
            sample(evenlyInside(supportCounts.top, topW, topSize.t), MAX_DRAWN_PER_GROUP).forEach((z, index) =>
                batten(`topBatten${index}`, topDim, topSize.w, topSize.t, [0, battenY, z], 0));
        } else {
            sample(evenlyInside(supportCounts.top, topL, topSize.t), MAX_DRAWN_PER_GROUP).forEach((x, index) =>
                batten(`topBatten${index}`, topSize.t, topSize.w, topDim, [x, battenY, 0], 2));
        }

        // ---------------------------------------------------------------- bounds
        const min = [Infinity, Infinity, Infinity];
        const max = [-Infinity, -Infinity, -Infinity];
        parts.forEach(part => {
            for (let axis = 0; axis < 3; axis++) {
                const position = Number.isFinite(part.position[axis]) ? part.position[axis] : 0;
                part.position[axis] = position;
                min[axis] = Math.min(min[axis], position - part.size[axis] / 2);
                max[axis] = Math.max(max[axis], position + part.size[axis] / 2);
            }
        });
        if (!parts.length) {
            min.fill(-1);
            max.fill(1);
        }
        const center = [0, 1, 2].map(axis => (min[axis] + max[axis]) / 2);
        const radius = Math.max(1, Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2);

        return { parts, debug, key, bbox: { min, max, center, radius } };
    }

    global.AppPreviewModel = { buildModel, splitIntoPlanks, layoutSlats };
})(typeof window !== 'undefined' ? window : globalThis);
