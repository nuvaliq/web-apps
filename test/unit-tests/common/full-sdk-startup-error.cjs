'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../../../apps');
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const noop = () => {};
const openErrorText = 'An error has occurred while opening the file';
const scriptLoadError = 'Could not load a script';
const critical = -1;
const openError = {event: 'onError', data: {errorCode: -82, errorDescription: openErrorText}};
const spreadsheet = 'spreadsheeteditor/main/app/controller/Main.js';

function getHandler(context, file, name, receiver) {
    const source = read(file);
    const start = new RegExp(`^([ ]*)((?:const|function) )?${name}(?=[: (]).*?\\{[ \\t]*$`, 'm').exec(source);
    assert.ok(start, `${name} in ${file}`);
    const rest = source.slice(start.index + start[0].length);
    const end = new RegExp(`^${start[1]}\\}[,;]?[ \\t]*$`, 'm').exec(rest);
    assert.ok(end, `closing brace for ${name} in ${file}`);
    const definition = start[0].trim() + rest.slice(0, end.index) + '}';
    if (start[2] === 'function ') {
        return vm.runInContext('(' + definition + ')', context);
    }
    if (start[2] === 'const ') {
        return vm.runInContext(definition.slice(definition.indexOf('=') + 1), context);
    }
    return vm.runInContext(`({${definition}}).${name}`, context).bind(receiver);
}

function getTopLevelCssRules(source) {
    const cleaned = source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^[ \t]*\/\/.*$/gm, '');
    const rules = [];
    let depth = 0;
    let selectorStart = 0;
    let currentSelector = '';
    let bodyStart = 0;
    for (let i = 0; i < cleaned.length; i++) {
        const ch = cleaned[i];
        if (ch === '{') {
            if (depth === 0) {
                currentSelector = cleaned.slice(selectorStart, i).trim();
                bodyStart = i + 1;
            }
            depth++;
        } else if (ch === '}') {
            depth--;
            if (depth === 0) {
                rules.push({
                    selector: currentSelector,
                    body: cleaned.slice(bodyStart, i).trim()
                });
                selectorStart = i + 1;
            }
        } else if (ch === ';' && depth === 0) {
            selectorStart = i + 1;
        }
    }
    return rules;
}

function createF7Stub(dialogs, tips) {
    const closedPopups = [];
    const closedDialogs = [];
    const preloaderCalls = [];
    const openPopups = new Set();
    let activeDialog = null;
    const dialogsQueue = [];

    const openDialog = dialog => {
        if (activeDialog) {
            dialogsQueue.push(dialog);
            return dialog;
        }
        activeDialog = dialog;
        dialog.el.modalIn = true;
        if (dialog.cssClass === 'error-dialog') {
            dialogs.push(dialog.text);
        }
        return dialog;
    };

    const $$ = selector => {
        if (selector === '.dialog.modal-in') {
            return activeDialog ? [activeDialog.el] : [];
        }
        if (selector === '.modal-in') {
            const items = [];
            if (activeDialog) items.push(activeDialog.el);
            for (const popup of openPopups) items.push({selector: popup, modalIn: true});
            return items;
        }
        return [];
    };

    const f7 = {
        notification: {create: ({text}) => ({open: () => tips.push(text)})},
        popup: {
            open: selector => openPopups.add(selector),
            close: (selector, animate) => {
                closedPopups.push([selector, animate]);
                openPopups.delete(selector);
            }
        },
        dialog: {
            create: ({cssClass, text, title, buttons}) => {
                const dialog = {
                    cssClass: cssClass || '',
                    text,
                    title,
                    buttons,
                    el: {cssClass: cssClass || '', text, modalIn: false},
                    open() { return openDialog(dialog); }
                };
                return dialog;
            },
            close: (el, animate) => {
                closedDialogs.push([el, animate]);
                if (!activeDialog) return;
                if (!el || el === activeDialog.el) {
                    activeDialog.el.modalIn = false;
                    activeDialog = null;
                    if (dialogsQueue.length) {
                        const next = dialogsQueue.shift();
                        openDialog(next);
                    }
                }
            },
            preloader: title => {
                const mask = {el: {cssClass: 'dialog-preloader', title, modalIn: true}};
                preloaderCalls.push(title);
                return mask;
            }
        }
    };

    return {
        f7,
        $$,
        closedPopups,
        closedDialogs,
        preloaderCalls,
        openPopups,
        getActiveDialog: () => activeDialog,
        getQueuedDialogs: () => dialogsQueue.slice()
    };
}

