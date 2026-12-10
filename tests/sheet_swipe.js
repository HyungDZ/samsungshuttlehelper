const assert = require("node:assert/strict");
const { bindSheetSwipe } = require("../chrome_extension/mobile_model.js");

const grip = new EventTarget();
const classes = new Set();
const styles = new Map();
const swipes = [];
grip.setPointerCapture = (id) => assert.equal(id, 1);
const panel = {
  classList: { add: (name) => classes.add(name), remove: (name) => classes.delete(name) },
  style: { setProperty: (key, value) => styles.set(key, value), removeProperty: (key) => styles.delete(key) },
};
bindSheetSwipe(grip, panel, (direction) => swipes.push(direction));

function pointer(type, x, y, extra) {
  grip.dispatchEvent(Object.assign(new Event(type), {
    pointerId: 1, isPrimary: true, button: 0, clientX: x, clientY: y, ...extra,
  }));
}

function click(detail) {
  const event = Object.assign(new Event("click", { cancelable: true }), { detail });
  grip.dispatchEvent(event);
  return event.defaultPrevented;
}

pointer("pointerdown", 100, 600);
pointer("pointermove", 104, 655);
assert.equal(styles.get("--sheet-drag-y"), "55px");
pointer("pointerup", 104, 657);
assert.deepEqual(swipes, ["down"]);
assert.ok(click(1));
assert.ok(!click(0));
assert.equal(styles.size, 0);
assert.equal(classes.size, 0);

pointer("pointerdown", 100, 600);
pointer("pointerup", 101, 604);
assert.ok(!click(1));

pointer("pointerdown", 100, 600);
pointer("pointermove", 101, 540);
assert.equal(styles.get("--sheet-drag-y"), "-28px");
pointer("pointercancel", 101, 540);
assert.equal(styles.size, 0);
assert.equal(classes.size, 0);
assert.deepEqual(swipes, ["down"]);

pointer("pointerdown", 100, 600);
pointer("pointermove", 151, 606);
pointer("pointerup", 151, 660);
assert.deepEqual(swipes, ["down"]);

pointer("pointerdown", 100, 600);
pointer("pointermove", 100, 610, { pointerId: 2, isPrimary: false });
pointer("pointerup", 100, 549);
assert.deepEqual(swipes, ["down", "up"]);
