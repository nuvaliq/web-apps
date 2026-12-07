/* Run with Playwright available via PLAYWRIGHT_MODULE or Node module resolution. */
const assert = require('node:assert/strict');
const path = require('node:path');
const {test} = require('node:test');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(__dirname, '../../..');

async function withEditor(desktop, run) {
    const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH});
    try {
        const page = await browser.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.setContent(`<style>
            .hidden, .dropdown-menu { display: none; }
            .open > .dropdown-menu { display: block; }
            .dropdown-menu { position: absolute; height: 56px; overflow: hidden; margin: 0; padding: 0; }
            .font-item { display: block; }
            .ps-scrollbar-x-rail { position: absolute; bottom: 0; }
            .ps-scrollbar-y-rail { position: absolute; right: 0; }
        </style><main></main>`);
        async function load(...files) {
            for (const file of files)
                await page.addScriptTag({path: path.join(root, file)});
        }
        await load('vendor/jquery/jquery.js', 'vendor/underscore/underscore.js', 'vendor/backbone/backbone.js');
        await page.evaluate(desktop => {
            window.define = (dependencies, factory) => factory(...dependencies.map(name => ({backbone: Backbone, underscore: _})[name]));
            window.Asc = {c_oAscWatermarkType: {Image: 1, Text: 2}};
            window.DE = {Views: {CompactWindows: {}}};
            window.PDFE = {Controllers: {}};
            window.Common = {
                UI: {Menu: {Manager: {hideAll() {}}}},
                Views: {},
                Utils: {},
                Controllers: {Desktop: {
                    isActive: () => desktop, isFeatureAvailable: () => false, call: () => 'sprite.png'
                }},
                Locale: {getCurrentLanguage: () => 'en', isCurrentLanguageRtl: () => false},
                localStorage: {getKeysFilter: () => '', getItem: () => null}
            };
            window.requests = [];
            window.XMLHttpRequest = class {
                status = 200;
                open(method, url) { this.url = url; }
                overrideMimeType() {}
                send() {
                    this.finish = this.onload.bind(this);
                    requests.push(this);
                }
                abort() {
                    this.handlersAtAbort = [this.onload, this.onerror, this.onabort];
                    this.aborted = true;
                }
            };
            window.images = [];
            window.Image = class {
                constructor() {
                    const image = document.createElement('canvas');
                    image.width = image.height = 1;
                    Object.defineProperty(image, 'src', {set(path) {
                        image.path = path;
                        image.finish = image.onload.bind(image);
                    }});
                    images.push(image);
                    return image;
                }
            };
        }, desktop);
        await load(
            'apps/common/main/lib/core/NotificationCenter.js',
            'apps/common/main/lib/core/application.js',
            'apps/common/main/lib/util/utils.js',
            'apps/common/main/lib/controller/Scaling.js',
            'apps/common/main/lib/mods/dropdown.js',
            'apps/common/main/lib/mods/tooltip.js',
            'apps/common/main/lib/extend/Bootstrap.js',
            'apps/common/main/lib/component/BaseView.js',
            'vendor/perfect-scrollbar/src/jquery.mousewheel.js',
            'apps/common/main/lib/mods/perfect-scrollbar.js',
            'apps/common/main/lib/component/Scroller.js',
            'apps/common/main/lib/component/ToggleManager.js',
            'apps/common/main/lib/component/Button.js',
            'apps/common/main/lib/component/ComboBox.js',
            'apps/common/main/lib/component/ComboBoxFonts.js',
            'apps/common/main/lib/component/InputField.js',
            'apps/common/main/lib/component/Window.js',
            'apps/common/main/lib/view/SignDialog.js',
            'apps/common/main/lib/controller/Protection.js',
            'apps/documenteditor/main/app/view/ListSettingsDialog.js',
            'apps/documenteditor/main/app/view/CompactWatermark.js',
            'apps/pdfeditor/main/app/controller/Toolbar.js'
        );
        await page.evaluate(() => {
            new Backbone.EventBus();
            window.makeWindow = () => Object.assign(Object.create(Common.UI.Window.prototype), {
                $window: $('<section class="asc-window modal"></section>').appendTo('main'),
                $lastmodal: $(),
                binding: {},
                fireEvent: Backbone.Events.trigger,
                initConfig: {modal: true},
                options: {animate: false}
            });
            window.makePicker = (parent, options) => new Common.UI.ComboBoxFonts(Object.assign({
                el: $('<div>').appendTo(parent), recent: 5
            }, options));
            window.fonts = (...names) => new Common.UI.ComboBoxStore(names.map((name, imgidx) => ({id: name, name, imgidx})));
            window.counts = picker => {
                const count = (object, event) => (object._events?.[event] || []).filter(
                    handler => !picker || handler.context === picker
                ).length;
                return ['fonts:load', 'modal:close', 'menumanager:hideall'].map(
                    event => count(Common.NotificationCenter, event)
                ).concat(picker ? ['add', 'remove', 'reset'].map(event => count(picker.store, event)) : []);
            };
            window.deliver = (request, {alpha = [255], status = 200, response} = {}) => {
                // One pixel per font, with a different alpha value for each row.
                request.response = response === undefined
                    ? Uint8Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, alpha.length, ...alpha).buffer
                    : response;
                request.status = status;
                request.finish();
            };
        });
        const result = await run(page);
        assert.deepEqual(errors, []);
        return result;
    } finally {
        await browser.close();
    }
}

