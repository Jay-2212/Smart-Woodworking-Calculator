import { expect, test } from '@playwright/test';

// Totals shown to the user; typing must end in exactly the same numbers as fill().
const readTotals = page => page.evaluate(() => Object.fromEntries(
  ['grand-total-cost', 'grand-total-cft', 'board-total', 'supports-total', 'quote-result-summary']
    .map(id => [id, document.querySelector(`[data-testid="${id}"]`)?.textContent.trim()])
));

const settle = async page => {
  let previous = null;
  for (let attempt = 0; attempt < 40; attempt++) {
    await page.waitForTimeout(40);
    const current = await page.evaluate(() => document.getElementById('root').innerText);
    if (current === previous) return;
    previous = current;
  }
};

const totalsAfterFill = async (browser, label, value) => {
  const page = await browser.newPage();
  await page.goto('/');
  await page.getByLabel(label, { exact: true }).fill(value);
  await settle(page);
  const totals = await readTotals(page);
  await page.close();
  return totals;
};

// ------------------------------------------------------------------ typing
const TYPING_FIELDS = [
  'Internal length, inches',
  'Rate, rupees per CFT',
  'Sides length, inches',
  'Side Supports quantity'
];

for (const label of TYPING_FIELDS) {
  test(`real keystrokes keep focus and match fill() in "${label}"`, async ({ page, browser }) => {
    await page.goto('/');
    const input = page.getByLabel(label, { exact: true });

    for (const text of ['20.5', '125']) {
      await input.fill('');
      await settle(page);
      for (const character of text) {
        await input.press(character);
        await settle(page);
        await expect(input).toBeFocused();
      }
      await expect(input).toHaveValue(text);
      expect(await readTotals(page)).toEqual(await totalsAfterFill(browser, label, text));
    }

    // Backspace to empty, one key at a time.
    for (let index = 0; index < 3; index++) {
      await input.press('Backspace');
      await settle(page);
      await expect(input).toBeFocused();
    }
    await expect(input).toHaveValue('');
    await expect(page.getByTestId('quote-incomplete')).toBeVisible();
    expect(await readTotals(page)).toEqual(await totalsAfterFill(browser, label, ''));
  });
}

test('typing a trailing zero decimal keeps what the user typed', async ({ page }) => {
  await page.goto('/');
  const rate = page.getByLabel('Rate, rupees per CFT', { exact: true });
  await rate.fill('');
  await rate.pressSequentially('12.50', { delay: 30 });
  await settle(page);
  await expect(rate).toHaveValue('12.50');
  await expect(rate).toBeFocused();
});

