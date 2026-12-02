// Keyboard and mouse input, kept apart from the game rules.
// Keys: ArrowUp/W accelerate, ArrowDown/S brake/reverse, ArrowLeft/Right
// steer, Space handbrake drift, R restart, P pause, M mute, Enter confirm.
// Mouse: click positions and clicks, for the car-select cards and buttons.
export const ACTION_CONFIRM = 1;
export const ACTION_PAUSE = 2;
export const ACTION_RESTART = 4;
export const ACTION_MUTE = 8;

export function createInput(canvas) {
  const keys = new Set();
  let actions = 0;
  // Digit presses are queued, not held-state: a fast tap must still pick a car.
  const digits = [];
  let mouseX = 0;
  let mouseY = 0;
  let clickX = -1;
  let clickY = -1;
  let clicked = false;

  function key(e) {
    return e.key.length === 1 ? e.key.toLowerCase() : e.key;
  }

  window.addEventListener('keydown', (e) => {
    const k = key(e);
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
    if (e.repeat) return;
    keys.add(k);
    if (k === '1' || k === '2' || k === '3') digits.push(Number(k));
    if (k === 'Enter' || k === ' ') actions |= ACTION_CONFIRM;
    if (k === 'p' || k === 'Escape') actions |= ACTION_PAUSE;
    if (k === 'r') actions |= ACTION_RESTART;
    if (k === 'm') actions |= ACTION_MUTE;
  });
  window.addEventListener('keyup', (e) => keys.delete(key(e)));
  window.addEventListener('blur', () => keys.clear());

  canvas.addEventListener('mousemove', (e) => {
    const r = canvas.getBoundingClientRect();
    mouseX = ((e.clientX - r.left) / r.width) * canvas.width;
    mouseY = ((e.clientY - r.top) / r.height) * canvas.height;
  });
  canvas.addEventListener('mousedown', (e) => {
    const r = canvas.getBoundingClientRect();
    clickX = ((e.clientX - r.left) / r.width) * canvas.width;
    clickY = ((e.clientY - r.top) / r.height) * canvas.height;
    clicked = true;
  });

  return {
    // Driving state, read every fixed step.
    drive() {
      const left = keys.has('ArrowLeft') || keys.has('a');
      const right = keys.has('ArrowRight') || keys.has('d');
      return {
        throttle: keys.has('ArrowUp') || keys.has('w'),
        brake: keys.has('ArrowDown') || keys.has('s'),
        steer: (right ? 1 : 0) - (left ? 1 : 0),
        drift: keys.has(' '),
      };
    },
    // One-shot actions, consumed by the caller.
    takeActions() {
      const a = actions;
      actions = 0;
      return a;
    },
    takeClick() {
      if (!clicked) return null;
      clicked = false;
      const c = { x: clickX, y: clickY };
      clickX = -1;
      clickY = -1;
      return c;
    },
    mouse() {
      return { x: mouseX, y: mouseY };
    },
    pressed(k) {
      return keys.has(k);
    },
    // Number keys 1-3 pick a car on the menu; consumed by the caller.
    takeDigit() {
      return digits.length ? digits.shift() : 0;
    },
  };
}