const inEditor = (desktop, run) => withEditor(desktop, page => page.evaluate(run));

test('closing a modal cancels both pickers and leaves the toolbar subscribed', async () => {
    const result = await inEditor(false, async () => {
        const toolbar = makePicker('main');
        const baseline = counts();
        const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
        for (let cycle = 0; cycle < 3; cycle++) {
            const modal = makeWindow();
            const one = makePicker(modal.$window, {hint: 'Font name'});
            const two = makePicker(modal.$window);
            Common.NotificationCenter.trigger('fonts:load', fonts('First'));
            requests.slice(-2).forEach(request => deliver(request));
            const active = one.spriteThumbs;
            one.cmpEl.find('.dropdown-toggle')[0].click();
            const [tile] = one.tiles;
            const scrollbar = one.scroller.cmpEl;
            if (!one.isMenuOpen() || !tile?.isConnected || !active.data || !scrollbar.find('.ps-scrollbar-y-rail').length)
                return {error: 'the open list must have decoded pixels and a scrollbar before closing'};
            Common.NotificationCenter.trigger('fonts:load', fonts('Second'));
            const pending = requests.slice(-2);
            const loader = one._pendingSprite;
            let ticks = 0;
            one._timerSelection = setInterval(() => { ticks++; }, 10);
            let fontUpdates = 0;
            const changeFont = one.onApiChangeFontInternal;
            one.onApiChangeFontInternal = function(name) {
                fontUpdates++;
                return changeFont.call(this, name);
            };
            await wait(25);
            const ticksAtClose = ticks;
            one.onApiChangeFont({get_Name: () => 'New'});
            modal.close(cycle % 2 === 0);
            if (JSON.stringify(counts()) !== JSON.stringify(baseline))
                return {error: 'modal listeners survived close', counts: counts(), baseline};
            one.remove();
            pending.forEach(request => deliver(request));
            one.onApiChangeFont(null);
            const requestsAtClose = requests.length;
            one.fillFonts(fonts('Direct update'));
            await wait(110);
            if (pending.some(request => !request.aborted || request.handlersAtAbort.some(handler => handler !== null)) ||
                requests.length !== requestsAtClose ||
                counts(one).some(Boolean) || counts(two).some(Boolean) ||
                one.store.at(0).get('name') !== 'First' || one.getRawValue() === 'New' ||
                ticksAtClose === 0 || ticks !== ticksAtClose || fontUpdates || one.__nameId || one._timerSelection ||
                loader.xhr || loader.binaryFormat || loader.data || loader.offsets ||
                one.spriteThumbs || active.data || active.offsets || active.binaryFormat ||
                one.tiles.length || tile.parentNode || one.scroller || scrollbar.find('.ps-scrollbar-y-rail').length)
                return {error: 'modal resources survived close or changed after close'};
        }
        const before = requests.length;
        Common.NotificationCenter.trigger('fonts:load', fonts('Live'));
        deliver(requests.at(-1));
        return {newRequests: requests.length - before, live: toolbar.store.at(0).get('name'), listeners: counts(toolbar)};
    });
    assert.deepEqual(result, {newRequests: 1, live: 'Live', listeners: [1, 0, 1, 1, 1, 1]});
});

