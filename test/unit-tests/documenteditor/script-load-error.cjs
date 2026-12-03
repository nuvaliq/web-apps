const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../../..');
const editors = {documenteditor: 'DE', pdfeditor: 'PDFE', spreadsheeteditor: 'SSE', presentationeditor: 'PE'};
const Critical = -1;
const NoCritical = 0;
const LoadingScriptError = -24;

function load(file, context) {
    vm.runInNewContext(fs.readFileSync(path.join(root, file), 'utf8'), context, {filename: file});
}

function controller(editor, gateway) {
    const reports = [];
    const tips = [];
    const timeline = [];
    let cancels = 0;
    let alerts = 0;
    const scope = {Controllers: {}};
    const Common = {
        Gateway: gateway || {
            cancelRefreshFile() { cancels++; },
            reportError(code, description) { timeline.push('report'); reports.push({code, description}); },
            reportWarning() { assert.fail('Unexpected warning'); }
        },
        UI: {
            blockOperations: {},
            alert() { alerts++; return {$window: {attr() {}}}; }
        },
        Utils: {ModalWindow: {isVisible: () => false}},
        localStorage: {setId() {}, setKeysFilter() {}, sync() {}},
        component: {Analytics: {trackEvent() {}}}
    };
    const ID = new Proxy({LoadingScriptError, Unknown: -1, CanNotPasteImage: -2}, {
        get: (target, key) => key in target ? target[key] : key
    });
    const context = {
        [editors[editor]]: scope,
        Common,
        Asc: {c_oAscError: {ID, Level: {Critical, NoCritical}}, c_oAscAsyncActionType: {BlockInteraction: 1}},
        Backbone: {Controller: {extend(proto) { function Main() {} Main.prototype = proto; return Main; }}},
        _: {extend: Object.assign, bind: (fn, owner) => fn.bind(owner)},
        setTimeout(fn) { fn(); },
        $: () => ({length: 0}),
        define(_dependencies, factory) { factory(); }
    };
    load(`apps/${editor}/main/app/controller/Main.js`, context);
    const main = new scope.Controllers.Main();
    Object.assign(main, {
        _state: {refreshFileLicense: 'pending', pendingEditingAvailable: true},
        scriptLoadError: 'Existing localized script error',
        errorDefaultMessage: 'Error %1',
        unknownErrorText: 'Unknown error',
        appOptions: {},
        hidePreloader() {},
        onLongActionEnd() {},
        showTips(messages) { tips.push(Array.from(messages)); timeline.push('tip'); }
    });
    return {main, reports, tips, timeline, ID, get cancels() { return cancels; }, get alerts() { return alerts; }};
}

for (const editor of Object.keys(editors)) {
    for (const ready of [false, true]) {
        test(`${editor}: critical script failure reaches the host, ready=${ready}`, () => {
            const h = controller(editor);
            h.main._isDocReady = ready;
            h.main.onError(LoadingScriptError, Critical);
            assert.deepEqual(h.reports, [{code: LoadingScriptError, description: h.main.scriptLoadError}]);
            assert.deepEqual(h.timeline, ['report', 'tip']);
            assert.deepEqual(h.tips, [[h.main.scriptLoadError]]);
            assert.equal(h.cancels, 1);
            assert.equal(h.main._state.refreshFileLicense, null);
            assert.equal(h.main._state.pendingEditingAvailable, false);
            assert.equal(h.alerts, 0);
        });

        test(`${editor}: optional script failure remains a tip, ready=${ready}`, () => {
            const h = controller(editor);
            h.main._isDocReady = ready;
            h.main.onError(LoadingScriptError, NoCritical);
            assert.deepEqual(h.reports, []);
            assert.deepEqual(h.timeline, ['tip']);
            assert.deepEqual(h.tips, [[h.main.scriptLoadError]]);
            assert.equal(h.cancels, 0);
            assert.equal(h.main._state.refreshFileLicense, 'pending');
            assert.equal(h.main._state.pendingEditingAvailable, true);
        });
    }

    test(`${editor}: a broken tip cannot swallow the critical report`, () => {
        const h = controller(editor);
        const failure = new Error('tip failed');
        h.main.showTips = () => { throw failure; };
        assert.throws(() => h.main.onError(LoadingScriptError, Critical), error => error === failure);
        assert.equal(h.reports.length, 1);
        assert.equal(h.reports[0].code, LoadingScriptError);
    });

    test(`${editor}: reporting needs neither state nor tooltip nor SDK`, () => {
        const h = controller(editor);
        delete h.main._state;
        h.main.onError(LoadingScriptError, Critical);
        assert.equal(h.reports.length, 1);
        assert.deepEqual(h.timeline, ['report', 'tip']);
    });

    test(`${editor}: other critical errors retain the common alert`, () => {
        const h = controller(editor);
        h.main.onError(h.ID.Unknown, Critical);
        assert.equal(h.reports.length, 1);
        assert.equal(h.reports[0].code, h.ID.Unknown);
        assert.equal(h.alerts, 1);
    });

    test(`${editor}: an unrelated optional error still returns early`, () => {
        const h = controller(editor);
        h.main.onError(h.ID.CanNotPasteImage, NoCritical);
        assert.deepEqual(h.reports, []);
        assert.deepEqual(h.timeline, ['tip']);
    });
}