function fixture() {
    const reports = [];
    const hidden = [];
    const dialogs = [];
    const warnings = [];
    const tips = [];
    const timers = new Map();
    let nextTimerId = 1;
    const listeners = new Map();
    const classes = new Set();
    const origin = 'https://editor.example';
    let receive;
    const eventBus = {
        on: (name, callback) => {
            const list = listeners.get(name) || [];
            list.push(callback);
            listeners.set(name, list);
        },
        trigger: (name, data) => {
            const list = (listeners.get(name) || []).slice();
            for (const callback of list) {
                callback(null, data);
            }
        }
    };
    const analytics = {trackEvent: noop};
    const f7Stub = createF7Stub(dialogs, tips);
    const Common = {
        Analytics: analytics,
        component: {Analytics: analytics},
        Notifications: {trigger: name => { if (name === 'preloader:close') hidden.push('mobile'); }},
        NotificationCenter: {trigger: noop, on: noop, off: noop},
        Controllers: {Desktop: {process: noop}, LaunchController: {init: noop}},
        EditorApi: {get: () => ({})},
        IrregularStack: class { push() {} pop() {} },
        Utils: {
            isBrowserSupported: () => true,
            InternalSettings: {set: noop},
            ModalWindow: {isVisible: () => false},
            applyCustomization: noop
        },
        localStorage: {getBool: noop, getItem: () => null},
        util: {Shortcuts: {delegateShortcuts: noop}},
        UI: {
            FocusManager: {init: noop},
            HintManager: {init: noop},
            Themes: {init: noop},
            alert: ({msg}) => {
                dialogs.push(msg);
                return {$window: {attr: noop}};
            }
        }
    };
    const dom = {
        on() { return this; },
        hide() { return this; },
        remove: () => hidden.push('loading mask'),
        fadeOut: () => hidden.push('loading mask')
    };
    const setTimeoutStub = callback => {
        const id = nextTimerId++;
        timers.set(id, callback);
        return id;
    };
    const clearTimeoutStub = id => {
        timers.delete(id);
    };
    const context = vm.createContext({
        Common,
        Asc: {
            c_oAscAsyncActionType: {BlockInteraction: 1},
            c_oAscError: {ID: {LoadingScriptError: -24, ConvertationOpenError: -82}, Level: {Critical: critical, NoCritical: 0}}
        },
        common: {controller: {modals: {showWarning: options => warnings.push(options.message)}}},
        f7: f7Stub.f7,
        $$: f7Stub.$$,
        _t: {openErrorText, scriptLoadError},
        t: key => key,
        storeAppOptions: {},
        config: {},
        appOptions: {},
        $: target => target === '#loading-mask' || target === context.document.body ? dom : eventBus,
        _: {bind: (callback, receiver) => callback.bind(receiver)},
        document: {body: {}, documentElement: {classList: {add: name => classes.add(name)}}},
        setTimeout: setTimeoutStub,
        clearTimeout: clearTimeoutStub,
        onLongActionEnd: noop,
        InitApplication: 10,
        LoadingDocument: 11,
        mapCustomizationElements: {},
        window: {
            Common, JSON, parentOrigin: origin, location: {origin},
            parent: {postMessage: payload => reports.push(JSON.parse(payload))},
            addEventListener: (name, callback) => { if (name === 'message') receive = callback; }
        }
    });
    vm.runInContext(read('common/Gateway.js'), context);
    return {
        context, reports, hidden, dialogs, warnings, tips, classes, timers, f7Stub, gateway: Common.Gateway,
        flushTimers: () => {
            const pending = [...timers.entries()];
            timers.clear();
            for (const [, callback] of pending) {
                callback();
            }
        },
        send(command, data = {}) {
            const packet = {command, data};
            receive({origin, data: command === 'openDocumentFromBinary' ? packet : JSON.stringify(packet)});
        }
    };
}