test('closing a different window preserves the live font picker and hint', async () => {
    const result = await inEditor(false, () => {
        const owner = makeWindow();
        const other = makeWindow();
        const combo = new Common.UI.ComboBox({el: $('<div>').appendTo(owner.$window), hint: 'Font name'});
        const picker = makePicker(owner.$window);
        combo.cmpEl.tooltip('show');
        const tip = combo.cmpEl.data('bs.tooltip').tip();
        const shown = tip.hasClass('in');
        other.close(true);
        const stillShown = tip.hasClass('in');
        Common.NotificationCenter.trigger('fonts:load', fonts('First'));
        const stillSubscribed = requests.length === 1 && picker.$el[0].isConnected;
        owner.close(true);
        return {shown, stillShown, stillSubscribed, afterClose: tip.hasClass('in'), handlers: counts(combo)[1]};
    });
    assert.deepEqual(result, {shown: true, stillShown: true, stillSubscribed: true, afterClose: false, handlers: 0});
});

test('reload and remove invalidate late binary callbacks and release completed transports', async () => {
    const result = await inEditor(false, () => {
        const picker = makePicker('main');
        picker.fillFonts(fonts('Old'));
        const first = requests[0];
        const oldLoader = picker._pendingSprite;
        picker.fillFonts(fonts('New'));
        const current = requests[1];
        const currentLoader = picker._pendingSprite;
        deliver(first);
        const before = picker.store.length;
        picker.updateVisibleFontsTiles(null, 0);
        deliver(current);
        const tile = picker.spriteThumbs.getImage(0);
        picker.fillFonts(fonts('Failed'));
        const failed = requests[2];
        const failLoader = picker._pendingSprite;
        failed.onerror?.call(failed);
        picker.remove();
        return {
            aborted: first.aborted, before, name: picker.store.at(0).get('name'),
            completed: [current.onload, current.onerror, current.onabort, currentLoader.xhr],
            failed: [failed.onload, failed.onerror, failed.onabort, failLoader.xhr],
            old: [oldLoader.xhr, oldLoader.binaryFormat], canvas: tile instanceof HTMLCanvasElement
        };
    });
    assert.deepEqual(result, {
        aborted: true, before: 0, name: 'New', completed: [null, null, null, null],
        failed: [null, null, null, null], old: [null, null], canvas: true
    });
});

test('hiding a window preserves the desktop picker and closing detaches its images', async () => {
    const result = await inEditor(true, () => {
        const modal = makeWindow();
        const picker = makePicker(modal.$window);
        picker.fillFonts(fonts('Ready'));
        const ready = images[0];
        ready.finish();
        const active = picker.spriteThumbs;
        const retained = active.image === ready;
        modal.hide();
        Common.NotificationCenter.trigger('fonts:load', fonts('Pending'));
        const pending = images[1];
        if (!pending) return {error: 'hidden picker did not start a new load'};
        const loader = picker._pendingSprite;
        modal.close(true);
        pending.finish();
        return {
            retained, cancelled: pending.onload === null, src: pending.path,
            released: loader.image === null && active.image === null && picker.spriteThumbs === null,
            name: picker.store.at(0).get('name'), listeners: counts()
        };
    });
    assert.deepEqual(result, {retained: true, cancelled: true, src: 'sprite.png', released: true, name: 'Ready', listeners: [0, 0, 0]});
});

