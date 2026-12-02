'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '../../../..');
assert.ok(process.env.SDKJS_ROOT, 'SDKJS_ROOT must point to the SDK source checkout');
const sdkRoot = path.resolve(process.env.SDKJS_ROOT);
const read = file => fs.readFileSync(path.join(sdkRoot, file), 'utf8');

function method(source, startMarker, endMarker) {
    const start = source.indexOf(startMarker);
    const end = source.indexOf(endMarker, start + startMarker.length);
    assert.ok(start >= 0 && end > start, 'Cannot locate SDK or controller method: ' + startMarker);
    return source.slice(start, end).trim().replace(/;$/, '').replace(/^[^=:]+[=:]/, '').trim();
}

const main = fs.readFileSync(path.join(root, 'apps/pdfeditor/main/app/controller/Main.js'), 'utf8');
const onProcessMouse = method(main, 'onProcessMouse: function(data)', 'disableEditing: function(')
    .replace(/,$/, '');
const host = fs.readFileSync(path.join(root, 'apps/api/documents/api.js'), 'utf8');
const processMouse = method(host, 'var _processMouse = function(evt)', 'var _grabFocus = function(data)');
const workEvents = read('common/Drawings/WorkEvents.js');
const viewer = read('pdf/src/viewer.js');
const scroll = read('common/scroll.js');
const api = method(read('pdf/api.js'), 'PDFEditorApi.prototype.OnMouseUp =', '// disable drop');
const viewerUp = method(viewer, 'this.onMouseUp = function(e)', 'this.onMouseMove = function(e)');
const scrollUp = method(scroll, 'ScrollObject.prototype.evt_mouseup = function ( e )',
    'ScrollObject.prototype.evt_mousedown = function ( e )');
const getPosition = method(scroll, 'ScrollObject.prototype.getMousePosition = function ( evt )',
    'ScrollObject.prototype.RecalcScroller = function ( startpos )');
const offLockMouse = method(viewer, 'this.m_oScrollHorApi.offLockMouse = function(evt)',
    'this.m_oScrollHorApi.bind(');
const checkTouch = method(read('common/Scrolls/mobileTouchManagerBase.js'),
    'CMobileTouchManagerBase.prototype.checkTouchEvent = function(e, checkPen)',
    'CMobileTouchManagerBase.prototype.isTouchingInProcess = function()');

