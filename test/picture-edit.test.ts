/**
 * A picture cropped, turned and flipped (ADR 0127): the geometry the admin
 * draws with. Each plan is checked by where the original's corners land.
 */
import { describe, expect, test } from 'bun:test';
import {
  canEditPicture,
  clampCrop,
  dragCorner,
  drawPlan,
  fitCrop,
  flipPicture,
  moveCrop,
  type PictureEdit,
  pictureChanged,
  planPoint,
  shapeRatio,
  turnedSize,
  turnPicture,
  UNEDITED,
} from '../src/core/index.ts';

/** Where the original's corners (top-left, top-right, bottom-left) land, rounded. */
const corners = (edit: PictureEdit, w: number, h: number) => {
  const { matrix } = drawPlan(edit, w, h);
  return [planPoint(matrix, 0, 0), planPoint(matrix, w, 0), planPoint(matrix, 0, h)].map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
};

describe('picture edit', () => {
  test('nothing done draws the picture as it is', () => {
    expect(drawPlan(UNEDITED, 400, 300)).toEqual({ width: 400, height: 300, matrix: [1, 0, 0, 1, 0, 0] });
    expect(pictureChanged(UNEDITED, 400, 300)).toBe(false);
    // A crop of the whole picture changes nothing either.
    expect(pictureChanged({ ...UNEDITED, crop: { x: 0, y: 0, width: 400, height: 300 } }, 400, 300)).toBe(false);
  });

  test('a quarter turn clockwise puts the top-left corner at the top-right', () => {
    const edit = turnPicture(UNEDITED, 1, 400, 300);
    expect(edit.turns).toBe(1);
    expect(turnedSize(400, 300, edit.turns)).toEqual({ width: 300, height: 400 });
    const plan = drawPlan(edit, 400, 300);
    expect([plan.width, plan.height]).toEqual([300, 400]);
    expect(corners(edit, 400, 300)).toEqual([{ x: 300, y: 0 }, { x: 300, y: 400 }, { x: 0, y: 0 }]);
    expect(pictureChanged(edit, 400, 300)).toBe(true);
  });

  test('anticlockwise, and four turns come back', () => {
    const left = turnPicture(UNEDITED, -1, 400, 300);
    expect(left.turns).toBe(3);
    expect(corners(left, 400, 300)).toEqual([{ x: 0, y: 400 }, { x: 0, y: 0 }, { x: 300, y: 400 }]);
    let edit = UNEDITED;
    for (let i = 0; i < 4; i++) edit = turnPicture(edit, 1, 400, 300);
    expect(edit.turns).toBe(0);
    expect(pictureChanged(edit, 400, 300)).toBe(false);
  });

  test('a flip mirrors, twice comes back', () => {
    const x = flipPicture(UNEDITED, 'x', 400, 300);
    expect(corners(x, 400, 300)).toEqual([{ x: 400, y: 0 }, { x: 0, y: 0 }, { x: 400, y: 300 }]);
    const y = flipPicture(UNEDITED, 'y', 400, 300);
    expect(corners(y, 400, 300)).toEqual([{ x: 0, y: 300 }, { x: 400, y: 300 }, { x: 0, y: 0 }]);
    expect(pictureChanged(flipPicture(x, 'x', 400, 300), 400, 300)).toBe(false);
  });

  test('a turn of a flipped picture turns what is seen, the way asked', () => {
    // Flipped left to right, then turned clockwise: the seen top-left (the original's top-right) goes to the top-right.
    const edit = turnPicture(flipPicture(UNEDITED, 'x', 400, 300), 1, 400, 300);
    expect(corners(edit, 400, 300)[1]).toEqual({ x: 300, y: 0 });
    expect(corners(edit, 400, 300)[0]).toEqual({ x: 300, y: 400 });
  });

  test('the crop is the canvas, and the original moves under it', () => {
    const edit: PictureEdit = { ...UNEDITED, crop: { x: 100, y: 50, width: 200, height: 100 } };
    const plan = drawPlan(edit, 400, 300);
    expect([plan.width, plan.height]).toEqual([200, 100]);
    expect(planPoint(plan.matrix, 100, 50)).toEqual({ x: 0, y: 0 });
  });

  test('the crop turns and flips with the picture', () => {
    const crop = { x: 0, y: 0, width: 100, height: 50 };
    // The top-left part of a 400×300 picture is at its top-right once turned clockwise.
    expect(turnPicture({ ...UNEDITED, crop }, 1, 400, 300).crop).toEqual({ x: 250, y: 0, width: 50, height: 100 });
    expect(turnPicture({ ...UNEDITED, crop }, -1, 400, 300).crop).toEqual({ x: 0, y: 300, width: 50, height: 100 });
    expect(flipPicture({ ...UNEDITED, crop }, 'x', 400, 300).crop).toEqual({ x: 300, y: 0, width: 100, height: 50 });
    expect(flipPicture({ ...UNEDITED, crop }, 'y', 400, 300).crop).toEqual({ x: 0, y: 250, width: 100, height: 50 });
    // Held to a shape, it is made again the largest of it.
    expect(turnPicture({ ...UNEDITED, crop }, 1, 400, 300, 'square').crop).toEqual({ x: 0, y: 50, width: 300, height: 300 });
  });

  test('the crop and the turn draw the same part', () => {
    // Turned clockwise and cropped to the seen top-left 100×100: that is the original's bottom-left.
    const edit: PictureEdit = { ...UNEDITED, turns: 1, crop: { x: 0, y: 0, width: 100, height: 100 } };
    const plan = drawPlan(edit, 400, 300);
    expect(planPoint(plan.matrix, 0, 300)).toEqual({ x: 0, y: 0 });
    expect(planPoint(plan.matrix, 100, 300)).toEqual({ x: 0, y: 100 });
  });

  test('a large result is made no longer than 2400 on its long side', () => {
    const plan = drawPlan(UNEDITED, 4800, 3600);
    expect([plan.width, plan.height]).toEqual([2400, 1800]);
    expect(planPoint(plan.matrix, 4800, 3600)).toEqual({ x: 2400, y: 1800 });
  });

  test('shapes', () => {
    expect(shapeRatio('free', 400, 300)).toBeNull();
    expect(shapeRatio('original', 400, 300)).toBeCloseTo(4 / 3);
    expect(shapeRatio('16:9', 400, 300)).toBeCloseTo(16 / 9);
    expect(fitCrop(1, 400, 300)).toEqual({ x: 50, y: 0, width: 300, height: 300 });
    expect(fitCrop(16 / 9, 400, 300)).toEqual({ x: 0, y: 38, width: 400, height: 225 });
    expect(fitCrop(3 / 4, 400, 300)).toEqual({ x: 88, y: 0, width: 225, height: 300 });
  });

  test('the crop stays inside the picture and is never too small', () => {
    expect(clampCrop({ x: -20, y: 290, width: 5, height: 900 }, 400, 300)).toEqual({ x: 0, y: 0, width: 16, height: 300 });
    expect(moveCrop({ x: 100, y: 100, width: 200, height: 100 }, 500, -500, 400, 300)).toEqual({ x: 200, y: 0, width: 200, height: 100 });
  });

  test('a corner dragged, free or held to a shape', () => {
    const rect = { x: 100, y: 100, width: 100, height: 100 };
    expect(dragCorner(rect, 'se', 300, 150, 400, 300, null)).toEqual({ x: 100, y: 100, width: 200, height: 50 });
    expect(dragCorner(rect, 'nw', -50, 20, 400, 300, null)).toEqual({ x: 0, y: 20, width: 200, height: 180 });
    // Past the opposite corner, it stops at the smallest crop.
    expect(dragCorner(rect, 'se', 0, 0, 400, 300, null)).toEqual({ x: 100, y: 100, width: 16, height: 16 });
    // Square: the side dragged further leads, and both fit the room left.
    expect(dragCorner(rect, 'se', 400, 150, 400, 300, 1)).toEqual({ x: 100, y: 100, width: 200, height: 200 });
    expect(dragCorner(rect, 'ne', 200, 0, 400, 300, 2)).toEqual({ x: 100, y: 50, width: 300, height: 150 });
  });

  test('which pictures can be edited', () => {
    expect(['a.jpg', 'a.jpeg', 'a.png', 'a.webp', 'a.avif'].every(canEditPicture)).toBe(true);
    // An animated GIF would keep only its first frame.
    expect(canEditPicture('a.gif')).toBe(false);
    expect(canEditPicture('a.pdf')).toBe(false);
  });
});
