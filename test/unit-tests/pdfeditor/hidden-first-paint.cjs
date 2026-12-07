/* Native AMD harness with a manual clock; no browser or SDK rendering required.
 * Run: node test/unit-tests/pdfeditor/hidden-first-paint.cjs
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../..');
const source = fs.readFileSync(path.join(root, 'apps/pdfeditor/main/app/util/HiddenFirstPaint.js'), 'utf8');

const actions = {Open: 0, Save: 1};

function harness(options = {}) {
    let HiddenFirstPaint, sequence = 0, calls = 0;
    const timers = new Map(), intervals = [], cleared = [], listeners = new Set(), callbacks = [];
    // The SDK only assigns initPaintDone after its first successful paint.
    let renderer = options.renderer === undefined ? {isDocumentReady: true} : options.renderer;
    const startActions = [];
    const document = {
        hidden: options.hidden === undefined ? true : options.hidden,
        addEventListener(name, callback) {
            assert.equal(name, 'visibilitychange');
            listeners.add(callback);
        },
        removeEventListener(name, callback) {
            assert.equal(name, 'visibilitychange');
            listeners.delete(callback);
        }
    };
    const api = {
        getDocumentRenderer() { return renderer; },
        Resize() { calls++; if (options.resize) options.resize(renderer, calls); },
        asc_registerCallback(name, callback) {
            if (name === 'asc_onStartAction') {
                startActions.push(callback);
                return;
            }
            assert.equal(name, 'asc_onDocumentContentReady');
            callbacks.push(callback);
        }
    };
    if (options.withoutRenderer) delete api.getDocumentRenderer;
    const setInterval = (callback, delay) => {
        intervals.push(delay);
        const id = sequence++;
        timers.set(id, callback);
        return id;
    };
    const clearInterval = id => { cleared.push(id); timers.delete(id); };
    vm.runInNewContext(source, {
        define(dependencies, factory) { HiddenFirstPaint = factory(); },
        Asc: {c_oAscAsyncAction: actions}, setInterval, clearInterval
    }, {filename: 'HiddenFirstPaint.js'});
    const settings = {api, document};
    if (options.intervalMs !== undefined) settings.intervalMs = options.intervalMs;
    if (options.injectTimers) Object.assign(settings, {setInterval, clearInterval});
    const controller = HiddenFirstPaint.create(settings);
    return {
        controller, api, document, timers, intervals, cleared, listeners, callbacks, HiddenFirstPaint,
        get calls() { return calls; },
        set renderer(value) { renderer = value; },
        start() { controller.start(); return this; },
        tick(count = 1) {
            for (let i = 0; i < count; i++) Array.from(timers.values()).forEach(callback => callback());
        },
        visibility(hidden) {
            document.hidden = hidden;
            Array.from(listeners).forEach(callback => callback());
        },
        ready() { callbacks.forEach(callback => callback()); },
        action(id) { startActions.forEach(callback => callback(1, id)); }
    };
}

function released(h) {
    assert.equal(h.timers.size, 0, 'no live interval');
    assert.equal(h.listeners.size, 0, 'no visibility listener');
}

let passed = 0, failed = 0;
function check(name, run) {
    try { run(); passed++; console.log('PASS', name); }
    catch (error) { failed++; console.error('FAIL', name, error); }
}

check('visible_never_calls', () => {
    const h = harness({hidden: false}).start();
    h.tick(10);
    assert.equal(h.calls, 0);
    assert.deepEqual(h.intervals, []);
    h.ready();
    released(h);
});

check('hidden_waits_for_open_document', () => {
    const renderer = {isDocumentReady: false};
    const h = harness({renderer}).start();
    assert.equal(h.calls, 0, 'start does not resize synchronously');
    h.tick(3);
    assert.equal(h.calls, 0);
    renderer.isDocumentReady = true;
    h.tick();
    assert.equal(h.calls, 1);
    assert.deepEqual(h.intervals, [1000]);
});

check('hidden_calls_each_tick_until_paint', () => {
    const h = harness({resize(renderer, calls) { if (calls === 4) renderer.initPaintDone = true; }}).start();
    h.tick(3);
    assert.equal(h.calls, 3);
    h.tick();
    assert.equal(h.calls, 4);
    assert.equal(h.cleared.length, 1);
    released(h);
    h.tick(10);
    h.visibility(false);
    h.visibility(true);
    h.controller.start();
    assert.equal(h.calls, 4);
    released(h);
});

check('already_painted_never_calls', () => {
    const h = harness({renderer: {isDocumentReady: true, initPaintDone: true}}).start();
    h.tick();
    assert.equal(h.calls, 0);
    released(h);
});

check('content_ready_callback_finishes', () => {
    const h = harness().start();
    assert.equal(h.callbacks.length, 1);
    h.tick();
    h.ready();
    released(h);
    h.ready();
    h.visibility(false);
    h.visibility(true);
    h.controller.start();
    h.tick(10);
    assert.equal(h.calls, 1);
    assert.equal(h.intervals.length, 1);
});

check('refresh_repaints_each_reopened_document_while_hidden', () => {
    const renderer = {isDocumentReady: true};
    const h = harness({hidden: false, renderer, resize(viewer) { viewer.initPaintDone = true; }}).start();
    h.ready();
    h.visibility(true);
    h.action(actions.Save);
    released(h);

    for (let document = 1; document <= 2; document++) {
        renderer.isDocumentReady = false;
        renderer.initPaintDone = false;
        h.action(actions.Open);
        h.tick();
        assert.equal(h.calls, document - 1);
        renderer.isDocumentReady = true;
        h.tick();
        assert.equal(h.calls, document, 'paint the refreshed PDF while the tab stays hidden');
        released(h);
        h.ready();
    }
});

check('visible_pauses_and_hidden_resumes', () => {
    const h = harness().start();
    h.tick();
    h.visibility(false);
    assert.equal(h.timers.size, 0);
    assert.equal(h.listeners.size, 1);
    h.tick(3);
    assert.equal(h.calls, 1);
    h.visibility(true);
    h.tick();
    assert.equal(h.calls, 2);
    assert.deepEqual(h.intervals, [1000, 1000]);
});

check('visible_then_hidden_starts', () => {
    const h = harness({hidden: false}).start();
    h.visibility(true);
    h.tick();
    assert.equal(h.calls, 1);
    assert.deepEqual(h.intervals, [1000]);
});

check('api_without_renderer_is_noop', () => {
    const h = harness({withoutRenderer: true}).start();
    h.controller.start();
    h.visibility(false);
    h.visibility(true);
    h.tick(3);
    assert.equal(h.calls, 0);
    assert.deepEqual(h.intervals, []);
    assert.equal(h.callbacks.length, 0);
    released(h);
});

check('renderer_without_flags_is_noop', () => {
    const h = harness({renderer: {}}).start();
    h.tick(3);
    assert.equal(h.calls, 0);
});

check('resize_throw_stops', () => {
    const h = harness({resize() { throw Error('render failure'); }}).start();
    assert.doesNotThrow(() => h.tick(3));
    assert.equal(h.calls, 1);
    released(h);
    h.visibility(false);
    h.visibility(true);
    h.controller.start();
    h.tick();
    assert.equal(h.calls, 1);
    released(h);
});

check('stop_is_final', () => {
    const h = harness().start();
    h.tick();
    const queuedTick = Array.from(h.timers.values())[0];
    h.controller.stop();
    h.controller.stop();
    released(h);
    queuedTick();
    h.visibility(false);
    h.visibility(true);
    h.controller.start();
    h.tick();
    assert.equal(h.calls, 1);
    assert.equal(h.cleared.length, 1);
    released(h);
});

check('stop_before_start_is_final', () => {
    const h = harness();
    h.controller.stop();
    h.start();
    assert.deepEqual(h.intervals, []);
    assert.equal(h.callbacks.length, 0);
    released(h);
});

check('start_and_visibility_events_do_not_duplicate_resources', () => {
    const h = harness({injectTimers: true, intervalMs: 25}).start();
    h.controller.start();
    h.visibility(true);
    assert.deepEqual(h.intervals, [25]);
    assert.equal(h.callbacks.length, 1);
    assert.equal(h.listeners.size, 1);
    h.tick(3);
    assert.equal(h.calls, 3);
});

check('renderer_can_appear_after_start', () => {
    const h = harness({renderer: null}).start();
    h.tick(3);
    assert.equal(h.calls, 0);
    h.renderer = {isDocumentReady: true};
    h.tick();
    assert.equal(h.calls, 1);
});

check('ready_flag_and_hidden_state_must_be_true', () => {
    for (const value of [undefined, null, 0, 1, 'true']) {
        const h = harness({renderer: {isDocumentReady: value}}).start();
        h.tick();
        assert.equal(h.calls, 0);
        h.controller.stop();
        const visible = harness({hidden: value === undefined ? false : value}).start();
        visible.tick();
        assert.deepEqual(visible.intervals, []);
        assert.equal(visible.calls, 0);
    }
});

check('queued_tick_rechecks_visibility_and_paint', () => {
    const h = harness().start();
    const queuedTick = Array.from(h.timers.values())[0];
    h.visibility(false);
    queuedTick();
    assert.equal(h.calls, 0);
    h.renderer = {isDocumentReady: true, initPaintDone: true};
    h.visibility(true);
    h.tick();
    assert.equal(h.calls, 0);
    released(h);
});

check('content_ready_during_resize_preserves_other_callbacks', () => {
    const h = harness({resize() { h.ready(); }}).start();
    let readyCalls = 0;
    h.api.asc_registerCallback('asc_onDocumentContentReady', () => readyCalls++);
    h.tick(3);
    assert.equal(readyCalls, 1);
    assert.equal(h.calls, 1);
    released(h);
});

check('viewport_starts_the_utility_for_the_created_api', () => {
    const viewportSource = fs.readFileSync(path.join(root, 'apps/pdfeditor/main/app/controller/Viewport.js'), 'utf8');
    for (const form of [false, true]) {
        const h = harness({withoutRenderer: form});
        const PDFE = {Controllers: {}, getCollection() { return {}; }};
        vm.runInNewContext(viewportSource, {
            define(deps, factory) {
                factory(...deps.map(dep => dep === 'pdfeditor/main/app/util/HiddenFirstPaint' ? h.HiddenFirstPaint : {}));
            },
            PDFE, Backbone: {Controller: {extend: value => value}}, _: {assign: Object.assign},
            Common: {UI: {isRTL: () => false}}, document: h.document,
            window: {isPDFForm: form, location: {search: ''}},
            Asc: {PDFEditorApi: function () { assert.equal(form, false); return h.api; },
                asc_docs_api: function () { assert.equal(form, true); return h.api; }}
        }, {filename: 'Viewport.js'});
        const controller = PDFE.Controllers.Viewport;
        const headerReached = Error('header construction');
        controller.getApplication = () => ({getController: () => ({translationTable: {}})});
        controller.createView = name => {
            if (name === 'Viewport') return {render: () => ({})};
            // Stop after API setup, before the unrelated layout and header wiring.
            throw headerReached;
        };
        assert.throws(() => controller.onLaunch(), error => error === headerReached);
        assert.equal(controller.api, h.api);
        h.tick();
        assert.equal(h.calls, form ? 0 : 1);
        assert.equal(h.callbacks.length, form ? 0 : 1);
    }
});

console.log(`${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
