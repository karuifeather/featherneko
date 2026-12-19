import {
  createHeroScrollGate,
  HERO_GATE_POST_DRAG_GRACE_MS,
} from '@/components/hero-scroll-gate';

function setup() {
  let t = 1000;
  const gate = createHeroScrollGate(() => t);
  return { gate, advance: (ms: number) => (t += ms) };
}

describe('hero scroll gate', () => {
  it('ignores an unrequested scroll down before any drag, then follows it back to 0', () => {
    const { gate } = setup();
    expect(gate.accept(120)).toBeNull();
    expect(gate.accept(238)).toBeNull();
    expect(gate.accept(90)).toBeNull(); // still above the last accepted offset (0)
    expect(gate.accept(0)).toBe(0);
  });

  it('always accepts offsets at the top (negative clamps to 0)', () => {
    const { gate } = setup();
    expect(gate.accept(0.5)).toBe(0.5);
    expect(gate.accept(-12)).toBe(0);
  });

  it('follows every offset while the user drags and during the fling after it', () => {
    const { gate, advance } = setup();
    gate.onDragBegin();
    expect(gate.accept(40)).toBe(40);
    expect(gate.accept(200)).toBe(200);
    gate.onDragEnd();
    advance(30);
    expect(gate.accept(230)).toBe(230); // grace window before momentum begins
    gate.onMomentumBegin();
    advance(1000);
    expect(gate.accept(600)).toBe(600);
    expect(gate.accept(300)).toBe(300);
    gate.onMomentumEnd();
  });

  it('after the user settles, ignores programmatic increases but accepts clamping decreases', () => {
    const { gate, advance } = setup();
    gate.onDragBegin();
    gate.accept(500);
    gate.onDragEnd();
    advance(HERO_GATE_POST_DRAG_GRACE_MS + 1);
    expect(gate.accept(740)).toBeNull();
    expect(gate.accept(320)).toBe(320);
    expect(gate.accept(0)).toBe(0);
  });

  it('does not treat momentum without a drag as user input', () => {
    const { gate } = setup();
    gate.onMomentumBegin();
    expect(gate.accept(150)).toBeNull();
    gate.onMomentumEnd();
  });

  it('reset closes the gate again (tab swap / list remount)', () => {
    const { gate } = setup();
    gate.onDragBegin();
    expect(gate.accept(300)).toBe(300);
    gate.reset();
    expect(gate.accept(238)).toBeNull();
    gate.onMomentumBegin();
    expect(gate.accept(100)).toBeNull();
    gate.onDragBegin();
    expect(gate.accept(100)).toBe(100);
  });
});