test('Spreadsheet main handles the open error before receiving Gateway init', async () => {
    const {context, gateway, reports, hidden, dialogs, flushTimers} = fixture();
    const api = {
        asc_setDefaultBlitMode: noop,
        asc_setFontRenderingMode: noop,
        setSpeechEnabled: noop,
        asc_registerCallback: noop
    };
    const editor = {
        openErrorText,
        initNames: noop,
        getApplication: () => ({getController: () => ({getApi: () => api, setApi: noop})})
    };
    const launch = read(spreadsheet).split('onLaunch: function() {')[1].split('loadConfig: function')[0];
    for (const [, name] of launch.matchAll(/_\.bind\((?:this|me)\.(\w+),/g)) editor[name] = noop;
    editor.hidePreloader = getHandler(context, spreadsheet, 'hidePreloader', editor);
    editor.onError = getHandler(context, spreadsheet, 'onError', editor);

    const appReady = gateway.appReady;
    let appOptionsAtReady;
    gateway.appReady = () => {
        appOptionsAtReady = editor.appOptions;
        appReady();
    };
    getHandler(context, spreadsheet, 'onLaunch', editor)();
    editor.onError(-82, critical);
    flushTimers();
    await Promise.resolve();
    assert.ok(appOptionsAtReady);
    assert.deepEqual(hidden, ['loading mask']);
    assert.deepEqual(dialogs, [openErrorText]);
    assert.deepEqual(reports, [{event: 'onAppReady'}, openError]);
});

function startupSequence(errorDuring) {
    const {context, gateway, reports, send} = fixture();
    context.window.Asc = {editor: {_isFullSdkLoadFailed: false}};
    const received = [];
    let reported = false;
    for (const event of ['init', 'opendocument', 'opendocumentfrombinary', 'refreshfile']) {
        gateway.on(event, () => {
            received.push(event);
            if (errorDuring === event && !reported) {
                reported = true;
                gateway.reportError(-82, openErrorText);
            }
        });
    }
    if (errorDuring === 'before init') gateway.reportError(-82, openErrorText);
    send('init');
    send('openDocument');
    send('openDocument');
    send('openDocumentFromBinary');
    send('refreshFile');
    assert.deepEqual(reports, [openError]);
    return received;
}

test('a pre-init report suppresses late init and both open commands', () => {
    assert.deepEqual(startupSequence('before init'), ['refreshfile']);
});

test('a report during init suppresses the initial open but keeps binary open and refresh', () => {
    assert.deepEqual(startupSequence('init'), ['init', 'opendocumentfrombinary', 'refreshfile']);
});

test('a report during open keeps subsequent open, binary open, and refresh', () => {
    assert.deepEqual(
        startupSequence('opendocument'),
        ['init', 'opendocument', 'opendocument', 'opendocumentfrombinary', 'refreshfile']
    );
});

test('a late refresh cannot enter Spreadsheet before a document exists after SDK failure', () => {
    const {context, gateway, reports, send} = fixture();
    const editor = {appOptions: {}, updateWindowTitle: noop, api: {_isFullSdkLoadFailed: true}};
    Object.assign(context.window, {Asc: Object.assign(context.Asc, {
        editor: editor.api,
        asc_CDocInfo: class { put_Id() {} put_Url() {} put_Title() {} }
    })});
    gateway.on('refreshfile', getHandler(context, spreadsheet, 'onRefreshFile', editor));
    send('init');
    gateway.reportError(-82, openErrorText);
    send('refreshFile', {document: {key: 'new-document', title: 'sheet.xlsx'}});
    assert.equal(gateway.isRefreshFilePending(), false);
    assert.deepEqual(reports, [openError]);
});

test('terminal SDK failure drops repeated startup, binary open, and refresh commands after the initial open', () => {
    const {context, gateway, send} = fixture();
    const commands = [];
    assert.strictEqual(gateway.isFullSdkLoadFailed(), false);
    context.window.Asc = {editor: {_isFullSdkLoadFailed: false}};
    assert.strictEqual(gateway.isFullSdkLoadFailed(), false);
    for (const command of ['init', 'opendocument', 'refreshfile', 'opendocumentfrombinary']) {
        gateway.on(command, () => commands.push(command));
    }
    send('init');
    send('openDocument');
    context.window.Asc.editor._isFullSdkLoadFailed = true;
    assert.strictEqual(gateway.isFullSdkLoadFailed(), true);
    gateway.reportError(-82, openErrorText);
    send('init');
    send('openDocument');
    send('refreshFile');
    send('openDocumentFromBinary');
    assert.deepEqual(commands, ['init', 'opendocument']);
});

test('Gateway reportError posts onError before firing fullsdkloadfailed once and isolates throwing listeners', () => {
    const {context, gateway, reports} = fixture();
    const calls = [];
    context.window.Asc = {editor: {_isFullSdkLoadFailed: true}};
    gateway.on('fullsdkloadfailed', () => {
        calls.push(['throwing', reports.length]);
        throw new Error('listener failure');
    });
    gateway.on('fullsdkloadfailed', () => {
        calls.push(['second', reports.length]);
    });

    gateway.reportError(-82, openErrorText);
    gateway.reportError(-82, openErrorText);
    assert.deepEqual(reports, [openError, openError]);
    assert.deepEqual(calls, [['throwing', 1]]);
});

test('only terminal SDK failure hides startup overlays for the rest of the iframe lifetime', () => {
    const {context, gateway, classes} = fixture();
    context.window.Asc = {editor: {_isFullSdkLoadFailed: false}};
    gateway.reportError(-82, openErrorText);
    assert.deepEqual([...classes], []);
    context.window.Asc.editor._isFullSdkLoadFailed = true;
    gateway.reportError(-82, openErrorText);
    assert.deepEqual([...classes], ['sdk-load-failed']);

    const checkLessRules = (file, requiredSelectors, forbiddenSelectors = []) => {
        const rules = getTopLevelCssRules(read(file));
        const hideRules = rules.filter(r => /display:\s*none\s*!important\s*;/.test(r.body));
        const sdkSelectors = hideRules
            .flatMap(r => r.selector.split(',').map(s => s.trim()))
            .filter(s => s.startsWith('.sdk-load-failed '));
        for (const selector of requiredSelectors) {
            assert.ok(sdkSelectors.includes('.sdk-load-failed ' + selector), `${file} missing ${selector}`);
        }
        for (const selector of forbiddenSelectors) {
            assert.ok(!sdkSelectors.includes('.sdk-load-failed ' + selector), `${file} must not hide ${selector} via CSS`);
        }
    };

    checkLessRules(
        'common/main/resources/less/loadmask.less',
        ['.doc-placeholder', '.loadmask'],
        ['.open-dlg']
    );
    checkLessRules(
        'common/mobile/resources/less/common.less',
        ['.doc-placeholder', '.doc-placeholder-container', '.dialog-preloader'],
        ['.encoding-popup', '.dialog:has(#modal-password)']
    );
    checkLessRules(
        'common/embed/resources/less/common.less',
        ['#dlg-password', '.loadmask', '.asc-loadmask', '.asc-loadmask-body']
    );
});

const products = ['documenteditor', 'spreadsheeteditor', 'presentationeditor', 'visioeditor'];
const editors = [
    ...[...products, 'pdfeditor'].map(product => [product, 'main/app/controller/Main.js']),
    ...products.map(product => [product, 'embed/js/ApplicationController.js']),
    ...products.map(product => [product, 'mobile/src/controller/Error.jsx']),
    ['documenteditor', 'forms/app/controller/ApplicationController.js']
];

for (const [product, controller] of editors) {
    const file = product + '/' + controller;
    const isEmbed = controller.startsWith('embed/');
    test(file + ' reports startup errors according to their severity and editor mode', () => {
        const {context, reports, hidden, dialogs, warnings, tips, classes, flushTimers} = fixture();
        context.window.Asc = Object.assign(context.Asc, {editor: {_isFullSdkLoadFailed: false}});
        const editor = {
            openErrorText, scriptLoadError, appOptions: {}, _state: {},
            onLongActionEnd: noop,
            hidePreloader: () => hidden.push('loading mask'),
            showTips: messages => tips.push(...messages)
        };
        context.me = editor;
        context.hidePreloader = editor.hidePreloader;
        const onError = getHandler(context, file, 'onError', editor);
        const reportsCriticalScriptError = controller.startsWith('main/') && product !== 'visioeditor';
        const expectedScriptReports = reportsCriticalScriptError
            ? [{event: 'onError', data: {errorCode: -24, errorDescription: scriptLoadError}}]
            : [];
        onError(-24, critical);
        flushTimers();
        assert.deepEqual(reports, expectedScriptReports);
        onError(-24, 0);
        flushTimers();
        assert.deepEqual(reports, expectedScriptReports);
        reports.length = 0;
        assert.deepEqual(hidden, []);
        assert.deepEqual(dialogs, []);
        assert.deepEqual([...classes], []);
        if (isEmbed) {
            assert.deepEqual(warnings, [scriptLoadError, scriptLoadError]);
            assert.deepEqual(tips, []);
            warnings.length = 0;
        } else {
            assert.deepEqual(tips, [scriptLoadError, scriptLoadError]);
            assert.deepEqual(warnings, []);
        }

        context.window.Asc.editor._isFullSdkLoadFailed = true;
        onError(-82, critical);
        flushTimers();
        assert.deepEqual(reports, [openError]);
        assert.equal(hidden.length, 1);
        assert.deepEqual([...classes], ['sdk-load-failed']);
        if (isEmbed) {
            assert.deepEqual(warnings, [openErrorText]);
            assert.deepEqual(dialogs, []);
        } else {
            assert.deepEqual(dialogs, [openErrorText]);
            assert.deepEqual(warnings, []);
        }
    });
}

function loadEmbedModalsFixture() {
    const base = fixture();
    const events = [];
    const handlers = {};
    let passwordValue = 'secret';
    let createdPasswordCount = 0;
    let createdWarningCount = 0;

    const makePasswordDlg = () => ({
        modal: arg => events.push(['password:modal', typeof arg === 'string' ? arg : 'init']),
        removeClass: cls => events.push(['password:removeClass', cls]),
        find: sel => ({
            on: (ev, fn) => { handlers[sel + ':' + ev] = fn; return this; },
            keyup: fn => { handlers[sel + ':keyup'] = fn; },
            attr() { return this; },
            addClass() { return this; },
            val: () => passwordValue,
            focus: () => events.push(['password:focus'])
        })
    });

    const makeWarningDlg = () => ({
        on() { return this; },
        remove: () => events.push(['warning:remove']),
        modal: arg => events.push(['warning:modal', typeof arg === 'string' ? arg : 'init'])
    });

    base.context.common = {
        view: {
            modals: {
                create: type => {
                    events.push(['create', type]);
                    if (type === 'password') {
                        createdPasswordCount++;
                        return makePasswordDlg();
                    }
                    createdWarningCount++;
                    return makeWarningDlg();
                }
            }
        }
    };
    base.context.window.common = base.context.common;
    vm.runInContext(read('common/embed/lib/controller/modals.js'), base.context);

    return {
        ...base,
        events,
        handlers,
        modals: base.context.common.controller.modals,
        getCounts: () => ({createdPasswordCount, createdWarningCount})
    };
}

test('embed password modal dismisses synchronously before warning and cancels deferred submit after SDK failure', () => {
    const {context, gateway, modals, events, handlers, timers, flushTimers, getCounts} = loadEmbedModalsFixture();
    context.window.Asc = {editor: {_isFullSdkLoadFailed: false}};
    const submitted = [];

    modals.createDlgPassword(val => submitted.push(val));
    assert.deepEqual(events, [
        ['create', 'password'],
        ['password:modal', 'init'],
        ['password:modal', 'show']
    ]);

    events.length = 0;
    modals.showWarning({title: 'Notice', message: 'Non-SDK warning'});
    assert.equal(events.some(([op]) => op === 'password:removeClass' || op === 'password:modal'), false);

    events.length = 0;
    handlers['#password-btn:click']();
    assert.deepEqual(events, [['password:modal', 'hide']]);
    assert.equal(timers.size, 1);

    events.length = 0;
    context.window.Asc.editor._isFullSdkLoadFailed = true;
    modals.showWarning({title: 'Error', message: openErrorText});
    assert.equal(timers.size, 0);
    const removeFadeIdx = events.findIndex(([op, arg]) => op === 'password:removeClass' && arg === 'fade');
    const hideIdx = events.findIndex(([op, arg]) => op === 'password:modal' && arg === 'hide');
    const createWarnIdx = events.findIndex(([op, arg]) => op === 'create' && arg === 'warning');
    assert.ok(removeFadeIdx >= 0 && hideIdx > removeFadeIdx && createWarnIdx > hideIdx);

    gateway.reportError(-82, openErrorText);
    flushTimers();
    assert.deepEqual(submitted, []);
    assert.equal(events.some(([op]) => op === 'password:focus'), false);

    const beforeReopen = getCounts().createdPasswordCount;
    events.length = 0;
    modals.createDlgPassword(val => submitted.push(val));
    assert.equal(getCounts().createdPasswordCount, beforeReopen);
    assert.deepEqual(events, []);

    // Timer callbacks also bail out if SDK failure flips before showWarning/reportError runs.
    const focusRace = loadEmbedModalsFixture();
    focusRace.context.window.Asc = {editor: {_isFullSdkLoadFailed: false}};
    focusRace.modals.createDlgPassword(val => submitted.push(val));
    assert.equal(focusRace.timers.size, 1);
    focusRace.events.length = 0;
    focusRace.context.window.Asc.editor._isFullSdkLoadFailed = true;
    focusRace.flushTimers();
    assert.equal(focusRace.events.some(([op]) => op === 'password:focus'), false);

    const submitRace = loadEmbedModalsFixture();
    submitRace.context.window.Asc = {editor: {_isFullSdkLoadFailed: false}};
    submitRace.modals.createDlgPassword(val => submitted.push(val));
    submitRace.handlers['#password-btn:click']();
    assert.equal(submitRace.timers.size, 1);
    submitRace.context.window.Asc.editor._isFullSdkLoadFailed = true;
    submitRace.flushTimers();
    assert.deepEqual(submitted, []);
});

test('embed password modal also dismisses via fullsdkloadfailed when reportError runs without showWarning', () => {
    const {context, gateway, modals, events, handlers, timers, flushTimers} = loadEmbedModalsFixture();
    context.window.Asc = {editor: {_isFullSdkLoadFailed: false}};
    const submitted = [];

    modals.createDlgPassword(val => submitted.push(val));
    handlers['#password-btn:click']();
    assert.equal(timers.size, 1);
    events.length = 0;

    context.window.Asc.editor._isFullSdkLoadFailed = true;
    gateway.reportError(-82, openErrorText);
    assert.equal(timers.size, 0);
    assert.deepEqual(events, [
        ['password:removeClass', 'fade'],
        ['password:modal', 'hide']
    ]);

    flushTimers();
    assert.deepEqual(submitted, []);

    // Open password dialog without submit clears its pending focus timer on fullsdkloadfailed.
    const openOnly = loadEmbedModalsFixture();
    openOnly.context.window.Asc = {editor: {_isFullSdkLoadFailed: false}};
    openOnly.modals.createDlgPassword(val => submitted.push(val));
    assert.equal(openOnly.timers.size, 1);
    openOnly.events.length = 0;
    openOnly.context.window.Asc.editor._isFullSdkLoadFailed = true;
    openOnly.gateway.reportError(-82, openErrorText);
    assert.equal(openOnly.timers.size, 0);
    assert.deepEqual(openOnly.events, [
        ['password:removeClass', 'fade'],
        ['password:modal', 'hide']
    ]);
});

test('embed LoadMask cancels pending timers, removes active overlays on SDK failure, and blocks new masks', () => {
    const base = fixture();
    const {context, gateway, timers, flushTimers} = base;
    const appended = [];
    const removed = [];
    const ownerEl = {
        append: el => appended.push(el)
    };
    const origDollar = context.$;
    context.$ = (arg, scope) => {
        if (typeof arg === 'string' && arg.startsWith('<')) {
            const node = {
                htmlStr: arg,
                css: noop,
                remove: () => removed.push(node)
            };
            return node;
        }
        if (arg === '.asc-loadmask-title' && scope) {
            return {html: noop, width: () => 40};
        }
        return origDollar(arg);
    };
    context.common = {};
    context.window.common = context.common;
    vm.runInContext(read('common/embed/lib/view/LoadMask.js'), context);

    context.window.Asc = {editor: {_isFullSdkLoadFailed: false}};
    const mask1 = context.common.view.LoadMask(ownerEl);
    mask1.show();
    flushTimers();
    assert.equal(appended.length, 2);

    const mask2 = context.common.view.LoadMask(ownerEl);
    mask2.show();
    assert.equal(timers.size, 1);

    context.window.Asc.editor._isFullSdkLoadFailed = true;
    gateway.reportError(-82, openErrorText);
    assert.equal(removed.length, 4);
    assert.equal(timers.size, 0);

    flushTimers();
    assert.equal(appended.length, 2);

    const mask3 = context.common.view.LoadMask(ownerEl);
    mask3.show();
    assert.equal(timers.size, 0);
    assert.equal(appended.length, 2);

    // Timer firing after _isFullSdkLoadFailed flips before reportError must also not mount DOM.
    const raceBase = fixture();
    const raceAppended = [];
    const raceOrigDollar = raceBase.context.$;
    raceBase.context.$ = (arg, scope) => {
        if (typeof arg === 'string' && arg.startsWith('<')) {
            return {htmlStr: arg, css: noop, remove: noop};
        }
        if (arg === '.asc-loadmask-title' && scope) {
            return {html: noop, width: () => 40};
        }
        return raceOrigDollar(arg);
    };
    raceBase.context.common = {};
    raceBase.context.window.common = raceBase.context.common;
    vm.runInContext(read('common/embed/lib/view/LoadMask.js'), raceBase.context);
    raceBase.context.window.Asc = {editor: {_isFullSdkLoadFailed: false}};
    const raceMask = raceBase.context.common.view.LoadMask({append: el => raceAppended.push(el)});
    raceMask.show();
    raceBase.context.window.Asc.editor._isFullSdkLoadFailed = true;
    raceBase.flushTimers();
    assert.equal(raceAppended.length, 0);
});

test('OpenDialog closes synchronously with modal mask cleanup on SDK failure and blocks reopening', () => {
    const base = fixture();
    const {context, gateway, timers, flushTimers} = base;
    const modalEvents = [];
    const windowEls = new Map();
    const focusCalls = [];
    const validateCalls = [];
    const handlerCalls = [];
    const closeEvents = [];
    const maskState = {attrs: {counter: 0}, visible: false};

    const maskEl = {
        length: 1,
        attr: (name, value) => {
            if (value === undefined) return maskState.attrs[name];
            maskState.attrs[name] = value;
            return maskEl;
        },
        show: () => { maskState.visible = true; return maskEl; },
        hide: () => { maskState.visible = false; return maskEl; },
        css: () => maskEl,
        appendTo: () => maskEl
    };

    const makeChildEl = () => {
        const child = {
            length: 0,
            hide: () => child,
            on: () => child,
            off: () => child,
            css: prop => typeof prop === 'string' ? '40px' : child,
            height: () => 40,
            width: () => 100,
            outerWidth: () => 40,
            addClass: () => child,
            parent: () => child,
            find: () => makeChildEl(),
            text: () => ''
        };
        return child;
    };

    const makeWinEl = id => {
        const elClasses = new Set(['asc-window', 'modal']);
        let visible = true;
        let inDom = true;
        const winEl = {
            id,
            length: 1,
            is: sel => sel === ':visible' ? (inDom && visible) : false,
            show: () => { visible = true; return winEl; },
            hide: () => { visible = false; return winEl; },
            remove: () => { inDom = false; visible = false; windowEls.delete(id); return winEl; },
            addClass: cls => { cls.split(/\s+/).forEach(c => c && elClasses.add(c)); return winEl; },
            removeClass: cls => { cls.split(/\s+/).forEach(c => c && elClasses.delete(c)); return winEl; },
            hasClass: cls => elClasses.has(cls),
            attr: () => winEl,
            css: prop => typeof prop === 'string' ? '100px' : winEl,
            width: () => 300,
            height: () => 200,
            append: () => winEl,
            find: () => makeChildEl()
        };
        return winEl;
    };

    const origDollar = context.$;
    context.$ = arg => {
        if (arg === '.modals-mask') return maskEl;
        if (arg === ':root') return {css: () => '0.4'};
        if (arg === '.asc-window.modal:not(.dethrone):visible') {
            const visibleWins = [...windowEls.values()].filter(w => w.is(':visible') && !w.hasClass('dethrone'));
            return {
                length: visibleWins.length,
                first: () => visibleWins[0] || {length: 0, addClass: () => ({length: 0})}
            };
        }
        if (typeof arg === 'string' && arg.startsWith('#window-')) {
            return windowEls.get(arg.slice(1));
        }
        if (arg === context.document.body) {
            return {
                append: html => {
                    const match = /id="(window-[^"]+)"/.exec(html);
                    if (match) {
                        windowEls.set(match[1], makeWinEl(match[1]));
                    }
                }
            };
        }
        if (arg === context.document || arg === context.window) {
            return {on: noop, off: noop};
        }
        if (typeof arg === 'string' && arg.startsWith('#')) {
            return {length: 1};
        }
        return origDollar(arg);
    };

    let cidSeq = 1;
    function BaseView(options) {
        this.cid = 'c' + cidSeq++;
        this.options = Object.assign({}, options);
        this._listeners = {};
        if (this.initialize) {
            this.initialize(options || {});
        }
    }
    BaseView.prototype.initialize = function(options) {
        this.options = Object.assign({}, options);
    };
    BaseView.prototype.on = function(ev, fn) {
        if (typeof ev === 'object') {
            for (const [k, v] of Object.entries(ev)) this.on(k, v);
            return this;
        }
        (this._listeners[ev] = this._listeners[ev] || []).push(fn);
        return this;
    };
    BaseView.prototype.fireEvent = function(ev, ...args) {
        for (const fn of (this._listeners[ev] || [])) fn.apply(this, args);
    };
    BaseView.extend = function(proto) {
        const Parent = this;
        function Child(options) {
            return Parent.call(this, options);
        }
        Child.prototype = Object.create(Parent.prototype);
        Object.assign(Child.prototype, proto);
        Child.prototype.constructor = Child;
        Child.extend = BaseView.extend;
        return Child;
    };

    const ncListeners = new Map();
    context.Common.NotificationCenter = {
        on: (ev, fn) => {
            const list = ncListeners.get(ev) || [];
            list.push(fn);
            ncListeners.set(ev, list);
        },
        off: noop,
        trigger: (ev, ...args) => {
            if (ev === 'modal:show' || ev === 'modal:close') {
                modalEvents.push({
                    event: ev,
                    target: args[0],
                    last: args[1],
                    visibleDuringEvent: args[0] && args[0].isVisible ? args[0].isVisible() : null
                });
            }
            for (const fn of (ncListeners.get(ev) || [])) fn(...args);
        }
    };
    context.Common.Locale = {getCurrentLanguage: () => 'en'};
    context.Common.Views = {};
    context.Common.Utils.importTextType = {DRM: 1, TXT: 2, CSV: 3, Paste: 4, Columns: 5, Data: 6};
    context.Common.Utils.innerWidth = () => 1280;
    context.Common.Utils.innerHeight = () => 800;
    context.Common.Utils.InternalSettings.get = () => 0;
    context.Common.Utils.getPosition = () => ({left: 0, top: 0});
    context.Common.UI.BaseView = BaseView;
    context.Common.UI.isRTL = () => false;
    context.Common.UI.CheckBox = function() {};
    context.Common.UI.InputFieldBtnPassword = function() {
        this.focus = () => focusCalls.push('focus');
        this.checkValidate = () => validateCalls.push('validate');
        this.getValue = () => 'pw';
    };
    context._ = {
        extend: (target, ...sources) => Object.assign(target, ...sources),
        bind: (fn, ctx) => fn.bind(ctx),
        isArray: Array.isArray,
        isNumber: v => typeof v === 'number',
        size: obj => (obj ? Object.keys(obj).length : 0),
        each: (list, fn) => (list || []).forEach(fn),
        indexOf: (arr, item) => (arr ? arr.indexOf(item) : -1),
        find: (arr, fn) => (arr || []).find(fn),
        template: () => data => `<div class="asc-window modal" id="${data.id || ''}"></div>`
    };
    context.define = (deps, factory) => factory();

    vm.runInContext(read('common/main/lib/component/Window.js'), context);
    vm.runInContext(read('common/main/lib/view/OpenDialog.js'), context);

    context.window.Asc = {editor: {_isFullSdkLoadFailed: false}};
    const dlg = new context.Common.Views.OpenDialog({
        type: context.Common.Utils.importTextType.DRM,
        validatePwd: true,
        handler: (...args) => handlerCalls.push(args)
    });
    dlg.on('close', () => closeEvents.push('close'));
    dlg.show();
    assert.equal(maskState.attrs.counter, 1);
    assert.equal(maskState.visible, true);
    assert.equal(dlg.isVisible(), true);

    // Non-SDK error must leave OpenDialog untouched.
    gateway.reportError(-82, openErrorText);
    assert.equal(maskState.attrs.counter, 1);
    assert.equal(dlg.isVisible(), true);

    // Terminal SDK failure closes OpenDialog synchronously with animate=false and clean mask counter.
    context.window.Asc.editor._isFullSdkLoadFailed = true;
    gateway.reportError(-82, openErrorText);
    assert.equal(dlg.options.animate, false);
    assert.equal(dlg._focusTimer, null);
    assert.equal(maskState.attrs.counter, 0);
    assert.equal(maskState.visible, false);
    assert.equal(dlg.isVisible(), false);
    assert.deepEqual(handlerCalls, []);
    assert.deepEqual(closeEvents, []);

    const closeEvent = modalEvents.find(e => e.event === 'modal:close' && e.target === dlg);
    assert.ok(closeEvent);
    assert.equal(closeEvent.last, true);
    assert.equal(closeEvent.visibleDuringEvent, true);

    // Flushing timers must not focus or validate the closed dialog.
    flushTimers();
    assert.deepEqual(focusCalls, []);
    assert.deepEqual(validateCalls, []);

    // Subsequent alert opens and closes with balanced mask counter.
    const alertWin = context.Common.UI.alert({msg: openErrorText, animate: false});
    assert.equal(maskState.attrs.counter, 1);
    assert.equal(maskState.visible, true);
    alertWin.close();
    assert.equal(maskState.attrs.counter, 0);
    assert.equal(maskState.visible, false);
    const alertClose = modalEvents.find(e => e.event === 'modal:close' && e.target === alertWin);
    assert.ok(alertClose && alertClose.last === true);

    // Reopening OpenDialog after terminal SDK failure is blocked.
    const lateDlg = new context.Common.Views.OpenDialog({
        type: context.Common.Utils.importTextType.DRM,
        handler: (...args) => handlerCalls.push(args)
    });
    const timersBefore = timers.size;
    lateDlg.show();
    assert.equal(lateDlg.$window, undefined);
    assert.equal(maskState.attrs.counter, 0);
    assert.equal(timers.size, timersBefore);
});