test('a failed desktop image refresh leaves the previous pixels available', async () => {
    const result = await inEditor(true, () => {
        const picker = makePicker('main');
        picker.fillFonts(fonts('Ready'));
        const [ready] = images;
        const ctx = ready.getContext('2d');
        ctx.fillStyle = '#12735a';
        ctx.fillRect(0, 0, 1, 1);
        ready.finish();

        picker.fillFonts(fonts('Failed'));
        const failed = images[1];
        const pending = picker._pendingSprite;
        failed.onerror();
        picker.cmpEl.find('.dropdown-toggle')[0].click();
        const canvas = picker.cmpEl.find('li canvas')[0];
        const rgba = Array.from(canvas.getContext('2d').getImageData(0, 0, 1, 1).data);
        return {rgba, fonts: picker.store.pluck('name'), released: pending.image === null && failed.onload === null && failed.onerror === null};
    });
    assert.deepEqual(result, {rgba: [18, 115, 90, 255], fonts: ['Ready'], released: true});
});

test('closing a bullet list dialog disposes its picker without a DOM mount', async () => {
    const result = await inEditor(false, () => {
        const modal = Object.assign(Object.create(DE.Views.ListSettingsDialog.prototype), makeWindow());
        modal.type = 0;
        modal.cmbFonts = new Common.UI.ComboBoxFonts({el: modal.$window.find('#id-dlg-numbering-font-name')});
        modal.cmbFonts.fillFonts(fonts('Bullet'));
        const pending = requests[0];
        modal.close(true);
        deliver(pending);
        return {counts: counts(modal.cmbFonts), aborted: pending.aborted, size: modal.cmbFonts.store.length};
    });
    assert.deepEqual(result, {counts: [0, 0, 0, 0, 0, 0], aborted: true, size: 0});
});

test('compact watermark abort disposes the picker when Window.close throws before modal:close', async () => {
    const result = await inEditor(false, () => {
        const modal = makeWindow();
        // Direct rendering builds the controls before show initializes $lastmodal.
        delete modal.$lastmodal;
        modal.textControls = [];
        Common.Utils.String = {htmlEncode: value => value};
        Common.Collections = {Fonts: Common.UI.ComboBoxStore};
        Common.util = {LanguageInfo: {getLocalLanguageName: () => ['', 'English']}};
        Common.Views = {AdvancedSettingsWindow: Common.UI.Window.extend({
            onSelectLang() {},
            render() {
                this.$window.html('<div id="vo-wm-fonts"></div><div id="vo-wm-size"></div>');
            }
        })};
        DE.Views.WatermarkSettingsDialog = Common.Views.AdvancedSettingsWindow;
        Common.UI.Button = class {
            cmpEl = $('<button>');
            on() { return this; }
        };
        // Fail after the font picker has been constructed and before render completes.
        const ComboBox = Common.UI.ComboBox;
        Common.UI.ComboBox = new Proxy(ComboBox, {
            construct(Target, args) {
                if (args[0].el.is('#vo-wm-size')) throw new Error('test render failure');
                return new Target(...args);
            }
        });
        const dialog = DE.Views.CompactWatermark.ensure();
        Object.setPrototypeOf(modal, dialog.prototype);
        let failure;
        try { modal.render(); } catch (error) { failure = error.message; }
        const picker = modal.cmbFonts;
        if (!picker) return {failure};
        picker.fillFonts(fonts('Watermark'));
        DE.Views.CompactWatermark.abort();
        deliver(requests[0]);
        return {failure, aborted: requests[0].aborted, counts: counts(picker), size: picker.store.length};
    });
    assert.deepEqual(result, {failure: 'test render failure', aborted: true, counts: [0, 0, 0, 0, 0, 0], size: 0});
});

