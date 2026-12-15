/**
 * ================================================================================
 * AMBICA WOODEN WORKS - SMART CFT CALCULATOR
 * 3D PREVIEW (Three.js r160)
 * ================================================================================
 *
 * Draws the box described by the calculator as a wooden packing box: planks,
 * battens, runners/skids and (for crates) slats. The geometry comes from
 * js/preview-model.js; this file owns the WebGL renderer, camera and controls.
 *
 * The preview only reads quote state. Any preview failure shows the
 * "3D preview is unavailable" message and never stops the calculator.
 *
 * Stability rules (these prevent flicker):
 * - One renderer and one canvas for the life of the page. The canvas is only
 *   re-appended if its container changes, and then redrawn in the same task.
 * - The drawing buffer is resized only when the container's CSS size or the
 *   capped device pixel ratio really changes.
 * - Frames are rendered on demand: after a model change, a resize, or while the
 *   orbit controls are moving. An idle page renders nothing.
 * - Geometry is rebuilt only when the model's content key changes (a rate edit
 *   never rebuilds), and is built from settled state (React.hasPendingRender()).
 *
 * DEPENDENCIES: Three.js + OrbitControls (globals), js/preview-model.js,
 * js/calculations.js (getSizeDims, via preview-model).
 *
 * EXPORTS (via window.AppThreeScene):
 * - ThreeScene: component
 * - resetThreeSceneView(): restore the initial camera
 * - getSceneDebugSnapshot(): support placement and view data used by tests
 * ================================================================================
 */