// Keep capture, forwarding, coordinate conversion and unlock real; PDF contents and painting are boundaries.
function fixture({owner = 'vertical', pointer = true, zoom = 1, dpr = 1, button = 0,
    hand = false, selection = false, modifiers = {ctrlKey: true, shiftKey: true, altKey: false}} = {}) {
    const calls = {scroll: 0, pdf: 0, file: 0, external: 0, click: 0,
        cleared: [], events: [], positions: [], pointerEnabled: true};
    const browser = {zoom, retinaPixelRatio: dpr, isIE: !pointer};
    const context = {AscCommon: {AscBrowser: browser}, AscBrowser: browser,
        window: {pageXOffset: 0, pageYOffset: 0},
        AnimationType: {NONE: 0, SCROLL_HOVER: 1, ARROW_HOVER: 2},
        clearInterval(id) {calls.cleared.push(id);}, clearTimeout(id) {calls.cleared.push(id);}};
    context.window.AscCommon = context.AscCommon;
    context.window.g_asc_plugins = {
        enablePointerEvents() {calls.pointerEnabled = true;},
        disablePointerEvents() {calls.pointerEnabled = false;},
        onExternalMouseUp() {calls.external++;},
        onPluginEvent() {calls.click++;}
    };
    vm.createContext(context);
    vm.runInContext(workEvents, context, {filename: 'common/Drawings/WorkEvents.js'});
    const common = context.AscCommon;
    const state = context.global_mouseEvent = common.global_mouseEvent;
    const evaluate = source => vm.runInContext('"use strict";(' + source + ')', context);
    const container = {id: 'editor_sdk', rect: {left: 80, top: 60}};
    context.document = {getElementById: () => container};
    context.Common = {Utils: {getBoundingClientRect: element => element.rect}};
    const drawing = {ConvertCoordsFromCursor2: () => ({Page: -1})};
    const doc = {GetDrawingDocument: () => drawing, GetActiveObject: () => null,
        OnMouseUp() {calls.pdf++;}};
    const renderer = {file: {isValid: () => true, isSelectionUse: () => false,
        onMouseUp() {calls.file++;}}, getPDFDoc: () => doc,
        canSelectPageText: () => selection, mouseDownCoords: {X: 100, Y: 100},
        getPageByCoords2: () => ({index: 0, x: 10, y: 20})};
    context.oThis = renderer;
    const editor = {checkLastWork() {}, canEdit: () => false};
    context.Asc = context.window.Asc = {editor};
    renderer.touchManager = {isDesktopMode: true, isTouchingInProcess: () => false};
    renderer.touchManager.checkTouchEvent = evaluate(checkTouch);
    renderer.onMouseUp = evaluate(viewerUp);
    const scrollbar = {settings: {showArrows: false},
        canvas: {tagName: 'CANVAS', offsetLeft: 40, offsetTop: 60, offsetParent: {tagName: 'BODY'}},
        handleEvents(type, event) {calls.scroll++; calls.events.push(event);},
        _MouseArrowHover: () => false, _MouseHoverOnScroller: () => false, _draw() {},
        offLockMouse: evaluate(offLockMouse), onLockMouse() {}};
    const realPosition = evaluate(getPosition);
    scrollbar.getMousePosition = event => {
        const position = realPosition.call(scrollbar, event);
        calls.positions.push({x: position.x, y: position.y});
        return position;
    };
    const isCanvas = owner === 'canvas';
    const sender = {id: isCanvas ? 'canvas_forms' : owner + '_scroll', that: scrollbar};
    const realUp = isCanvas ? renderer.onMouseUp : evaluate(scrollUp);
    common.addMouseEvent(sender, 'up', function(event) {
        if (isCanvas) calls.events.push(event);
        return realUp.call(this, event);
    });
    const controller = {api: {OnMouseUp: evaluate(api), DocumentRenderer: renderer}};
    const process = evaluate(onProcessMouse);
    function startGesture() {
        common.check_MouseDownEvent({clientX: 100, clientY: 100, target: sender,
            button, pointerType: 'mouse', ...modifiers}, false);
        state.LockMouse();
        state.IsPressed = true;
        Object.assign(scrollbar, {mouseDown: true, scrollerMouseDown: true,
            mouseDownArrow: false, scrollTimeout: 77});
        Object.assign(renderer, {isMouseDown: isCanvas, timerScrollSelect: isCanvas ? 99 : -1});
        if (hand) renderer.MouseHandObject = {Active: true, X: state.X, Y: state.Y};
    }
    const processDirect = data => process.call(controller, data);
    const parentContext = {iframe: {getBoundingClientRect: () => ({left: 200, top: 150})},
        _sendCommand(command) {processDirect(command.data);}};
    const hostMouse = vm.runInNewContext('(' + processMouse + ')', parentContext);
    const receive = (x, y) => hostMouse({type: 'mouseup', x, y});
    function snapshot() {
        return JSON.stringify({X: state.X, Y: state.Y, IsLocked: state.IsLocked,
            IsPressed: state.IsPressed, button: state.Button, scroll: calls.scroll,
            pdf: calls.pdf, file: calls.file, external: calls.external, click: calls.click,
            cleared: calls.cleared, positions: calls.positions,
            pointerEnabled: calls.pointerEnabled});
    }
    startGesture();
    return {process: processDirect, receive, startGesture, snapshot, state, common,
        calls, scrollbar, renderer, context, controller, sender};
}

module.exports = {fixture};