test('a live toolbar preserves its fonts and preview pixels until a valid refresh arrives', async () => {
    const result = await inEditor(false, () => {
        const picker = makePicker('main', {restoreMenuHeight: false});
        const names = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth', 'Tenth'];
        const selected = 'First';
        picker.fillFonts(fonts(...names));
        deliver(requests[0], {alpha: names.map((_, index) => 51 + index)});
        picker.setRawValue(selected);

        function rowAlpha(name) {
            const canvas = picker.cmpEl.find(`#${name} canvas`)[0];
            return canvas?.getContext('2d').getImageData(0, 0, 1, 1).data[3];
        }

        function previews(first, last) {
            picker.cmpEl.find('.dropdown-toggle')[0].click();
            const initial = rowAlpha(first);
            picker.scroller.scrollTop(224);
            const scrolled = rowAlpha(last);
            const firstDetached = rowAlpha(first) === undefined;
            picker.cmpEl.find('.dropdown-toggle')[0].click();
            return {initial, scrolled, firstDetached, value: picker.getRawValue()};
        }

        const failingResponses = [
            ['network error', request => request.onerror()],
            ['abort', request => request.onabort()],
            ['HTTP 503', request => deliver(request, {status: 503})],
            ['empty response', request => deliver(request, {response: null})],
            ['truncated header', request => deliver(request, {response: new ArrayBuffer(11)})]
        ];
        const kept = [];
        const preserved = picker.spriteThumbs;
        for (const [failure, fail] of failingResponses) {
            picker.fillFonts(fonts('Failed'));
            const request = requests.at(-1);
            const pending = picker._pendingSprite;
            const duringReload = previews('First', 'Tenth');
            fail(request);
            const preservedPreview = picker.spriteThumbs === preserved && picker.store.pluck('name').join(',') === names.join(',');
            kept.push({
                failure, duringReload, preserved: preservedPreview,
                afterFailure: preservedPreview ? previews('First', 'Tenth') : null,
                released: request.onload === null && request.onerror === null && request.onabort === null && pending.xhr === null
            });
        }

        const refreshedNames = names.map(name => `${name}New`);
        picker.fillFonts(fonts(...refreshedNames));
        deliver(requests.at(-1), {alpha: refreshedNames.map((_, index) => 151 + index)});
        return {kept, refreshed: previews('FirstNew', 'TenthNew'), fonts: picker.store.pluck('name')};
    });
    const old = {initial: 51, scrolled: 60, firstDetached: true, value: 'First'};
    for (const {failure, ...state} of result.kept) {
        assert.deepEqual(state, {duringReload: old, afterFailure: old, preserved: true, released: true}, failure);
    }
    assert.deepEqual(result.refreshed, {initial: 151, scrolled: 160, firstDetached: true, value: 'First'});
    assert.deepEqual(result.fonts, ['FirstNew', 'SecondNew', 'ThirdNew', 'FourthNew', 'FifthNew',
        'SixthNew', 'SeventhNew', 'EighthNew', 'NinthNew', 'TenthNew']);
});

async function pauseMenuTimers(page) {
    const time = Date.UTC(2026, 0, 1);
    await page.clock.install({time});
    await page.clock.pauseAt(time + 1000);
}

async function prepareFontMenu(page, inWindow = false) {
    await pauseMenuTimers(page);
    assert.deepEqual(await page.evaluate(inWindow => {
        window.owner = inWindow ? makeWindow() : null;
        window.picker = makePicker(owner ? owner.$window : 'main', {recent: 0});
        picker.fillFonts(fonts('First'));
        deliver(requests.at(-1));
        const toggle = picker.cmpEl.find('.dropdown-toggle')[0];
        toggle.click();
        const opened = picker.isMenuOpen();
        toggle.click();
        window.originalPicker = picker.cmpEl[0];
        return {opened, closed: !picker.isMenuOpen()};
    }, inWindow), {opened: true, closed: true});
}