// ------------------------------------------------------------------ preview stability
test.describe('3D preview stability', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.__canvasWidthSets = 0;
      const descriptor = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'width');
      Object.defineProperty(HTMLCanvasElement.prototype, 'width', {
        configurable: true,
        get() { return descriptor.get.call(this); },
        set(value) {
          if (this.__webgl) window.__canvasWidthSets++;
          descriptor.set.call(this, value);
        }
      });
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        if (/webgl/.test(type)) this.__webgl = true;
        return getContext.call(this, type, ...args);
      };
    });
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.goto('/');
    await expect(page.locator('#three-scene-container canvas')).toHaveCount(1);
    await settle(page);
  });

  const snapshot = page => page.evaluate(() => window.AppThreeScene.getSceneDebugSnapshot());
  const angles = view => {
    const dx = view.cameraPosition.x - view.target.x;
    const dy = view.cameraPosition.y - view.target.y;
    const dz = view.cameraPosition.z - view.target.z;
    return { azimuth: Math.atan2(dx, dz), polar: Math.acos(dy / Math.hypot(dx, dy, dz)) };
  };

  test('keeps the same canvas and never resets its buffer on rate and dimension edits', async ({ page }) => {
    await page.evaluate(() => { document.querySelector('#three-scene-container canvas').__marker = 'original'; });
    const widthSetsBefore = await page.evaluate(() => window.__canvasWidthSets);

    await page.getByLabel('Rate, rupees per CFT', { exact: true }).fill('700');
    await settle(page);
    const length = page.getByLabel('Internal length, inches', { exact: true });
    await length.fill('');
    await length.pressSequentially('48', { delay: 30 });
    await settle(page);
    await page.getByLabel('Internal height, inches', { exact: true }).fill('24');
    await settle(page);
    await page.getByRole('button', { name: 'Crate' }).click();
    await settle(page);

    expect(await page.evaluate(() => document.querySelector('#three-scene-container canvas').__marker)).toBe('original');
    await expect(page.locator('canvas')).toHaveCount(1);
    expect(await page.evaluate(() => window.__canvasWidthSets)).toBe(widthSetsBefore);
  });

  test('a rate edit does not rebuild the model; a dimension edit rebuilds once', async ({ page }) => {
    const before = (await snapshot(page)).stats.builds;
    await page.getByLabel('Rate, rupees per CFT', { exact: true }).fill('700');
    await settle(page);
    expect((await snapshot(page)).stats.builds).toBe(before);
    await page.getByLabel('Internal width, inches', { exact: true }).fill('24');
    await settle(page);
    await page.waitForTimeout(100);
    expect((await snapshot(page)).stats.builds).toBe(before + 1);
  });

  test('keeps the rotated camera after rate and dimension edits; Reset restores the initial fit', async ({ page }) => {
    const initial = (await snapshot(page)).view;
    const canvas = page.locator('#three-scene-container canvas');
    await canvas.scrollIntoViewIfNeeded();
    const box = await canvas.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    for (let step = 1; step <= 8; step++) {
      await page.mouse.move(box.x + box.width / 2 + step * 12, box.y + box.height / 2 + step * 4);
      await page.waitForTimeout(20);
    }
    await page.mouse.up();
    await page.waitForTimeout(1200);
    const rotated = (await snapshot(page)).view;
    expect(rotated.cameraPosition).not.toEqual(initial.cameraPosition);

    await page.getByLabel('Rate, rupees per CFT', { exact: true }).fill('650');
    await settle(page);
    expect((await snapshot(page)).view.cameraPosition).toEqual(rotated.cameraPosition);

    await page.getByLabel('Internal height, inches', { exact: true }).fill('21');
    await settle(page);
    await page.waitForTimeout(200);
    expect((await snapshot(page)).view.cameraPosition).toEqual(rotated.cameraPosition);

    // A large change rescales distance but keeps the viewing angles.
    await page.getByLabel('Internal length, inches', { exact: true }).fill('90');
    await settle(page);
    await page.waitForTimeout(200);
    const grown = (await snapshot(page)).view;
    expect(angles(grown).azimuth).toBeCloseTo(angles(rotated).azimuth, 6);
    expect(angles(grown).polar).toBeCloseTo(angles(rotated).polar, 6);
    expect(Number.isFinite(grown.distance)).toBe(true);

    await page.getByLabel('Internal length, inches', { exact: true }).fill('40');
    await page.getByLabel('Internal height, inches', { exact: true }).fill('20');
    await settle(page);
    await page.getByRole('button', { name: 'Reset 3D view' }).click();
    await expect.poll(async () => (await snapshot(page)).view.distance).toBeCloseTo(initial.distance, 2);
  });

  test('renders on demand and stops when idle', async ({ page }) => {
    await page.waitForTimeout(500);
    const before = (await snapshot(page)).stats.frames;
    await page.waitForTimeout(1500);
    expect((await snapshot(page)).stats.frames).toBe(before);
  });
});

// ------------------------------------------------------------------ failure isolation
const assertCalculatorWorks = async page => {
  await expect(page.getByTestId('grand-total-cost')).toContainText('2,309');
  await page.getByLabel('Internal length, inches', { exact: true }).fill('48');
  await expect(page.getByTestId('grand-total-cost')).not.toContainText('2,309');
  await page.getByLabel('Internal length, inches', { exact: true }).fill('40');
  await expect(page.getByTestId('grand-total-cost')).toContainText('2,309');
};

for (const [name, pattern, action] of [
  ['js/three-scene.js returns 404', '**/js/three-scene.js*', route => route.fulfill({ status: 404, body: 'not found' })],
  ['libs/three.min.js fails to load', '**/libs/three.min.js*', route => route.abort()],
  ['js/preview-model.js returns 404', '**/js/preview-model.js*', route => route.fulfill({ status: 404, body: 'not found' })]
]) {
  test(`the calculator keeps working when ${name}`, async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.route(pattern, action);
    await page.goto('/');
    await assertCalculatorWorks(page);
    await page.getByRole('button', { name: 'Crate' }).click();
    await expect(page.getByTestId('grand-total-cost')).toBeVisible();
    expect(pageErrors).toEqual([]);
  });
}

