/* Run: SDKJS_ROOT=<sdk-checkout> node test/unit-tests/pdfeditor/external-mouseup.cjs */
'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {fixture} = require('./lib/external-mouseup-fixture.cjs');

for (const owner of ['vertical', 'horizontal']) for (const pointer of [true, false])
for (const zoom of [1, 1.25]) for (const dpr of [1, 2]) {
    test(`scrollbar_release_unlocks_state ${owner} pointer=${pointer} zoom=${zoom} dpr=${dpr}`, () => {
        const h = fixture({owner, pointer, zoom, dpr});
        assert.doesNotThrow(() => h.receive(1644, 250));
        assert.equal(h.calls.scroll, 1);
        assert.equal(h.calls.pdf, 0);
        assert.equal(h.scrollbar.mouseDown, false);
        assert.equal(h.scrollbar.scrollerMouseDown, false);
        assert.equal(h.scrollbar.mouseDownArrow, false);
        assert.equal(h.scrollbar.scrollTimeout, null);
        assert.equal(h.state.IsLocked, false);
        assert.equal(h.state.IsPressed, false);
        assert.equal(h.calls.pointerEnabled, true);
        assert.deepEqual(h.calls.cleared, [77]);
        assert.deepEqual([h.state.X, h.state.Y], zoom === 1 ? [1444, 100] : [1805, 125]);
        const position = zoom === 1 ? [1404, 40] : [1765, 65];
        assert.deepEqual(h.calls.positions, [{x: position[0] * dpr, y: position[1] * dpr}]);
        const event = h.calls.events[0];
        assert.equal(event.target, h.sender);
        assert.equal(event.srcElement, h.sender);
        assert.equal(event.clientX, 1444);
        assert.equal(event.clientY, 100);
        assert.equal(event.type, 'mouseup');
        assert.equal(event.pointerType, 'mouse');
        assert.equal(event.buttons, 0);
    });
}

for (const [x, y, expected] of [[0, 0, [0, 0]], [0, 100, [0, 125]],
    [-10, 0, [-12, 0]], [-10, -20, [-12, -25]]]) {
    test(`iframe_coordinates_survive_at ${x},${y}`, () => {
        const h = fixture({zoom: 1.25});
        h.receive(x + 200, y + 150);
        assert.deepEqual([h.state.X, h.state.Y], expected);
        assert.equal(h.state.IsLocked, false);
    });
}

for (const hand of [false, true]) for (const pointer of [false, true]) {
    test(`canvas_release_is_single hand=${hand} pointer=${pointer}`, () => {
        const h = fixture({owner: 'canvas', hand, selection: !hand, pointer});
        h.receive(1644, 250);
        assert.equal(h.calls.pdf, 1);
        assert.equal(h.calls.file, 1);
        assert.equal(h.renderer.isMouseDown, false);
        assert.equal(h.renderer.timerScrollSelect, -1);
        assert.deepEqual(h.calls.cleared, [99]);
        assert.equal(h.state.IsLocked, false);
        if (hand) assert.equal(h.renderer.MouseHandObject.Active, false);
    });
}

for (const button of [0, 1, 2]) {
    test(`release_preserves_gesture_button_and_modifiers ${button}`, () => {
        const h = fixture({button, modifiers: {ctrlKey: true, shiftKey: true, altKey: true}});
        h.receive(1644, 250);
        assert.equal(h.state.Button, button);
        assert.deepEqual([h.state.CtrlKey, h.state.ShiftKey, h.state.AltKey], [true, true, true]);
        assert.equal(h.calls.events[0].button, button);
    });
}

test('repeat_release_is_noop even at the origin', () => {
    const h = fixture();
    h.receive(1644, 250);
    const before = h.snapshot();
    h.receive(200, 150);
    assert.equal(h.snapshot(), before);
});

test('next_drag_can_release after a new SDK mousedown', () => {
    const h = fixture();
    h.receive(1644, 250);
    h.startGesture();
    assert.equal(h.common.MouseUpLock.MouseUpLockedSend, false);
    h.receive(180, 100);
    assert.equal(h.calls.scroll, 2);
    assert.equal(h.state.IsLocked, false);
    assert.equal(h.state.IsPressed, false);
    assert.deepEqual([h.state.X, h.state.Y], [-20, -50]);
});

const invalidMessages = [undefined, null, false, 3, 'mouseup', {}, {type: 'mousedown', x: 0, y: 0},
    ...[undefined, null, '10', NaN, Infinity, -Infinity].flatMap(value =>
        [{type: 'mouseup', x: value, y: 0}, {type: 'mouseup', x: 0, y: value}])];
invalidMessages.forEach((data, index) => {
    test(`invalid_or_not_ready_is_noop invalid message ${index}`, () => {
        const h = fixture();
        const before = h.snapshot();
        assert.doesNotThrow(() => h.process(data));
        assert.equal(h.snapshot(), before);
    });
});

const unavailable = {
    api: h => {h.controller.api = null;},
    container: h => {h.context.document.getElementById = () => null;},
    sdk: h => {delete h.context.AscCommon;},
    sdkNull: h => {h.context.AscCommon = null;},
    dispatcher: h => {delete h.common.Window_OnMouseUp;},
    mouse: h => {delete h.common.global_mouseEvent;},
    lock: h => {delete h.common.MouseUpLock;},
    sender: h => {h.state.Sender = null;},
    handler: h => {delete h.sender.onpointerup; delete h.sender.onmouseup;},
    unlocked: h => {h.state.UnLockMouse();},
    alreadySent: h => {h.common.MouseUpLock.MouseUpLockedSend = true;}
};
for (const [name, arrange] of Object.entries(unavailable)) {
    test(`invalid_or_not_ready_is_noop ${name}`, () => {
        const h = fixture();
        arrange(h);
        const before = h.snapshot();
        assert.doesNotThrow(() => h.receive(200, 150));
        assert.equal(h.snapshot(), before);
    });
}
