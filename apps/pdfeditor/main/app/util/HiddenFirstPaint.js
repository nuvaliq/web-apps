/* Retry the first PDF paint while animation frames are suspended in a hidden tab.
 * Part of the web-apps fork, AGPL-3.0.
 */
define([], function () {
    'use strict';

    function create(options) {
        var api = options.api;
        var doc = options.document;
        var schedule = options.setInterval || setInterval;
        var cancel = options.clearInterval || clearInterval;
        var intervalMs = options.intervalMs === undefined ? 1000 : options.intervalMs;
        var timer = null;
        var state = 'new';

        function pause() {
            if (timer !== null) {
                cancel(timer);
                timer = null;
            }
        }

        function finishDocument() {
            if (state !== 'watching') return;
            state = 'idle';
            pause();
            doc.removeEventListener('visibilitychange', onVisibilityChange);
        }

        function stop() {
            finishDocument();
            state = 'stopped';
        }

        function tick() {
            if (state !== 'watching') return;
            if (doc.hidden !== true) {
                pause();
                return;
            }
            var renderer = api.getDocumentRenderer();
            if (!renderer) return;
            if (renderer.initPaintDone === true) {
                finishDocument();
                return;
            }
            if (renderer.isDocumentReady !== true) return;
            try {
                api.Resize();
            } catch (error) {
                finishDocument();
                return;
            }
            if (renderer.initPaintDone === true) finishDocument();
        }

        function onVisibilityChange() {
            if (state !== 'watching') return;
            if (doc.hidden !== true) {
                pause();
            } else if (timer === null) {
                timer = schedule(tick, intervalMs);
            }
        }

        function watchDocument() {
            if (state === 'watching' || state === 'stopped') return;
            state = 'watching';
            doc.addEventListener('visibilitychange', onVisibilityChange);
            onVisibilityChange();
        }

        function start() {
            if (state !== 'new' || !api || typeof api.getDocumentRenderer !== 'function') return;
            // Keep the callbacks registered: the SDK dispatches over a live array.
            api.asc_registerCallback('asc_onDocumentContentReady', finishDocument);
            api.asc_registerCallback('asc_onStartAction', function (type, id) {
                if (id === Asc.c_oAscAsyncAction.Open) watchDocument();
            });
            watchDocument();
        }

        return {start: start, stop: stop};
    }

    return {create: create};
});