test('ArrowDown opens and focuses the replacement font menu when a refresh completes first', async () => {
    await withEditor(false, async page => {
        await prepareFontMenu(page);
        await page.evaluate(() => picker.fillFonts(fonts('Refreshed')));
        await page.locator('main input').press('ArrowDown');
        assert.equal(await page.evaluate(() => picker.isMenuOpen()), false);
        await page.evaluate(() => deliver(requests.at(-1)));
        await page.clock.runFor(25);

        const result = await page.evaluate(() => ({
            replaced: !originalPicker.isConnected && picker.cmpEl[0] !== originalPicker,
            open: picker.isMenuOpen(),
            focusedFont: document.activeElement.closest('ul.dropdown-menu') === picker.cmpEl.find('ul')[0]
                ? document.activeElement.closest('li').id : null,
            scrollerAttached: picker.scroller?.cmpEl[0] === picker.cmpEl.find('ul')[0]
        }));
        assert.equal(result.replaced, true);
        assert.equal(result.open, true);
        assert.equal(result.focusedFont, 'Refreshed');
        assert.equal(result.scrollerAttached, true);
    });
});

test('a pending ArrowDown leaves the font menu closed after its window closes', async () => {
    await withEditor(false, async page => {
        await prepareFontMenu(page, true);
        await page.locator('main input').press('ArrowDown');
        assert.equal(await page.evaluate(() => picker.isMenuOpen()), false);
        await page.evaluate(() => owner.close(true));
        await page.clock.runFor(25);

        assert.deepEqual(await page.evaluate(() => ({
            detached: !originalPicker.isConnected,
            open: originalPicker.classList.contains('open'),
            focused: originalPicker.contains(document.activeElement),
            scroller: Boolean(picker.scroller)
        })), {detached: true, open: false, focused: false, scroller: false});
    });
});

test('a pending ArrowDown leaves a refreshed empty font menu closed', async () => {
    await withEditor(false, async page => {
        await prepareFontMenu(page);
        await page.evaluate(() => {
            window.shown = 0;
            picker.on('show:after', () => shown++);
            picker.fillFonts(fonts());
        });
        await page.locator('main input').press('ArrowDown');
        await page.evaluate(() => deliver(requests.at(-1)));
        await page.clock.runFor(25);

        assert.deepEqual(await page.evaluate(() => ({
            replaced: !originalPicker.isConnected && picker.cmpEl[0] !== originalPicker,
            size: picker.store.length,
            open: picker.isMenuOpen(),
            scroller: Boolean(picker.scroller),
            shown
        })), {replaced: true, size: 0, open: false, scroller: false, shown: 0});
    });
});

test('ArrowDown emits show:after once the editable combo box menu opens with a scroller', async () => {
    await withEditor(false, async page => {
        await pauseMenuTimers(page);
        await page.evaluate(() => {
            const combo = new Common.UI.ComboBox({
                el: $('<div>').appendTo('main'), data: [{value: 'Choice', displayValue: 'Choice'}]
            });
            window.shown = [];
            combo.on('show:after', () => shown.push({
                open: combo.isMenuOpen(),
                scrollerAttached: combo.scroller?.cmpEl[0] === combo.cmpEl.find('ul')[0]
            }));
        });
        await page.locator('main input').press('ArrowDown');
        await page.clock.runFor(25);
        assert.deepEqual(await page.evaluate(() => shown), [{open: true, scrollerAttached: true}]);
    });
});

