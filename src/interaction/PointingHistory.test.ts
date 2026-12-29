import {Mesh, Object3D, Vector3} from 'three';
import {describe, expect, it} from 'vitest';

import {PointingHistory} from './PointingHistory';

describe('PointingHistory', () => {
  const lamp = new Object3D();
  const table = new Object3D();
  const plant = new Object3D();

  it('recovers both references after the ray has moved on', () => {
    const history = new PointingHistory();
    const point = new Vector3();
    for (let t = 0; t <= 2400; t += 20) {
      const object = t < 500 ? lamp : t < 1000 ? table : plant;
      history.record(t, {object, point: point.set(t / 1000, 0, 0)});
    }
    expect(history.resolve(100, 400)).toMatchObject({
      status: 'match',
      object: lamp,
    });
    const there = history.resolve(600, 900);
    expect(there).toMatchObject({status: 'match', object: table});
    if (there.status !== 'match') throw new Error('Missing table hit');
    expect([0.74, 0.76]).toContain(there.point.x);
    const original = there.point.clone();
    there.point.setScalar(0);
    expect(history.resolve(600, 900)).toMatchObject({point: original});
  });

  it('clips samples at cue boundaries and never extrapolates the last hit', () => {
    const history = new PointingHistory();
    const point = new Vector3();
    history.record(0, {object: lamp, point});
    history.record(100, {object: table, point});
    history.record(200, {object: plant, point});
    expect(history.resolve(50, 200)).toMatchObject({
      status: 'match',
      object: table,
    });
    expect(history.resolve(49, 200).status).toBe('ambiguous');
    expect(history.resolve(200, 250).status).toBe('missing');
  });

  it('weighs time rather than frames and declines a split decision', () => {
    const history = new PointingHistory();
    const point = new Vector3();
    for (let t = 0; t < 100; t += 5) history.record(t, {object: lamp, point});
    for (let t = 100; t <= 400; t += 50)
      history.record(t, {object: table, point});
    expect(history.resolve(0, 400)).toMatchObject({
      status: 'match',
      object: table,
    });
    expect(history.resolve(0, 200).status).toBe('ambiguous');
  });

  it('counts hits on sibling meshes separately even with a common parent', () => {
    const history = new PointingHistory();
    const shade = new Mesh();
    const base = new Mesh();
    new Object3D().add(shade, base);
    const point = new Vector3();
    history.record(0, {object: shade, point});
    history.record(100, {object: base, point});
    history.record(200, null);
    expect(history.resolve(0, 200).status).toBe('ambiguous');
  });

  it('does not invent a target during misses, tracking gaps or after a reset', () => {
    const history = new PointingHistory();
    const hit = {object: lamp, point: new Vector3()};
    history.record(0, hit);
    history.record(20, null);
    history.record(100, hit);
    history.record(800, hit);
    expect(history.resolve(0, 100).status).toBe('missing');
    expect(history.resolve(100, 800).status).toBe('missing');
    history.record(850, hit);
    history.clear();
    expect(history.resolve(800, 850).status).toBe('missing');
  });

  it('keeps the observed part of a hit that crosses the history cutoff', () => {
    const history = new PointingHistory();
    history.record(0, {object: lamp, point: new Vector3()});
    history.record(100, null);
    history.record(10_050, null);
    expect(history.resolve(0, 50).status).toBe('missing');
    expect(history.resolve(50, 100)).toMatchObject({
      status: 'match',
      object: lamp,
    });
  });

  it('expires old references and rejects invalid clock values', () => {
    const history = new PointingHistory();
    const hit = {object: lamp, point: new Vector3()};
    history.record(0, hit);
    history.record(50, hit);
    history.record(11_000, null);
    expect(history.resolve(0, 50).status).toBe('missing');
    expect(() => history.record(1000, hit)).toThrow(RangeError);
    expect(() => history.record(NaN, hit)).toThrow(RangeError);
    expect(() => history.resolve(50, 50)).toThrow(RangeError);
  });
});
