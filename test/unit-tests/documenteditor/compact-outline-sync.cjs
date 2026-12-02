/* Run: node test/unit-tests/documenteditor/compact-outline-sync.cjs
 * Production rail and DOM with the SDK callback/outline manager boundary supplied by the fixture.
 * Collaborative heading edits arrive through the SDK outline callbacks.
 */
const assert = require('node:assert/strict');
const shellPage = require('./fixtures/compact-shell-page.cjs');

(async () => {
    const browser = await shellPage.launch();
    const {check, done} = shellPage.checker();
    const open = async () => {
        const page = await shellPage.open(browser);
        await page.evaluate(() => {
            window.headings = ['Heading one', 'Heading two'];
            rail._manager = {
                IsUse: () => true,
                get_ElementsCount: () => headings.length,
                get_Level: () => 0,
                get_Text: index => headings[index],
                isEmptyItem: index => !headings[index],
                goto: () => {}
            };
            rail.refresh();
        });
        return page;
    };
    const labels = page => page.locator('#vo-outline .vo-outline-item').evaluateAll(rows =>
        rows.map(row => ({text: row.textContent, title: row.title})));
    const expected = texts => texts.map(text => ({text, title: text}));
    try {
        await check('ordinary remote edits do not read a thousand numbered headings', async () => {
            const page = await open();
            await page.evaluate(() => {
                headings = Array.from({length: 1000}, (_, i) => (i + 1) + '. Heading');
                rail.refresh();
                window.reads = {count: 0, text: 0};
                const manager = rail._manager;
                const count = manager.get_ElementsCount, text = manager.get_Text;
                manager.get_ElementsCount = () => { reads.count++; return count(); };
                manager.get_Text = i => { reads.text++; return text(i); };
                for (let i = 0; i < 10; i++) ctx.fire('asc_onApplyChanges');
            });
            await shellPage.settle(page);
            assert.deepEqual(await page.evaluate(() => reads), {count: 0, text: 0});
            await page.evaluate(() => {
                headings[500] = '501. Remote heading';
                ctx.fire('asc_onDocumentOutlineUpdateChange', 500);
                ctx.fire('asc_onApplyChanges');
            });
            await shellPage.settle(page);
            assert.deepEqual(await page.evaluate(() => reads), {count: 0, text: 1});
            assert.equal(await page.locator('.vo-outline-item[data-index="500"]').textContent(),
                '501. Remote heading');
            await page.close();
        });

        await check('bulk text refresh visits the heading rows once and preserves focus', async () => {
            const page = await open();
            await page.evaluate(() => {
                headings = Array.from({length: 3002}, (_, i) =>
                    i === 0 || i === 1501 ? '' : 'Heading ' + i);
                rail.refresh();
                window.originalRows = Array.from(document.querySelectorAll('#vo-outline .vo-outline-item'));
                originalRows[1600].focus();
                window.focusedRow = document.activeElement;
                window.queries = 0;
                const find = rail.$list.find;
                rail.$list.find = function () { queries++; return find.apply(this, arguments); };
                headings = headings.map(text => text ? text + ' replaced' : '');
                ctx.fire('asc_onDocumentOutlineUpdate');
            });
            await shellPage.settle(page);
            assert.equal(await page.evaluate(() => queries), 1, 'one lookup for the entire list');
            assert.deepEqual(await labels(page), expected(await page.evaluate(() => headings.filter(Boolean))));
            assert.equal(await page.evaluate(() => Array.from(document.querySelectorAll(
                '#vo-outline .vo-outline-item')).every((row, i) => row === originalRows[i])), true);
            assert.equal(await page.evaluate(() => document.activeElement === focusedRow), true);
            assert.deepEqual(page.errors, []);
            await page.close();
        });

        await check('bulk refresh writes only changed rows and keeps gaps in heading indices', async () => {
            const page = await open();
            await page.evaluate(() => {
                headings = ['', 'One', 'Two', '', 'Three'];
                rail.refresh();
                window.changedRows = [];
                window.observer = new MutationObserver(records => records.forEach(record => {
                    const row = record.target.nodeType === Node.ELEMENT_NODE ?
                        record.target : record.target.parentElement;
                    const item = row.closest('.vo-outline-item');
                    if (item) changedRows.push(item.dataset.index);
                }));
                observer.observe(rail.$list[0], {subtree: true, attributes: true, childList: true,
                    characterData: true});
                headings[2] = '<b>Changed</b>';
                ctx.fire('asc_onDocumentOutlineUpdate');
            });
            await shellPage.settle(page);
            assert.deepEqual(await page.evaluate(() => Array.from(new Set(changedRows))), ['2']);
            assert.deepEqual(await labels(page), expected(['One', '<b>Changed</b>', 'Three']));
            assert.equal(await page.locator('#vo-outline .vo-outline-item b').count(), 0);
            assert.deepEqual(await page.locator('#vo-outline .vo-outline-item').evaluateAll(rows =>
                rows.map(row => row.dataset.index)), ['1', '2', '4']);
            await page.evaluate(() => observer.disconnect());
            await page.close();
        });

        await check('remote typing and deletion update the heading label and tooltip', async () => {
            const page = await open();
            for (const text of ['Heading one remote', 'Heading one remotex', 'Heading one']) {
                await page.evaluate(text => {
                    headings[0] = text;
                    ctx.fire('asc_onDocumentOutlineUpdateChange', 0);
                }, text);
                await shellPage.settle(page);
                assert.deepEqual(await labels(page), expected([text, 'Heading two']));
            }
            assert.deepEqual(page.errors, []);
            await page.close();
        });

        await check('structural outline callbacks share one refresh per frame', async () => {
            const page = await open();
            await page.evaluate(() => {
                window.reads = 0;
                const count = rail._manager.get_ElementsCount;
                rail._manager.get_ElementsCount = function () { reads++; return count(); };
                headings[0] = 'Changed';
                for (let i = 0; i < 10; i++) ctx.fire('asc_onDocumentOutlineUpdateAdd');
                ctx.fire('asc_onDocumentOutlineUpdate');
                ctx.fire('asc_onDocumentOutlineUpdateAdd');
            });
            await shellPage.settle(page);
            assert.equal(await page.evaluate(() => reads), 1);
            assert.deepEqual(await labels(page), expected(['Changed', 'Heading two']));
            await page.close();
        });

        await check('remote empty and new headings update the visible list', async () => {
            const page = await open();
            await page.evaluate(() => {
                headings[0] = '';
                headings.push('New heading');
                ctx.fire('asc_onDocumentOutlineUpdateAdd');
            });
            await shellPage.settle(page);
            assert.deepEqual(await labels(page), expected(['Heading two', 'New heading']));
            assert.deepEqual(await page.locator('#vo-outline .vo-outline-item').evaluateAll(rows =>
                rows.map(row => row.dataset.index)), ['1', '2']);
            await page.close();
        });

        await check('local heading changes keep the existing row', async () => {
            const page = await open();
            await page.evaluate(() => {
                window.firstRow = document.querySelector('#vo-outline .vo-outline-item');
                headings[0] = 'Local change';
                ctx.fire('asc_onDocumentOutlineUpdateChange', 0);
            });
            await shellPage.settle(page);
            assert.deepEqual(await labels(page), expected(['Local change', 'Heading two']));
            assert.equal(await page.evaluate(() =>
                firstRow === document.querySelector('#vo-outline .vo-outline-item')), true);
            await page.close();
        });

        await check('remote text changes preserve heading rows and keyboard focus', async () => {
            const page = await open();
            await page.locator('#vo-outline .vo-outline-item').first().focus();
            await page.evaluate(() => {
                window.focusedRow = document.activeElement;
                ctx.fire('asc_onApplyChanges');
            });
            await shellPage.settle(page);
            assert.equal(await page.evaluate(() => document.activeElement === focusedRow), true,
                'an ordinary paragraph edit preserves focus in the rail');
            await page.evaluate(() => {
                headings[0] = 'Remote heading change';
                ctx.fire('asc_onDocumentOutlineUpdateChange', 0);
            });
            await shellPage.settle(page);
            assert.equal(await page.evaluate(() => document.activeElement === focusedRow), true,
                'a heading text edit also preserves the focused row');
            assert.deepEqual(await labels(page), expected(['Remote heading change', 'Heading two']));
            await page.close();
        });

        await check('advanced mode defers remote changes until the rail returns', async () => {
            const page = await open();
            await page.evaluate(() => {
                shell.advanced = true;
                headings[0] = 'Remote in advanced';
                ctx.fire('asc_onDocumentOutlineUpdateChange', 0);
            });
            await shellPage.settle(page);
            assert.equal(await page.evaluate(() => rail.stale), true);
            assert.deepEqual(await labels(page), expected(['Heading one', 'Heading two']));
            await page.evaluate(() => { shell.advanced = false; rail.onModeChange(); });
            assert.deepEqual(await labels(page), expected(['Remote in advanced', 'Heading two']));
            await page.close();
        });

        await check('startup failure ignores collaborative updates', async () => {
            const page = await open();
            await page.evaluate(() => {
                shell.startupFailed = true;
                headings[0] = 'Ignored';
                ctx.fire('asc_onDocumentOutlineUpdateChange', 0);
            });
            await shellPage.settle(page);
            assert.deepEqual(await labels(page), expected(['Heading one', 'Heading two']));
            await page.close();
        });
    } finally {
        await browser.close();
        done();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