test('the PDF controller fills its empty toolbar and receives a subsequent font update', async () => {
    const result = await inEditor(false, async () => {
        Common.Collections = {Fonts: Common.UI.ComboBoxStore};
        const picker = makePicker('main');
        const toolbar = Object.create(PDFE.Controllers.Toolbar.prototype);
        toolbar.getCollection = () => new Common.UI.ComboBoxStore([
            {id: 'First', name: 'First', imgidx: 0},
            {id: 'Recent', name: 'First', imgidx: 0, cloneid: 'First'}
        ]);
        toolbar.fillFontsStore(picker, {asc_getFontName: () => 'First'});
        deliver(requests[0]);
        await new Promise(resolve => setTimeout(resolve, 125));
        const first = picker.store.pluck('id');
        const selected = picker.getRawValue();
        toolbar.fillFontsStore(picker);
        const duplicate = requests.length;
        Common.NotificationCenter.trigger('fonts:load', fonts('Next'));
        deliver(requests[1]);
        return {first, selected, duplicate, next: picker.store.pluck('id'), counts: counts(picker)};
    });
    assert.deepEqual(result, {first: ['First'], selected: 'First', duplicate: 1, next: ['Next'], counts: [1, 0, 1, 1, 1, 1]});
});

test('the reopened signature dialog applies the keyboard-selected font to the signature', async () => {
    await withEditor(false, async page => {
        await page.evaluate(() => {
            Common.Collections = {Fonts: Common.UI.ComboBoxStore};
            window.signatureCalls = [];
            window.drawnFonts = [];
            window.AscCommon = {CSignatureDrawer: class {
                setText(text, font) {
                    this.text = text;
                    this.font = font;
                    drawnFonts.push([text, font]);
                }
                getImages() { return [`preview:${this.font}`, `signature:${this.font}`]; }
                isValid() { return Boolean(this.text); }
                destroy() {}
            }};
            const callbacks = new Map();
            const protection = Object.assign(Object.create(Common.Controllers.Protection.prototype), {
                fontStore: fonts('Arial', 'Calibri', 'Courier'),
                api: {
                    asc_registerCallback(name, callback) { callbacks.set(name, callback); },
                    asc_unregisterCallback(name) { callbacks.delete(name); },
                    asc_GetDefaultCertificate() {
                        callbacks.get('on_signature_defaultcertificate_ret')({id: 'certificate', name: 'Signer'});
                    },
                    asc_Sign(...args) { signatureCalls.push(args); }
                }
            });
            Common.NotificationCenter.on('window:show', dialog => { window.signatureDialog = dialog; });
            window.openSignature = () => {
                protection.onSignatureSign('line', 100, 30, true);
                deliver(requests.at(-1), {alpha: [51, 101, 151]});
            };
        });

        for (const {prefix, font, action} of [
            {prefix: 'Cal', font: 'Calibri', action: 'cancel'},
            {prefix: 'Cou', font: 'Courier', action: 'ok'}
        ]) {
            await page.evaluate(() => openSignature());
            await page.locator('#id-dlg-sign-name input').fill('Signer');
            const picker = page.locator('#id-dlg-sign-fonts');
            await picker.locator('.dropdown-toggle').click();
            await picker.locator('.dropdown-menu').waitFor({state: 'visible'});
            const input = picker.locator('input');
            await input.fill('');
            await input.pressSequentially(prefix);
            await input.press('Tab');
            assert.equal(await input.inputValue(), font);
            assert.deepEqual(await page.evaluate(() => drawnFonts.at(-1)), ['Signer', font]);
            await page.locator(`.dlg-btn[result=${action}]`).click();
            await picker.waitFor({state: 'detached'});
            assert.deepEqual(await page.evaluate(() => counts(signatureDialog.cmbFonts)), [0, 0, 0, 0, 0, 0]);
        }

        assert.deepEqual(await page.evaluate(() => signatureCalls), [
            ['certificate', 'line', 'preview:Courier', 'signature:Courier']
        ]);
    });
});