for (const product of products) {
    const file = product + '/mobile/src/controller/Error.jsx';
    test(file + ' closes encoding popup and drains active and queued dialogs on SDK failure', () => {
        const {context, dialogs, f7Stub} = fixture();
        context.window.Asc = Object.assign(context.Asc, {editor: {_isFullSdkLoadFailed: false}});
        const onError = getHandler(context, file, 'onError', {});

        // Non-SDK critical error leaves existing popup and active/queued dialogs untouched.
        f7Stub.f7.popup.open('.encoding-popup');
        f7Stub.f7.dialog.create({cssClass: 'pwd-err', text: 'txtIncorrectPwd'}).open();
        f7Stub.f7.dialog.create({cssClass: 'dlg-adv-options', text: 'password'}).open();
        onError(-82, critical);
        assert.equal(f7Stub.openPopups.has('.encoding-popup'), true);
        assert.equal(f7Stub.closedPopups.length, 0);
        assert.equal(f7Stub.closedDialogs.length, 0);
        assert.equal(f7Stub.getActiveDialog().cssClass, 'pwd-err');
        assert.equal(f7Stub.getQueuedDialogs().length, 2);

        // Fresh fixture for terminal SDK failure.
        const fail = fixture();
        fail.context.window.Asc = Object.assign(fail.context.Asc, {editor: {_isFullSdkLoadFailed: true}});
        const failOnError = getHandler(fail.context, file, 'onError', {});
        fail.f7Stub.f7.popup.open('.encoding-popup');
        const activePwdErr = fail.f7Stub.f7.dialog.create({cssClass: 'pwd-err', text: 'txtIncorrectPwd'}).open();
        const queuedAdv = fail.f7Stub.f7.dialog.create({cssClass: 'dlg-adv-options', text: 'password'}).open();
        assert.equal(fail.f7Stub.getActiveDialog(), activePwdErr);
        assert.deepEqual(fail.f7Stub.getQueuedDialogs(), [queuedAdv]);

        failOnError(-82, critical);
        assert.deepEqual(fail.f7Stub.closedPopups, [['.encoding-popup', false]]);
        assert.deepEqual(fail.f7Stub.closedDialogs, [
            [activePwdErr.el, false],
            [queuedAdv.el, false]
        ]);
        assert.equal(fail.f7Stub.getActiveDialog().cssClass, 'error-dialog');
        assert.equal(fail.f7Stub.getQueuedDialogs().length, 0);
        assert.deepEqual(fail.dialogs, [openErrorText]);

        // Closing the error dialog leaves no .modal-in elements (hardBack returns true).
        fail.f7Stub.f7.dialog.close(fail.f7Stub.getActiveDialog().el, false);
        assert.equal(fail.f7Stub.$$('.modal-in').length, 0);
    });
}