test('the preview shows the unavailable message when its model script is missing', async ({ page }) => {
  await page.route('**/js/preview-model.js*', route => route.fulfill({ status: 404, body: 'not found' }));
  await page.goto('/');
  await expect(page.getByRole('alert')).toHaveText('3D preview is unavailable on this device. Your calculation is still available below.');
});

// ------------------------------------------------------------------ preview model (pure)
test('preview model never throws or produces NaN for blank, zero, negative or huge values', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(() => {
    const { buildModel, layoutSlats } = window.AppPreviewModel;
    const base = () => ({
      boxType: 'simple', crateType: 'simple', runnerConfig: { bottomDir: 'width', sideDir: 'vertical' }, crateSettings: { plank: 4, gap: 4 },
      mainRows: { top: { l: 44, w: 22, t: 1, qty: 2 }, bottom: { l: 44, w: 22, t: 1, qty: 2 }, sides: { l: 44, w: 20, t: 1, qty: 2 }, kara: { l: 20, w: 20, t: 1, qty: 2 } },
      supps: { bottom: { size: '4x2', dim: 22, count: 2 }, sides: { size: '3x1', dim: 26, count: 4 }, top: { size: '3x1', dim: 22, count: 2 }, karaHorz: { size: '3x1', dim: 20, count: 4 }, karaVert: { size: '3x1', dim: 14, count: 4 } }
    });
    const failures = [];
    const types = [['simple', 'simple'], ['bottom', 'simple'], ['crate', 'simple'], ['crate', 'bottom']];
    for (const value of ['', 0, -5, 'abc', null, undefined, 1e6, Infinity, NaN, 0.01]) {
      for (const [boxType, crateType] of types) {
        const props = base();
        props.boxType = boxType;
        props.crateType = crateType;
        props.crateSettings = { plank: value, gap: value };
        ['top', 'bottom', 'sides', 'kara'].forEach(key => { props.mainRows[key].l = value; props.mainRows[key].w = value; props.mainRows[key].t = value; });
        ['bottom', 'sides', 'top', 'karaHorz', 'karaVert'].forEach(key => { props.supps[key].dim = value; props.supps[key].count = value; });
        try {
          const model = buildModel(props);
          const numbers = model.parts.flatMap(part => [...part.size, ...part.position]).concat(model.bbox.radius, ...model.bbox.center);
          if (!numbers.every(Number.isFinite)) failures.push(`${String(value)} ${boxType}/${crateType}: non-finite geometry`);
          if (model.parts.some(part => part.size.some(size => size <= 0))) failures.push(`${String(value)} ${boxType}/${crateType}: empty part`);
        } catch (error) {
          failures.push(`${String(value)} ${boxType}/${crateType}: threw ${error.message}`);
        }
      }
    }
    const props = base();
    props.supps.sides.count = 100000;
    const started = performance.now();
    const big = buildModel(props);
    return {
      failures,
      bigCount: big.debug.supportCounts.sides,
      bigParts: big.parts.length,
      bigMs: performance.now() - started,
      slats: [layoutSlats(20, 4, 4), layoutSlats(8, 6, 1), layoutSlats(20, 0, 4), layoutSlats(20, 4, 0), layoutSlats(20, 4, -1), layoutSlats(1000, 1, 0.5)]
    };
  });
  expect(result.failures).toEqual([]);
  expect(result.bigCount).toBe(100000);
  expect(result.bigParts).toBeLessThan(400);
  expect(result.bigMs).toBeLessThan(1000);
  expect(result.slats[0]).toEqual({ width: 4, offsets: [-8, 0, 8] });
  expect(result.slats[1]).toEqual({ width: 3.5, offsets: [-2.25, 2.25] });
  expect(result.slats.slice(2)).toEqual([null, null, null, null]);
});

test('crate slats follow the plank and gap settings and the drawn walls change with them', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Crate' }).click();
  await settle(page);
  const partsWith = async () => page.evaluate(() => window.AppThreeScene.getSceneDebugSnapshot().stats.parts);
  const slatted = await partsWith();
  await page.getByLabel('Crate gap size, inches', { exact: true }).fill('0');
  await page.getByLabel('Crate plank width, inches', { exact: true }).focus();
  await settle(page);
  // Gap 0 is priced as solid walls, so the preview draws solid planked walls.
  expect(await partsWith()).not.toBe(slatted);
  await expect(page.getByTestId('grand-total-cost')).toBeVisible();
});