for (const level of [Critical, NoCritical]) {
    test(`spreadsheet defers a closed frame error until replay, level=${level}`, () => {
        const h = controller('spreadsheeteditor');
        const data = {reason: 'script'};
        const callback = () => {};
        h.main.isFrameClosed = true;
        h.main.onError(LoadingScriptError, level, data, callback);
        assert.equal(h.reports.length, 0);
        assert.deepEqual(h.timeline, []);
        assert.equal(h.main.lastFrameError.id, LoadingScriptError);
        assert.equal(h.main.lastFrameError.errData, data);
        assert.equal(h.main.lastFrameError.callback, callback);
        h.main.api = {asc_addChartDrawingObject() {}};
        h.main.setChartData({});
        assert.equal(h.main.lastFrameError, undefined);
        assert.equal(h.reports.length, level === Critical ? 1 : 0);
        assert.equal(h.cancels, level === Critical ? 2 : 0);
    });
}

function eventTarget(properties) {
    const listeners = new Map();
    return Object.assign(properties, {
        addEventListener(name, fn) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); },
        removeEventListener(name, fn) { listeners.get(name)?.delete(fn); },
        dispatch(name, event) { for (const fn of listeners.get(name) || []) fn(event); }
    });
}

function protocol() {
    const errors = [];
    const hostOrigin = 'https://host.example.test';
    const frameOrigin = 'https://editor.example.test';
    const frameId = 'editor';
    const frameWindow = {postMessage() {}};
    const host = eventTarget({JSON, location: {origin: hostOrigin, search: ''}, alert(message) { assert.fail(message); }});
    host.parent = host;
    const parentNode = {replaceChild(child) { child.parentNode = parentNode; }};
    const document = {
        getElementById() { return {parentNode}; },
        getElementsByTagName() { return [{src: frameOrigin + '/web-apps/apps/api/documents/api.js'}]; },
        createElement() { return {style: {}, setAttribute() {}, contentWindow: frameWindow}; }
    };
    load('apps/api/documents/api.js', {window: host, document, console});
    new host.DocsAPI.DocEditor(frameId, {
        document: {fileType: 'docx', key: 'fixture', url: 'https://files.example.test/fixture.docx'},
        events: {onError(event) { errors.push(JSON.parse(JSON.stringify(event.data))); }}
    });
    const Common = {};
    const frame = eventTarget({
        JSON, Common, frameEditorId: frameId, parentOrigin: hostOrigin,
        parent: {postMessage(raw, targetOrigin) {
            if (targetOrigin !== '*' && targetOrigin !== hostOrigin) return;
            host.dispatch('message', {data: raw, origin: frameOrigin, source: frameWindow});
        }}
    });
    load('apps/common/Gateway.js', {window: frame, Common, $: () => ({})});
    return {errors, gateway: Common.Gateway};
}

for (const editor of Object.keys(editors)) {
    test(`${editor}: native Gateway and DocsAPI deliver the original script error`, () => {
        const p = protocol();
        const h = controller(editor, p.gateway);
        h.main.onError(LoadingScriptError, NoCritical);
        assert.deepEqual(p.errors, []);
        h.main.onError(LoadingScriptError, Critical);
        assert.deepEqual(p.errors, [{errorCode: LoadingScriptError, errorDescription: h.main.scriptLoadError}]);
    });
}