for (const [product, formatKey] of [
    ['documenteditor', 'TXT'],
    ['spreadsheeteditor', 'CSV']
]) {
    const file = product + '/mobile/src/controller/Encoding.jsx';
    test(file + ' closes popup before state update, ignores events after unmount, and blocks reopen', () => {
        const {context, gateway, hidden} = fixture();
        const order = [];
        context.window.Asc = Object.assign(context.Asc, {
            editor: {_isFullSdkLoadFailed: false},
            c_oAscAdvancedOptionsID: {[formatKey]: formatKey}
        });
        context.f7.popup.close = (selector, animate) => order.push(['popup.close', selector, animate]);
        context.Common.Notifications = {
            on: noop,
            trigger: name => {
                if (name === 'preloader:close') hidden.push('mobile');
            }
        };
        context.Component = class {
            constructor(props) { this.props = props; }
            setState(next) {
                const resolved = typeof next === 'function' ? next(this.state) : next;
                if (!resolved) {
                    return;
                }
                order.push(['setState', {isOpen: resolved.isOpen}]);
                this.state = Object.assign({}, this.state, resolved);
            }
        };

        const src = read(file);
        const classStart = src.indexOf('class EncodingController extends Component {');
        const renderStart = src.indexOf('    render() {', classStart);
        assert.ok(classStart >= 0 && renderStart > classStart, file);
        const classCode = src.slice(classStart, renderStart) + '}\nEncodingController;';
        const EncodingController = vm.runInContext(classCode, context);

        const props = {t: () => ({txtComma: ',', txtSemicolon: ';', txtColon: ':', txtTab: 't', txtSpace: ' '})};
        const advOptions = {
            asc_getRecommendedSettings: () => ({asc_getCodePage: () => 65001, asc_getDelimiter: () => 4}),
            asc_getCodePages: () => []
        };

        const ctrl = new EncodingController(props);
        // Closed controller still closes any pending popup without mutating state.
        ctrl.onFullSdkLoadFailed();
        assert.deepEqual(order, [['popup.close', '.encoding-popup', false]]);
        assert.equal(ctrl.state.isOpen, false);
        order.length = 0;

        ctrl.initEncoding(formatKey, advOptions, 1);
        assert.equal(ctrl.state.isOpen, true);
        assert.equal(hidden.length, 1);
        order.length = 0;

        context.window.Asc.editor._isFullSdkLoadFailed = true;
        gateway.reportError(-82, openErrorText);
        assert.deepEqual(order, [
            ['popup.close', '.encoding-popup', false],
            ['setState', {isOpen: false}]
        ]);
        assert.equal(ctrl.state.isOpen, false);

        // Passive effect in view/Encoding.jsx does not reopen popup after terminal SDK failure.
        const viewSrc = read(product + '/mobile/src/view/Encoding.jsx');
        const effectMatch = viewSrc.match(/useEffect\(\(\) => \{([\s\S]*?)return \(\) => \{/);
        assert.ok(effectMatch, product + ' view/Encoding.jsx useEffect');
        const opened = [];
        context.f7.popup.open = selector => opened.push(selector);
        vm.runInContext(`(() => {${effectMatch[1]}})()`, context);
        assert.deepEqual(opened, []);
        context.window.Asc.editor._isFullSdkLoadFailed = false;
        vm.runInContext(`(() => {${effectMatch[1]}})()`, context);
        assert.deepEqual(opened, ['.encoding-popup']);
        context.window.Asc.editor._isFullSdkLoadFailed = true;

        // initEncoding after SDK failure is a no-op.
        order.length = 0;
        ctrl.initEncoding(formatKey, advOptions, 1);
        assert.equal(ctrl.state.isOpen, false);
        assert.equal(hidden.length, 1);
        assert.deepEqual(order, []);

        // Unmounted controller ignores fullsdkloadfailed.
        context.window.Asc.editor._isFullSdkLoadFailed = false;
        const unmountedCtrl = new EncodingController(props);
        unmountedCtrl.initEncoding(formatKey, advOptions, 1);
        assert.equal(unmountedCtrl.state.isOpen, true);
        order.length = 0;
        unmountedCtrl.componentWillUnmount();
        unmountedCtrl.onFullSdkLoadFailed();
        assert.deepEqual(order, []);
    });
}

test('spreadsheet mobile LongActions cancels pending preloader timer and blocks preloader after SDK failure', () => {
    const file = 'spreadsheeteditor/mobile/src/controller/LongActions.jsx';
    const {context, timers, f7Stub, flushTimers} = fixture();
    context.window.Asc = Object.assign(context.Asc, {editor: {_isFullSdkLoadFailed: false}});
    const src = read(file);
    const start = src.indexOf('    let loadMask = null;');
    const end = src.indexOf('    useEffect(', start);
    assert.ok(start >= 0 && end > start, file);
    const {closePreloader, showLoadMask} = vm.runInContext(
        `(() => {\n${src.slice(start, end)}\nreturn {closePreloader, showLoadMask};\n})()`,
        context
    );

    // closePreloader cancels pending 300ms showTimer before it can open a preloader.
    showLoadMask('Loading', false);
    assert.equal(timers.size, 1);
    closePreloader();
    assert.equal(timers.size, 0);
    flushTimers();
    assert.deepEqual(f7Stub.preloaderCalls, []);

    // Timer callback checks isFullSdkLoadFailed before opening a preloader.
    showLoadMask('Loading', false);
    assert.equal(timers.size, 1);
    context.window.Asc.editor._isFullSdkLoadFailed = true;
    flushTimers();
    assert.deepEqual(f7Stub.preloaderCalls, []);

    // showLoadMask returns early for both immediate and delayed calls after SDK failure.
    showLoadMask('Loading', true);
    showLoadMask('Loading', false);
    assert.equal(timers.size, 0);
    assert.deepEqual(f7Stub.preloaderCalls, []);
});