if (!window.AppThreeScene) {
(function () {
'use strict';

const { useEffect, useRef, useState } = React;

const BACKGROUND = 0xfff8ef;
const FIT_DIRECTION = [1, 0.72, 1.08];   // front-right, above
const GRAIN_REPEAT = 40;                  // inches of board per texture repeat
const SETTLE_RATIO = 0.13;                // keep the camera still for smaller size changes
const KIND_SHADE = { plank: 1, slat: 1.02, batten: 0.8, backing: 0.3 };
const END_GRAIN_SHADE = 0.74;

const capPixelRatio = () => Math.min(window.devicePixelRatio || 1, window.innerWidth < 600 ? 1.5 : 2);
const previewDependenciesReady = () => typeof THREE !== 'undefined' && typeof THREE.OrbitControls === 'function' &&
    !!window.AppPreviewModel && typeof window.AppPreviewModel.buildModel === 'function';

if (typeof THREE === 'undefined') console.warn('3D preview: Three.js is not loaded; the preview will be unavailable.');
if (!window.AppPreviewModel) console.warn('3D preview: js/preview-model.js is not loaded; the preview will be unavailable.');

// ---------------------------------------------------------------- seeded randomness
// Never Math.random(): colours and grain must not change between rebuilds.
const hashString = text => {
    let hash = 2166136261;
    for (let index = 0; index < text.length; index++) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
};
const seededRandom = seed => {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6D2B79F5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
};

// ---------------------------------------------------------------- wood texture
// 256x256 canvas: grain runs along u (canvas x) and tiles in u; the plank
// edges (v = 0 and v = 1) are darkened so neighbouring boards read separately.
function createWoodTexture() {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');
    const random = seededRandom(20261215);

    context.fillStyle = '#d6ad78';
    context.fillRect(0, 0, size, size);

    // Broad soft bands.
    for (let band = 0; band < 9; band++) {
        const y = random() * size;
        const height = 10 + random() * 26;
        context.fillStyle = `rgba(${150 + random() * 40 | 0}, ${100 + random() * 30 | 0}, ${55 + random() * 20 | 0}, ${0.10 + random() * 0.10})`;
        context.fillRect(0, y - height / 2, size, height);
    }
    // Fine grain lines; wobble uses whole periods so the texture tiles along u.
    for (let line = 0; line < 70; line++) {
        const y0 = random() * size;
        const amplitude = 1 + random() * 4;
        const periods = 1 + Math.floor(random() * 3);
        const phase = random() * Math.PI * 2;
        context.strokeStyle = `rgba(${105 + random() * 40 | 0}, ${68 + random() * 25 | 0}, ${34 + random() * 15 | 0}, ${0.18 + random() * 0.30})`;
        context.lineWidth = 0.6 + random() * 1.4;
        context.beginPath();
        for (let x = 0; x <= size; x += 4) {
            const y = y0 + Math.sin((x / size) * Math.PI * 2 * periods + phase) * amplitude;
            if (x === 0) context.moveTo(x, y);
            else context.lineTo(x, y);
        }
        context.stroke();
    }
    // Two small knots away from the tiling edge.
    for (let knot = 0; knot < 2; knot++) {
        const x = 50 + random() * 156;
        const y = 50 + random() * 156;
        const radius = 4 + random() * 4;
        for (let ring = 4; ring >= 0; ring--) {
            context.beginPath();
            context.ellipse(x, y, radius * (1 + ring * 0.9) * 1.8, radius * (1 + ring * 0.5), 0, 0, Math.PI * 2);
            context.fillStyle = ring === 0 ? 'rgba(92, 56, 26, 0.85)' : `rgba(120, 78, 40, ${0.10 + 0.04 * (4 - ring)})`;
            context.fill();
        }
    }
    // Darker board edges.
    const edge = context.createLinearGradient(0, 0, 0, size);
    edge.addColorStop(0, 'rgba(70, 42, 18, 0.55)');
    edge.addColorStop(0.05, 'rgba(70, 42, 18, 0)');
    edge.addColorStop(0.95, 'rgba(70, 42, 18, 0)');
    edge.addColorStop(1, 'rgba(70, 42, 18, 0.55)');
    context.fillStyle = edge;
    context.fillRect(0, 0, size, size);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    return texture;
}

function createShadowTexture() {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');
    const gradient = context.createRadialGradient(size / 2, size / 2, size * 0.1, size / 2, size / 2, size / 2);
    gradient.addColorStop(0, 'rgba(60, 38, 20, 0.55)');
    gradient.addColorStop(0.6, 'rgba(60, 38, 20, 0.25)');
    gradient.addColorStop(1, 'rgba(60, 38, 20, 0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
}

// ---------------------------------------------------------------- merged geometry
// Face table: normal axis, sign, and in-plane axes (b, c) with b x c = normal,
// so the corners (b-,c-) (b+,c-) (b+,c+) (b-,c+) wind counter-clockwise.
const FACES = [
    [0, 1, 1, 2], [0, -1, 2, 1],
    [1, 1, 2, 0], [1, -1, 0, 2],
    [2, 1, 0, 1], [2, -1, 1, 0]
];
const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];

// All boxes in one BufferGeometry (BufferGeometryUtils is not vendored).
function buildWoodGeometry(parts) {
    const vertexCount = parts.length * 24;
    const positions = new Float32Array(vertexCount * 3);
    const normals = new Float32Array(vertexCount * 3);
    const uvs = new Float32Array(vertexCount * 2);
    const colors = new Float32Array(vertexCount * 3);
    const indices = new Uint32Array(parts.length * 36);
    let vertex = 0;
    let index = 0;

    parts.forEach(part => {
        const random = seededRandom(hashString(part.id));
        const tint = 0.92 + random() * 0.16;
        const warmth = (random() - 0.5) * 0.06;
        const uOffset = random();
        const kindShade = KIND_SHADE[part.kind] || 1;
        const half = part.size.map(value => value / 2);
        const grain = part.grain;

        FACES.forEach(([normalAxis, sign, b, c]) => {
            const endGrain = normalAxis === grain;
            const shade = tint * kindShade * (endGrain ? END_GRAIN_SHADE : 1);
            const red = shade * (1 + warmth);
            const green = shade;
            const blue = shade * (1 - warmth);
            const base = vertex;
            CORNERS.forEach(([cb, cc]) => {
                const point = [0, 0, 0];
                point[normalAxis] = sign * half[normalAxis];
                point[b] = cb * half[b];
                point[c] = cc * half[c];
                positions[vertex * 3] = part.position[0] + point[0];
                positions[vertex * 3 + 1] = part.position[1] + point[1];
                positions[vertex * 3 + 2] = part.position[2] + point[2];
                normals[vertex * 3 + normalAxis] = sign;

                let u;
                let v;
                if (endGrain) {
                    u = uOffset + (cb + 1) * 0.04;
                    v = (cc + 1) / 2;
                } else {
                    const along = grain === b ? cb : cc;
                    const across = grain === b ? cc : cb;
                    u = uOffset + (part.position[grain] + along * half[grain]) / GRAIN_REPEAT;
                    v = (across + 1) / 2;
                }
                uvs[vertex * 2] = u;
                uvs[vertex * 2 + 1] = v;
                colors[vertex * 3] = red;
                colors[vertex * 3 + 1] = green;
                colors[vertex * 3 + 2] = blue;
                vertex++;
            });
            indices.set([base, base + 1, base + 2, base, base + 2, base + 3], index);
            index += 6;
        });
    });

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.computeBoundingSphere();
    return geometry;
}

// ---------------------------------------------------------------- controller
class SceneController {
    constructor() {
        this.renderer = new THREE.WebGLRenderer({ antialias: true });
        this.canvas = this.renderer.domElement;
        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(BACKGROUND);
        this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);

        const hemisphere = new THREE.HemisphereLight(0xfff4e0, 0x6b4a2a, 2.4);
        const sun = new THREE.DirectionalLight(0xffe7c4, 2.6);
        sun.position.set(0.55, 1, 0.8);
        this.scene.add(hemisphere, sun);

        this.woodTexture = createWoodTexture();
        this.woodTexture.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
        this.woodMaterial = new THREE.MeshLambertMaterial({ map: this.woodTexture, vertexColors: true });
        this.woodMesh = null;

        this.shadowTexture = createShadowTexture();
        this.shadow = new THREE.Mesh(
            new THREE.PlaneGeometry(1, 1),
            new THREE.MeshBasicMaterial({ map: this.shadowTexture, transparent: true, depthWrite: false })
        );
        this.shadow.rotation.x = -Math.PI / 2;
        this.shadow.visible = false;
        this.scene.add(this.shadow);

        this.controls = new THREE.OrbitControls(this.camera, this.canvas);
        this.controls.enableDamping = true;
        this.controls.dampingFactor = 0.25;
        this.controls.enablePan = false;
        this.controls.minDistance = 10;
        this.controls.maxDistance = 500;
        this.controls.addEventListener('change', () => {
            this.needsRender = true;
            this.invalidate();
        });
        // Only step the controls while the user is (or was just) moving the view.
        // The vendored wrapper does not emit 'start' for mouse drags, so pointer
        // and wheel events on the canvas are watched directly.
        this.onInteractionStart = () => {
            this.controlsActive = true;
            this.interacting = true;
            this.invalidate();
        };
        this.onInteractionEnd = () => {
            this.interacting = false;
            this.invalidate();
        };
        this.onWheel = () => {
            this.controlsActive = true;
            this.invalidate();
        };
        this.canvas.addEventListener('pointerdown', this.onInteractionStart);
        this.canvas.addEventListener('wheel', this.onWheel, { passive: true });
        window.addEventListener('pointerup', this.onInteractionEnd);
        window.addEventListener('pointercancel', this.onInteractionEnd);

        this.resizeObserver = new ResizeObserver(() => {
            if (this.applySize()) this.renderNow();
        });
        this.onContextLost = event => {
            event.preventDefault();
            this.contextLost = true;
            this.cancelFrame();
        };
        this.onContextRestored = () => {
            this.contextLost = false;
            this.key = null;                  // re-upload geometry
            this.pendingProps = this.pendingProps || this.lastProps;
            this.needsRender = true;
            this.invalidate();
        };
        this.canvas.addEventListener('webglcontextlost', this.onContextLost);
        this.canvas.addEventListener('webglcontextrestored', this.onContextRestored);

        this.container = null;
        this.size = { width: 0, height: 0, pixelRatio: 0 };
        this.model = null;
        this.key = null;
        this.anchor = null;                   // radius/centre the camera was last fitted to
        this.fitDistance = 0;
        this.pendingProps = null;
        this.lastProps = null;
        this.needsRender = false;
        this.raf = 0;
        this.lastTick = 0;
        this.controlsActive = false;
        this.interacting = false;
        this.contextLost = false;
        this.disposed = false;
        this.debug = { supportCounts: {}, supportCrossSections: {} };
        this.stats = { builds: 0, frames: 0, canvasResizes: 0, syncRenders: 0 };
    }

    // Called after every app render with the (persistent) container element.
    attach(container) {
        if (!container || this.disposed) return;
        let reattached = false;
        if (this.canvas.parentNode !== container) {
            container.appendChild(this.canvas);
            reattached = true;
        }
        if (this.container !== container) {
            this.resizeObserver.disconnect();
            this.container = container;
            this.resizeObserver.observe(container);
        }
        const resized = this.applySize();
        if ((reattached || resized) && this.model) {
            this.stats.syncRenders++;
            this.renderNow();
        }
    }

    // Resize the drawing buffer only when the CSS size or capped DPR changed.
    // (Setting canvas.width clears the buffer, which is what caused flicker.)
    applySize() {
        if (!this.container || this.disposed) return false;
        const width = this.container.clientWidth;
        const height = this.container.clientHeight;
        if (!width || !height) return false;
        const pixelRatio = capPixelRatio();
        const size = this.size;
        if (size.width === width && size.height === height && size.pixelRatio === pixelRatio) return false;
        // r160 setPixelRatio() calls setSize() itself, so only call it when it changes.
        if (size.pixelRatio !== pixelRatio) this.renderer.setPixelRatio(pixelRatio);
        this.renderer.setSize(width, height, false);
        this.size = { width, height, pixelRatio };
        this.stats.canvasResizes++;
        this.camera.aspect = width / height;
        this.camera.updateProjectionMatrix();
        return true;
    }

    update(props) {
        if (this.disposed) return;
        this.pendingProps = props;
        this.lastProps = props;
        if (!this.model) {
            // First build is synchronous so the first paint already shows the box.
            this.flush();
            this.renderNow();
            return;
        }
        this.invalidate();
    }

    // Build the pending model now (used by rAF ticks and by debug snapshots).
    flush() {
        const props = this.pendingProps;
        if (!props) return;
        this.pendingProps = null;
        let model;
        try {
            model = window.AppPreviewModel.buildModel(props);
        } catch (error) {
            console.warn('3D preview: could not build the model; keeping the last good one', error);
            return;
        }
        this.debug = model.debug;
        if (model.key === this.key) return;
        this.key = model.key;
        const firstBuild = !this.model;
        this.model = model;
        this.rebuildGeometry(model);
        this.applyCameraPolicy(model, firstBuild);
        this.stats.builds++;
        this.needsRender = true;
        this.invalidate();
    }

    rebuildGeometry(model) {
        if (this.woodMesh) {
            this.scene.remove(this.woodMesh);
            this.woodMesh.geometry.dispose();
            this.woodMesh = null;
        }
        if (model.parts.length) {
            this.woodMesh = new THREE.Mesh(buildWoodGeometry(model.parts), this.woodMaterial);
            this.scene.add(this.woodMesh);
        }
        const { min, max } = model.bbox;
        this.shadow.visible = model.parts.length > 0;
        this.shadow.scale.set((max[0] - min[0]) * 1.45 + 2, (max[2] - min[2]) * 1.45 + 2, 1);
        this.shadow.position.set((min[0] + max[0]) / 2, min[1] + 0.02, (min[2] + max[2]) / 2);
    }

    // Distance at which the bounding sphere fits the narrower field of view.
    computeFitDistance(radius) {
        const verticalFov = THREE.MathUtils.degToRad(this.camera.fov);
        const aspect = this.camera.aspect > 0 ? this.camera.aspect : 1;
        const horizontalFov = 2 * Math.atan(Math.tan(verticalFov / 2) * aspect);
        const distance = (radius / Math.sin(Math.min(verticalFov, horizontalFov) / 2)) * 1.04;
        return Number.isFinite(distance) && distance > 0 ? distance : 50;
    }

    updateCameraLimits(radius) {
        this.fitDistance = this.computeFitDistance(radius);
        this.controls.minDistance = Math.max(1, this.fitDistance * 0.3);
        this.controls.maxDistance = Math.max(20, this.fitDistance * 4);
        this.camera.near = Math.max(0.05, this.fitDistance / 200);
        this.camera.far = Math.max(1000, this.fitDistance * 10 + radius * 4);
        this.camera.updateProjectionMatrix();
    }

    // Fit only on first build and Reset. Otherwise keep the user's viewing angles;
    // small size changes leave the camera untouched, larger ones scale the
    // distance by the size ratio and follow the box centre.
    applyCameraPolicy(model, fit) {
        const radius = model.bbox.radius;
        const center = new THREE.Vector3().fromArray(model.bbox.center);
        if (fit || !this.anchor) {
            this.fitCamera(model);
            return;
        }
        const ratio = radius / this.anchor.radius;
        const shift = center.clone().sub(this.anchor.center);
        this.updateCameraLimits(radius);
        if (Math.abs(ratio - 1) <= SETTLE_RATIO && shift.length() <= this.anchor.radius * SETTLE_RATIO) {
            return;
        }
        const offset = this.camera.position.clone().sub(this.controls.target);
        let distance = offset.length() * (Number.isFinite(ratio) && ratio > 0 ? ratio : 1);
        distance = Math.min(this.controls.maxDistance, Math.max(this.controls.minDistance, distance));
        if (!(offset.lengthSq() > 0)) offset.fromArray(FIT_DIRECTION);
        offset.setLength(distance);
        this.controls.target.add(shift);
        this.camera.position.copy(this.controls.target).add(offset);
        this.anchor = { radius, center };
        this.controls.update();
    }

    fitCamera(model) {
        const radius = model.bbox.radius;
        const center = new THREE.Vector3().fromArray(model.bbox.center);
        this.updateCameraLimits(radius);
        const offset = new THREE.Vector3().fromArray(FIT_DIRECTION).setLength(this.fitDistance);
        this.controls.target.copy(center);
        this.camera.position.copy(center).add(offset);
        this.camera.lookAt(center);
        this.anchor = { radius, center };
        this.controls.update();
        this.needsRender = true;
        this.invalidate();
    }

    resetView() {
        if (this.disposed) return;
        if (this.pendingProps && !this.renderPending()) this.flush();
        if (this.model) this.fitCamera(this.model);
    }

    renderPending() {
        return typeof React.hasPendingRender === 'function' && React.hasPendingRender();
    }

    invalidate() {
        if (this.raf || this.disposed || this.contextLost) return;
        this.raf = requestAnimationFrame(() => this.tick());
    }

    cancelFrame() {
        if (this.raf) cancelAnimationFrame(this.raf);
        this.raf = 0;
    }

    tick() {
        this.raf = 0;
        if (this.disposed || this.contextLost) return;
        try {
            if (this.pendingProps) {
                // Build from settled state: the app may still be applying the
                // adaptive recalculation that follows a dimension edit.
                if (this.renderPending()) this.invalidate();
                else this.flush();
            }
            // controls.update() returns true (and emits 'change', which queues the
            // next frame) while damping is still moving the camera. Damping is
            // stepped at a 60 fps rate so it settles in the same time on slow phones.
            const now = performance.now();
            // A long gap means the loop was idle, not that frames were slow.
            const sinceLast = this.lastTick ? now - this.lastTick : 16.7;
            const elapsed = sinceLast > 250 ? 16.7 : sinceLast;
            this.lastTick = now;
            const steps = Math.max(1, Math.min(15, Math.round(elapsed / 16.7)));
            let moved = false;
            if (this.controlsActive) {
                for (let step = 0; step < steps; step++) {
                    if (this.controls.update()) moved = true;
                    else break;
                }
                if (!moved && !this.interacting) {
                    // Settled: drain the leftover damping now, so a later
                    // controls.update() cannot nudge the camera after an edit.
                    for (let drain = 0; drain < 80; drain++) this.controls.update();
                    this.controlsActive = false;
                    this.needsRender = true;
                }
            }
            if (moved || this.needsRender) this.renderNow();
        } catch (error) {
            console.warn('3D preview: frame failed', error);
        }
    }

    renderNow() {
        if (this.disposed || this.contextLost || !this.container) return;
        this.needsRender = false;
        this.stats.frames++;
        this.renderer.render(this.scene, this.camera);
    }

    getDebugSnapshot() {
        if (this.pendingProps && !this.renderPending()) this.flush();
        const vector = value => ({
            x: Number(value.x.toFixed(6)),
            y: Number(value.y.toFixed(6)),
            z: Number(value.z.toFixed(6))
        });
        return {
            ...this.debug,
            view: {
                cameraPosition: vector(this.camera.position),
                target: vector(this.controls.target),
                distance: Number(this.camera.position.distanceTo(this.controls.target).toFixed(6)),
                aspect: Number(this.camera.aspect.toFixed(6)),
                viewport: {
                    width: this.canvas.clientWidth,
                    height: this.canvas.clientHeight
                }
            },
            stats: { ...this.stats, parts: this.model ? this.model.parts.length : 0 }
        };
    }

    dispose() {
        if (this.disposed) return;
        this.disposed = true;
        this.cancelFrame();
        this.resizeObserver.disconnect();
        this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
        this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
        this.canvas.removeEventListener('pointerdown', this.onInteractionStart);
        this.canvas.removeEventListener('wheel', this.onWheel);
        window.removeEventListener('pointerup', this.onInteractionEnd);
        window.removeEventListener('pointercancel', this.onInteractionEnd);
        if (this.woodMesh) this.woodMesh.geometry.dispose();
        this.shadow.geometry.dispose();
        this.shadow.material.dispose();
        this.woodMaterial.dispose();
        this.woodTexture.dispose();
        this.shadowTexture.dispose();
        this.controls.dispose();
        this.renderer.dispose();
        if (this.canvas.parentNode) this.canvas.parentNode.removeChild(this.canvas);
    }
}

// ---------------------------------------------------------------- module state
let controller = null;
let sceneFailed = false;      // cached: do not retry WebGL creation on every render
let lastProps = null;

const getController = () => {
    if (sceneFailed) return null;
    if (!controller) {
        if (!previewDependenciesReady()) throw new Error('3D preview dependencies are not loaded');
        controller = new SceneController();
    }
    return controller;
};
const findContainer = () => document.getElementById('three-scene-container');

// bfcache: release WebGL on pagehide; rebuild if the page is restored.
window.addEventListener('pagehide', () => {
    if (controller) controller.dispose();
    controller = null;
});
window.addEventListener('pageshow', event => {
    if (!event.persisted || sceneFailed || !lastProps) return;
    try {
        const restored = getController();
        if (restored) {
            restored.attach(findContainer());
            restored.update(lastProps);
        }
    } catch (error) {
        sceneFailed = true;
        console.warn('3D preview is unavailable', error);
    }
});

const ThreeScene = props => {
    const containerRef = useRef(null);
    const [unavailable, setUnavailable] = useState(sceneFailed);
    const fail = error => {
        console.warn('3D preview is unavailable', error);
        sceneFailed = true;
        setUnavailable(true);
    };

    // Runs after every app render: keeps the persistent canvas in the container
    // and redraws synchronously (before paint) if it had to be re-appended.
    useEffect(() => {
        if (unavailable || sceneFailed) return;
        try {
            const scene = getController();
            if (scene) scene.attach(containerRef.current || findContainer());
        } catch (error) {
            fail(error);
        }
    });

    useEffect(() => {
        if (unavailable || sceneFailed) return;
        lastProps = props;
        try {
            const scene = getController();
            if (scene) scene.update(props);
        } catch (error) {
            fail(error);
        }
    }, [props.dims, props.boxType, props.crateType, props.mainRows, props.supps, props.runnerConfig, props.crateSettings]);

    if (unavailable || sceneFailed) return React.createElement('p', { className: 'three-scene-unavailable', role: 'alert' }, '3D preview is unavailable on this device. Your calculation is still available below.');
    return React.createElement('div', { id: 'three-scene-container', ref: containerRef, className: 'three-scene-container' });
};

const resetThreeSceneView = () => { if (controller) controller.resetView(); };
const getSceneDebugSnapshot = () => controller ? controller.getDebugSnapshot() : null;
window.AppThreeScene = { ThreeScene, resetThreeSceneView, getSceneDebugSnapshot };
})();
}
