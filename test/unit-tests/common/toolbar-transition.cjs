'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {once} = require('node:events');
const {test} = require('node:test');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(process.env.WEB_APPS_SOURCE_ROOT || path.join(__dirname, '../../..'));
const transition = '/apps/common/main/lib/mods/transition.js';
const markup = '<div id="fixture"><div class="toolbar"><div class="tabs"><ul>' +
	'<li class="ribtab"><a data-tab="home"></a></li>' +
	'<li class="ribtab"><a data-tab="insert"></a></li></ul></div>' +
	'<div class="box-controls"><div class="box-panels">' +
	'<div class="panel active" data-tab="insert"></div></div></div></div></div>';

test('toolbar transitions', {timeout: 60000}, async (t) => {
	const server = http.createServer((request, response) => {
		const url = new URL(request.url, 'http://localhost');
		if (url.pathname === '/') {
			response.setHeader('Content-Type', 'text/html');
			response.end('<!doctype html><meta charset="utf-8">' + markup);
			return;
		}
		if (url.pathname === '/loading') {
			response.setHeader('Content-Type', 'text/html');
			response.end('<!doctype html><script src="/vendor/jquery/jquery.js"></script>' +
				'<script src="' + transition + '"></script>' +
				'<script>window.early = {state: document.readyState, support: $.support.transition,' +
				'special: !!$.event.special.bsTransitionEnd};</script>');
			return;
		}
		const file = path.resolve(root, '.' + url.pathname);
		if (!['apps', 'vendor'].some(dir => file.startsWith(path.join(root, dir) + path.sep)) ||
			!fs.existsSync(file) || !fs.statSync(file).isFile()) {
			response.writeHead(404).end();
			return;
		}
		response.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : 'text/plain');
		fs.createReadStream(file).pipe(response);
	});
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	t.after(() => new Promise(resolve => {server.close(resolve); server.closeIdleConnections();}));
	const origin = 'http://127.0.0.1:' + server.address().port;
	const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH});
	t.after(() => browser.close());

	async function pageFor(fn) {
		const page = await browser.newPage();
		const errors = [];
		page.on('pageerror', error => errors.push(error.message));
		try {
			await page.goto(origin);
			for (const name of ['jquery', 'underscore', 'backbone']) {
				await page.addScriptTag({url: origin + '/vendor/' + name + '/' + name + '.js'});
			}
			await page.addScriptTag({url: origin + '/vendor/requirejs/require.js'});
			await page.evaluate(async () => {
				window.Common = {UI: {Menu: {Manager: {hideAll() {}}}}};
				require.config({baseUrl: '/apps', waitSeconds: 5});
				define('backbone', [], () => Backbone);
				define('underscore', [], () => _);
				window.load = ids => new Promise((resolve, reject) => require(ids, resolve, reject));
				await load(['common/main/lib/component/BaseView', 'common/main/lib/util/utils',
					'common/main/lib/core/NotificationCenter']);
				window.makeToolbar = () => {
					const view = Object.create(Common.UI.Mixtbar.prototype);
					view.$el = $('#fixture');
					view.el = view.$el[0];
					view.eventsSent = [];
					// The application event bus is outside this component fixture.
					view.fireEvent = name => view.eventsSent.push(name);
					view.afterRender();
					return view;
				};
			});
			await fn(page);
			assert.deepEqual(errors, [], 'uncaught browser errors');
		} finally {
			await page.close();
		}
	}

	await t.test('support and special event exist before DOM ready', async () => {
		const page = await browser.newPage();
		try {
			await page.goto(origin + '/loading');
			const result = await page.evaluate(() => early);
			assert.equal(result.state, 'loading');
			assert.ok(result.support?.end, 'transition support must be available synchronously');
			assert.equal(result.special, true);
		} finally { await page.close(); }
	});

	await t.test('folding immediately after AMD loading does not wait for ready', () => pageFor(async page => {
		const result = await page.evaluate(async () => {
			const original = $.fn.ready;
			const pending = [];
			$.fn.ready = function (callback) { pending.push([this, callback]); return this; };
			let earlyError = null;
			let afterError = null;
			try {
				await load(['common/main/lib/component/Mixtbar']);
				const view = makeToolbar();
				try { view.setFolded(true); } catch (error) { earlyError = error.message; }
				const earlyClasses = $('.toolbar').attr('class');
				const held = pending.length;
				await Promise.all(pending.map(([receiver, callback]) => new Promise((resolve, reject) => {
					original.call(receiver, function ($) {
						try { callback.call(this, $); resolve(); } catch (error) { reject(error); }
					});
				})));
				try { view.setFolded(true); } catch (error) { afterError = error.message; }
				return {earlyError, afterError, earlyClasses, held};
			} finally { $.fn.ready = original; }
		});
		assert.equal(result.afterError, null, 'the control after ready must work');
		assert.equal(result.earlyError, null, `early folding failed: ${result.earlyError}; held=${result.held}`);
		assert.match(result.earlyClasses, /folded/);
		assert.match(result.earlyClasses, /z-clear/);
		assert.doesNotMatch(result.earlyClasses, /expanded/);
	}));

	for (const supported of [true, false]) {
		await t.test('fold/expand/collapse cycles with transitions ' + supported, () => pageFor(async page => {
			const result = await page.evaluate(async supported => {
				if (!supported) {
					const create = document.createElement;
					document.createElement = function (name, ...args) {
						const el = create.call(this, name, ...args);
						if (name === 'bootstrap') Object.defineProperty(el, 'style', {value: {}});
						return el;
					};
				}
				await load(['common/main/lib/component/Mixtbar']);
				await new Promise(resolve => $(resolve));
				const view = makeToolbar();
				const bar = $('.toolbar');
				const states = [];
				const capture = () => ({folded: bar.hasClass('folded'), expanded: bar.hasClass('expanded'),
					clear: bar.hasClass('z-clear')});
				for (let i = 0; i < 3; i++) {
					view.setFolded(true);
					states.push(capture());
					view.expand();
					states.push(capture());
					view.collapse();
					view.expand();
					if (supported) bar.trigger($.support.transition.end);
					states.push(capture());
					view.collapse();
					if (supported) bar.trigger($.support.transition.end);
					states.push(capture());
					view.expand();
					states.push(capture());
					view.setFolded(false);
					if (supported) bar.trigger($.support.transition.end);
					states.push({...capture(), isFolded: view.isFolded, active: view.isTabActive('insert')});
				}
				view.collapse();
				return {states, events: view.eventsSent, clearAfterFullCollapse: bar.hasClass('z-clear'),
					support: $.support.transition};
			}, supported);
			for (let i = 0; i < 3; i++) {
				assert.deepEqual(result.states.slice(i * 6, i * 6 + 6), [
					{folded: true, expanded: false, clear: true},
					{folded: true, expanded: true, clear: false},
					{folded: true, expanded: true, clear: false},
					{folded: true, expanded: false, clear: true},
					{folded: true, expanded: true, clear: false},
					{folded: false, expanded: true, clear: false, isFolded: false, active: true}
				]);
			}
			assert.equal(result.clearAfterFullCollapse, false);
			assert.deepEqual(result.events, Array(7).fill('tab:collapse'));
			if (!supported) assert.equal(result.support, false);
		}));
	}

	await t.test('returning to full mode without an active panel selects the first available tab', () => pageFor(async page => {
		const result = await page.evaluate(async () => {
			await load(['common/main/lib/component/Mixtbar']);
			await new Promise(resolve => $(resolve));
			$('.panel').removeClass('active');
			const view = makeToolbar();
			view.setFolded(true);
			view.setFolded(false);
			return {folded: view.isFolded, activeTabs: view.$tabs.filter('.active').length,
				activePanels: view.$panels.filter('.active').length, homeActive: view.isTabActive('home'), events: view.eventsSent};
		});
		assert.deepEqual(result, {folded: false, activeTabs: 1, activePanels: 0, homeActive: true,
			events: ['tab:active:before', 'tab:active']});
	}));

	await t.test('capability probe preserves native and prefixed event names', () => pageFor(async page => {
		const result = await page.evaluate(async transition => {
			const source = await (await fetch(transition)).text();
			const create = document.createElement;
			const cases = [
				[{}, false],
				[{transition: ''}, {end: 'transitionend'}],
				[{WebkitTransition: ''}, {end: 'webkitTransitionEnd'}],
				[{MozTransition: ''}, {end: 'transitionend'}],
				[{OTransition: ''}, {end: 'oTransitionEnd otransitionend'}],
				[{WebkitTransition: '', transition: ''}, {end: 'webkitTransitionEnd'}]
			];
			try {
				return cases.map(([style, expected]) => {
					document.createElement = function (name, ...args) {
						const el = create.call(this, name, ...args);
						if (name === 'bootstrap') Object.defineProperty(el, 'style', {value: style});
						return el;
					};
					delete $.support.transition;
					delete $.event.special.bsTransitionEnd;
					(0, eval)(source);
					return {actual: $.support.transition ?? null, expected,
						special: $.event.special.bsTransitionEnd?.bindType ?? null};
				});
			} finally { document.createElement = create; }
		}, transition);
		for (const row of result) {
			assert.deepEqual(row.actual, row.expected);
			assert.equal(row.special, row.expected ? row.expected.end : null);
		}
	}));

	await t.test('special event filters children and emulation completes once', () => pageFor(async page => {
		await page.addScriptTag({url: origin + transition});
		await page.evaluate(() => new Promise(resolve => $(resolve)));
		const result = await page.evaluate(() => {
			const parent = $('<div><span></span></div>').appendTo('body');
			const calls = [];
			parent.on('bsTransitionEnd', function (event, arg) {
				calls.push({self: this === parent[0], target: event.target === this, arg});
			});
			parent.find('span').trigger($.support.transition.end, ['child']);
			parent.trigger($.support.transition.end, ['parent']);
			const original = window.setTimeout;
			const timers = [];
			window.setTimeout = callback => { timers.push(callback); return timers.length; };
			try {
				const counts = [];
				for (const realEvent of [false, true]) {
					const element = $('<div>');
					let count = 0;
					element.on('bsTransitionEnd', () => count++).emulateTransitionEnd(150);
					if (realEvent) element.trigger($.support.transition.end);
					timers.shift()();
					counts.push(count);
				}
				return {calls, counts};
			} finally { window.setTimeout = original; }
		});
		assert.deepEqual(result, {calls: [{self: true, target: true, arg: 'parent'}], counts: [1, 1]});
	}));

	for (const supported of [true, false]) {
		await t.test('modal and tooltip complete with transitions ' + supported, () => pageFor(async page => {
			if (!supported) await page.evaluate(() => {
				const create = document.createElement;
				document.createElement = function (name, ...args) {
					const el = create.call(this, name, ...args);
					if (name === 'bootstrap') Object.defineProperty(el, 'style', {value: {}});
					return el;
				};
			});
			for (const name of ['transition', 'modal', 'tooltip']) {
				await page.addScriptTag({url: origin + '/apps/common/main/lib/mods/' + name + '.js'});
			}
			await page.evaluate(() => new Promise(resolve => $(resolve)));
			const result = await page.evaluate(async () => {
				const modal = $('<div class="modal fade"><div class="modal-dialog">' +
					'<div class="modal-content">Example</div></div></div>').appendTo('body');
				const button = $('<button title="Hint">Example</button>').appendTo('body');
				const counts = {modalShown: 0, modalHidden: 0, tipShown: 0, tipHidden: 0};
				const wait = (el, event, action) => new Promise(resolve => {
					el.one(event, resolve); action();
				});
				modal.on('shown.bs.modal', () => counts.modalShown++);
				modal.on('hidden.bs.modal', () => counts.modalHidden++);
				button.on('shown.bs.tooltip', () => counts.tipShown++);
				button.on('hidden.bs.tooltip', () => counts.tipHidden++);
				await wait(modal, 'shown.bs.modal', () => modal.modal({backdrop: false}));
				await wait(modal, 'hidden.bs.modal', () => modal.modal('hide'));
				button.tooltip({trigger: 'manual'});
				await wait(button, 'shown.bs.tooltip', () => button.tooltip('show'));
				await wait(button, 'hidden.bs.tooltip', () => button.tooltip('hide'));
				return {counts, modalHidden: modal.css('display') === 'none',
					tipDetached: $('.tooltip').length === 0};
			});
			assert.deepEqual(result, {counts: {modalShown: 1, modalHidden: 1, tipShown: 1, tipHidden: 1},
				modalHidden: true, tipDetached: true});
		}));
	}
});
