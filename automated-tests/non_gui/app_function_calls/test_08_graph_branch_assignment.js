#!/usr/bin/env node
/**
 * test_08_graph_branch_assignment.js - Test graph.js branch identity and swimlane assignment
 *
 * Verifies:
 *   1. getBranchFromDecoration ignores tags, avoids substring false positives, and prefers
 *      existing/non-HEAD local branches over newly checked-out HEAD -> new-branch pointers.
 *   2. drawGraph preserves a commit's original branch (from refs/notes/branchname) when an
 *      unadvanced 0-commit branch (HEAD -> new-branch) points to an older commit on main.
 *   3. Once a new commit is created on new-branch, it receives its own swimlane while the
 *      base commit remains in main's swimlane.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '../../..');
const graphJsPath = path.join(REPO_ROOT, 'graph.js');
const graphCode = fs.readFileSync(graphJsPath, 'utf8');

function extractFunction(name) {
    const match = graphCode.match(new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\([^)]*\\)\\s*\\{'));
    if (!match) throw new Error('Could not find function ' + name + ' in graph.js');
    const start = match.index;
    let openBraces = 0;
    let started = false;
    let end = start;
    for (let i = start; i < graphCode.length; i++) {
        if (graphCode[i] === '{') {
            openBraces++;
            started = true;
        } else if (graphCode[i] === '}') {
            openBraces--;
            if (started && openBraces === 0) {
                end = i + 1;
                break;
            }
        }
    }
    return graphCode.slice(start, end);
}

function createSvgElementMock(drawnImages) {
    const el = {
        fill: () => el,
        stroke: () => el,
        flip: () => el,
        move: (x, y) => { el._pos = { x, y }; return el; },
        id: (id) => { el._id = id; return el; },
        size: (w, h) => { el._size = { w, h }; return el; },
        attr: (k, v) => { el._attrs[k] = v; return el; },
        defs: () => el,
        path: () => el,
        use: () => el,
        line: () => el,
        circle: () => el,
        image: (src) => {
            const img = createSvgElementMock(drawnImages);
            img._src = src;
            img._attrs = {};
            if (drawnImages) drawnImages.push(img);
            return img;
        },
        addTo: () => el
    };
    el._attrs = {};
    return el;
}

function createSandbox(localBranches, currentBranch) {
    const drawnImages = [];
    const elements = new Map();
    const getEl = (id) => {
        if (!elements.has(id)) {
            elements.set(id, { innerHTML: '', innerText: currentBranch, style: {}, src: '' });
        }
        return elements.get(id);
    };

    const sandbox = {
        console: { log: () => {}, warn: console.warn, error: console.error },
        MODE: 'swim-lanes',
        COMPRESS: false,
        DEBUG: false,
        R: 15,
        COL_WIDTH: 25,
        LEFT_OFFSET: 15,
        TOP_OFFSET: 15,
        ROW_HEIGHT: 20,
        IMG_W: 16,
        IMG_H: 16,
        INFINITY: 999999,
        STROKE: { color: '#000', width: 2 },
        PINNED_DISABLED_IMAGE: 'images/pin_disabled.png',
        colorImageNameDefinitions: ['blue', 'green', 'red', 'orange', 'purple'],
        getColorFileName: () => 'images/circle_colors/circle_blue.png',
        branchNames: new Map(),
        mapVisibleBranchToTopCommit: new Map(),
        mapTopCommitToBranchName: new Map(),
        childMap: new Map(),
        nodeMap: new Map(),
        commitArray: [],
        columnOccupiedStateArray: [],
        NUMBER_OF_KNOWN_BRANCHES: 0,
        drawnImages,
        draw: createSvgElementMock(drawnImages),
        state: {
            repoNumber: 0,
            repos: [{ hiddenBranches: [] }],
            graph: { showdate: false, showHiddenBranches: false }
        },
        localState: { stashMap: new Map() },
        util: {
            findObjectIndex: (arr, key, val) => {
                const idx = arr.findIndex(item => item[key] === val);
                return idx === -1 ? NaN : idx;
            }
        },
        opener: {
            window: {
                document: {
                    getElementById: () => ({ innerText: currentBranch })
                }
            },
            gitBranchList: async () => ({ local: localBranches })
        },
        getComputedStyle: () => ({ getPropertyValue: () => 20 }),
        toggleDate: () => {},
        drawNode: () => {},
        showBranch: (branchName) => !sandbox.state.repos[0].hiddenBranches.includes(branchName)
    };

    const mockDoc = {
        querySelector: () => ({}),
        getElementById: (id) => {
            const el = getEl(id);
            if (!el.style.width) el.style.width = 0;
            if (el.offsetWidth === undefined) el.offsetWidth = 100;
            return el;
        }
    };
    sandbox.document = mockDoc;
    sandbox.unsetNodeImageFile = 'images/circle_grey.png';
    sandbox.unadvancedBranchColors = new Map();

    vm.createContext(sandbox);
    const drawGraphStart = graphCode.indexOf('async function drawGraph(');
    const drawBranchHeaderStart = graphCode.indexOf('function drawBranchColorHeader(');
    const populateStart = graphCode.indexOf('async function populateDropboxBranchSelection(');
    if (drawGraphStart === -1 || drawBranchHeaderStart === -1 || populateStart === -1) {
        throw new Error('Could not locate drawGraph / drawBranchColorHeader blocks in graph.js');
    }
    vm.runInContext(graphCode.slice(drawGraphStart, drawBranchHeaderStart), sandbox);
    vm.runInContext(graphCode.slice(drawBranchHeaderStart, populateStart), sandbox);
    return { sandbox, mockDoc };
}

function makeLogRow({ subject, date, decoration, hash, parents, body = '', note = '' }) {
    return `S=${subject} T=${date} D=${decoration} H=${hash} P=${parents.join(' ')} B=${body} N=${note ? note + '\n' : ''}`;
}

async function runTests() {
    // 1. Unit tests for getBranchFromDecoration
    {
        const { sandbox } = createSandbox(['main', 'new-branch', 'remotes/origin/main'], 'new-branch');
        const existing = new Map();

        assert.strictEqual(
            sandbox.getBranchFromDecoration(' (HEAD &#10142; new-branch, main)', ['main', 'new-branch'], existing),
            'main',
            'Should prefer non-HEAD local branch over HEAD -> new-branch when both point to the same commit'
        );

        assert.strictEqual(
            sandbox.getBranchFromDecoration(' (HEAD &#10142; main, remotes/origin/main)', ['main', 'remotes/origin/main'], existing),
            'main',
            'Should prefer local branch over remote branch'
        );

        assert.strictEqual(
            sandbox.getBranchFromDecoration(' (HEAD &#10142; new-branch, tag: v1.0)', ['main', 'new-branch'], existing),
            'new-branch',
            'Should ignore tag: v1.0 and return new-branch'
        );

        assert.strictEqual(
            sandbox.getBranchFromDecoration(' (tag: v1.0-new-branch)', ['main', 'new-branch'], existing),
            '',
            'Should not substring-match branch names inside tag names'
        );
    }

    // 2. Swimlane test: 0-commit branch created at an older commit C on main
    {
        const { sandbox, mockDoc } = createSandbox(['main', 'new-branch'], 'new-branch');
        const splitted = [
            makeLogRow({
                subject: 'E on main',
                date: '2026-12-29T12:00:00+01:00',
                decoration: ' (main)',
                hash: 'eeee',
                parents: ['dddd'],
                note: 'main'
            }),
            makeLogRow({
                subject: 'D on main',
                date: '2026-12-29T11:00:00+01:00',
                decoration: '',
                hash: 'dddd',
                parents: ['cccc'],
                note: 'main'
            }),
            makeLogRow({
                subject: 'C tagged on main',
                date: '2026-12-29T10:00:00+01:00',
                decoration: ' (HEAD &#10142; new-branch, tag: v1.0)',
                hash: 'cccc',
                parents: ['bbbb'],
                note: 'main'
            }),
            makeLogRow({
                subject: 'B on main',
                date: '2026-12-29T09:00:00+01:00',
                decoration: '',
                hash: 'bbbb',
                parents: [],
                note: 'main'
            })
        ];

        const history = splitted.map((_, i) => ({ hash: ['eeee', 'dddd', 'cccc', 'bbbb'][i] }));
        await sandbox.drawGraph(mockDoc, splitted, [], history);

        const commitE = sandbox.nodeMap.get('eeee');
        const commitD = sandbox.nodeMap.get('dddd');
        const commitC = sandbox.nodeMap.get('cccc');
        const commitB = sandbox.nodeMap.get('bbbb');

        assert.strictEqual(commitC.branchName, 'main', 'Commit C must preserve original branch main');
        assert.strictEqual(commitC.x, commitE.x, 'Commit C must stay in main swimlane (same x as E)');
        assert.strictEqual(commitC.x, commitD.x, 'Commit C must stay in main swimlane (same x as D)');
        assert.strictEqual(commitB.x, commitE.x, 'Commit B must stay in main swimlane');
        assert.strictEqual(sandbox.branchNames.has('new-branch'), false, '0-commit new-branch must not allocate a swimlane');
        assert.ok(commitC.decoration.includes('new-branch'), 'Decoration badge on C must still include new-branch');
        assert.strictEqual(commitC.unadvancedBranches.length, 1, 'Commit C should track unadvanced 0-commit branch');
        assert.strictEqual(commitC.unadvancedBranches[0].name, 'new-branch');
        const extraImgs = sandbox.drawnImages.filter(img => img._attrs['pointer-events'] === 'none');
        assert.strictEqual(extraImgs.length, 1, 'Should draw one overlapping indicator circle for 0-commit branch');

        sandbox.drawBranchColorHeader(sandbox.branchNames);
        const colorHeaderHtml = mockDoc.getElementById('colorHeader').innerHTML;
        assert.ok(colorHeaderHtml.includes('new-branch'), 'Color header legend must list 0-commit new-branch');
        assert.ok(colorHeaderHtml.includes(commitC.unadvancedBranches[0].colorFileName), 'Color header legend must use matching circle color for new-branch');
        assert.strictEqual(sandbox.mapVisibleBranchToTopCommit.get('new-branch'), 'cccc', 'Clicking new-branch in legend must jump to base commit C');
        assert.strictEqual(mockDoc.getElementById('headerBranchCircle').src, commitC.unadvancedBranches[0].colorFileName, 'Header branch circle must use unadvanced branch color');
    }

    // 3. Swimlane test: after a new commit F is created on new-branch, F gets its own lane while C stays on main
    {
        const { sandbox, mockDoc } = createSandbox(['main', 'new-branch'], 'new-branch');
        const splitted = [
            makeLogRow({
                subject: 'F on new-branch',
                date: '2026-12-29T13:00:00+01:00',
                decoration: ' (HEAD &#10142; new-branch)',
                hash: 'ffff',
                parents: ['cccc'],
                note: 'new-branch'
            }),
            makeLogRow({
                subject: 'E on main',
                date: '2026-12-29T12:00:00+01:00',
                decoration: ' (main)',
                hash: 'eeee',
                parents: ['dddd'],
                note: 'main'
            }),
            makeLogRow({
                subject: 'D on main',
                date: '2026-12-29T11:00:00+01:00',
                decoration: '',
                hash: 'dddd',
                parents: ['cccc'],
                note: 'main'
            }),
            makeLogRow({
                subject: 'C tagged on main',
                date: '2026-12-29T10:00:00+01:00',
                decoration: ' (tag: v1.0)',
                hash: 'cccc',
                parents: ['bbbb'],
                note: 'main'
            }),
            makeLogRow({
                subject: 'B on main',
                date: '2026-12-29T09:00:00+01:00',
                decoration: '',
                hash: 'bbbb',
                parents: [],
                note: 'main'
            })
        ];

        const history = splitted.map((_, i) => ({ hash: ['ffff', 'eeee', 'dddd', 'cccc', 'bbbb'][i] }));
        await sandbox.drawGraph(mockDoc, splitted, [], history);

        const commitF = sandbox.nodeMap.get('ffff');
        const commitE = sandbox.nodeMap.get('eeee');
        const commitC = sandbox.nodeMap.get('cccc');

        assert.strictEqual(commitF.branchName, 'new-branch', 'Commit F belongs to new-branch');
        assert.strictEqual(commitC.branchName, 'main', 'Base commit C still belongs to main');
        assert.strictEqual(commitC.x, commitE.x, 'Base commit C stays in main swimlane');
        assert.notStrictEqual(commitF.x, commitC.x, 'New commit F gets its own swimlane');
        assert.strictEqual(commitC.unadvancedBranches.length, 0, 'Commit C has no unadvanced branches once F is committed');
        assert.strictEqual(commitF.unadvancedBranches.length, 0, 'Commit F has no unadvanced branches');

        // 4. Tag, HEAD, and branch pill rendering tests
        const tagOnly = JSON.parse(JSON.stringify(sandbox.extractDecorations(' (tag: v1.0)')));
        assert.deepStrictEqual(tagOnly, { head: '', branches: [], tags: ['v1.0'] });

        const mixed = JSON.parse(JSON.stringify(sandbox.extractDecorations(' (HEAD &#10142; main, tag: v1.0, tag: release-2, origin/main)')));
        assert.deepStrictEqual(mixed, {
            head: 'HEAD &#10142; main',
            branches: ['origin/main'],
            tags: ['v1.0', 'release-2']
        });

        const detached = JSON.parse(JSON.stringify(sandbox.extractDecorations(' (HEAD, tag: v1.0)')));
        assert.deepStrictEqual(detached, {
            head: 'HEAD',
            branches: [],
            tags: ['v1.0']
        });

        const branchOnly = JSON.parse(JSON.stringify(sandbox.extractDecorations(' (origin/main, main)', ['main', 'feature/foo', 'remotes/origin/main', 'remotes/upstream/dev'])));
        assert.deepStrictEqual(branchOnly, {
            head: '',
            branches: ['main', 'origin/main'],
            tags: []
        });

        const localFirst = JSON.parse(JSON.stringify(sandbox.extractDecorations(' (origin/main, upstream/dev, feature/foo, main)', ['main', 'feature/foo', 'remotes/origin/main', 'remotes/upstream/dev'])));
        assert.deepStrictEqual(localFirst, {
            head: '',
            branches: ['feature/foo', 'main', 'origin/main', 'upstream/dev'],
            tags: []
        });

        const graphHtml = mockDoc.getElementById('graphContent').innerHTML;
        assert.ok(graphHtml.includes('<div class="tagBox">'), 'Tagged commit must render a .tagBox pill');
        assert.ok(graphHtml.includes('<svg class="tagIcon"'), 'Tag pill must include the SVG tag icon');
        assert.ok(graphHtml.includes('<pre class="tagText">v1.0 &nbsp;</pre>'), 'Tag pill must display the tag name');
        assert.ok(graphHtml.includes('<pre id="desc_cccc" class="decoration"></pre>'), 'Commit must keep desc_cccc element for legend blink');
        assert.ok(graphHtml.includes('<div class="headBox">'), 'HEAD commit must render a .headBox pill');
        assert.ok(graphHtml.includes('<pre class="headText">HEAD &#10142; new-branch &nbsp;</pre>'), 'HEAD pill must display HEAD -> branch');
        assert.ok(graphHtml.includes('<div class="branchBox">'), 'Branch tip commit must render a .branchBox pill');
        assert.ok(graphHtml.includes('<pre class="branchText">main &nbsp;</pre>'), 'Branch pill must display the branch name');

        const mixedHtml = sandbox.parseMessage('aaaa', 'Mixed commit', ' (HEAD &#10142; main, tag: v2.0, origin/main)', false, []);
        assert.ok(mixedHtml.includes('<pre class="headText">HEAD &#10142; main &nbsp;</pre>'), 'Mixed decoration must render HEAD pill');
        assert.ok(mixedHtml.includes('<pre class="branchText">origin/main &nbsp;</pre>'), 'Mixed decoration must render branch pill');
        assert.ok(mixedHtml.includes('<pre class="tagText">v2.0 &nbsp;</pre>'), 'Mixed decoration must render tag pill');
    }

    // 5. Compress mode (git-log-graph) starts at column 0 without shifting right
    {
        const { sandbox, mockDoc } = createSandbox(['main', 'feature'], 'main');
        sandbox.MODE = 'git-log-graph';
        sandbox.state.repos[0].rightAlignGraphText = false;
        const splitted = [
            makeLogRow({
                subject: 'Top on main',
                date: '2026-12-29T15:00:00+01:00',
                decoration: ' (HEAD &#10142; main)',
                hash: '1111',
                parents: ['0000'],
                note: 'main'
            }),
            makeLogRow({
                subject: 'Before merge on main',
                date: '2026-12-29T14:00:00+01:00',
                decoration: '',
                hash: '0000',
                parents: ['ffff'],
                note: 'main'
            }),
            makeLogRow({
                subject: 'Merge feature',
                date: '2026-12-29T13:00:00+01:00',
                decoration: '',
                hash: 'ffff',
                parents: ['eeee', 'dddd'],
                note: 'main'
            }),
            makeLogRow({
                subject: 'On main 2',
                date: '2026-12-29T12:00:00+01:00',
                decoration: '',
                hash: 'eeee',
                parents: ['cccc'],
                note: 'main'
            }),
            makeLogRow({
                subject: 'Feature commit',
                date: '2026-12-29T11:00:00+01:00',
                decoration: ' (feature)',
                hash: 'dddd',
                parents: ['cccc'],
                note: 'feature'
            }),
            makeLogRow({
                subject: 'On main 1',
                date: '2026-12-29T10:00:00+01:00',
                decoration: '',
                hash: 'cccc',
                parents: [],
                note: 'main'
            })
        ];

        const history = splitted.map((_, i) => ({ hash: ['1111', '0000', 'ffff', 'eeee', 'dddd', 'cccc'][i] }));
        await sandbox.drawGraph(mockDoc, splitted, [], history);

        const commitTop = sandbox.nodeMap.get('1111');
        const commitF = sandbox.nodeMap.get('ffff');
        const commitE = sandbox.nodeMap.get('eeee');
        const commitD = sandbox.nodeMap.get('dddd');
        const commitC = sandbox.nodeMap.get('cccc');
        assert.strictEqual(commitTop.x, 0, 'Top commit in compress mode must start at column 0');
        assert.strictEqual(commitF.x, 0, 'Merge commit in compress mode stays in column 0');
        assert.strictEqual(commitE.x, 0, 'Main branch stays in column 0 in compress mode');
        assert.strictEqual(commitD.x, 1, 'Side branch takes column 1 when column 0 is occupied');
        assert.strictEqual(commitC.x, 0, 'Main branch continues in column 0');

        // Verify per-row text offset clears connection spans (merge/branch lines) and narrows back down away from branches
        const renderedHtml = mockDoc.getElementById('graphContent').innerHTML;
        const marginTop = renderedHtml.match(/id="1111" style="margin-left: (\d+)px;"/);
        const marginF = renderedHtml.match(/id="ffff" style="margin-left: (\d+)px;"/);
        const marginD = renderedHtml.match(/id="dddd" style="margin-left: (\d+)px;"/);
        const marginC = renderedHtml.match(/id="cccc" style="margin-left: (\d+)px;"/);
        assert.ok(marginTop && marginF && marginD && marginC, 'Rendered commit rows must have per-row margin-left');
        assert.strictEqual(Number(marginTop[1]), 15 + 1 * 25, 'Row 1111 away from branch/merge span has compact offset');
        assert.strictEqual(Number(marginF[1]), 15 + 2 * 25, 'Merge row F clears connection going to lane 1');
        assert.strictEqual(Number(marginD[1]), 15 + 2 * 25, 'Row D with lanes 0 and 1 active shifts right by one column');
        assert.strictEqual(Number(marginC[1]), 15 + 2 * 25, 'Row C receiving branch from lane 1 clears lane 1');
    }

    // 6. Swim-lanes mode per-repo rightAlignGraphText (defaults to true, can be disabled per repo)
    {
        const { sandbox, mockDoc } = createSandbox(['main', 'feature'], 'main');
        sandbox.MODE = 'swim-lanes';
        // rightAlignGraphText is omitted (not in settings.json) -> defaults to true
        const splitted = [
            makeLogRow({
                subject: 'Top on main',
                date: '2026-12-29T15:00:00+01:00',
                decoration: ' (HEAD &#10142; main)',
                hash: '1111',
                parents: ['0000'],
                note: 'main'
            }),
            makeLogRow({
                subject: 'Before merge on main',
                date: '2026-12-29T14:00:00+01:00',
                decoration: '',
                hash: '0000',
                parents: ['ffff'],
                note: 'main'
            }),
            makeLogRow({
                subject: 'Merge feature',
                date: '2026-12-29T13:00:00+01:00',
                decoration: '',
                hash: 'ffff',
                parents: ['eeee', 'dddd'],
                note: 'main'
            }),
            makeLogRow({
                subject: 'On main 2',
                date: '2026-12-29T12:00:00+01:00',
                decoration: '',
                hash: 'eeee',
                parents: ['cccc'],
                note: 'main'
            }),
            makeLogRow({
                subject: 'Feature commit',
                date: '2026-12-29T11:00:00+01:00',
                decoration: ' (feature)',
                hash: 'dddd',
                parents: ['cccc'],
                note: 'feature'
            }),
            makeLogRow({
                subject: 'On main 1',
                date: '2026-12-29T10:00:00+01:00',
                decoration: '',
                hash: 'cccc',
                parents: [],
                note: 'main'
            })
        ];

        const history = splitted.map((_, i) => ({ hash: ['1111', '0000', 'ffff', 'eeee', 'dddd', 'cccc'][i] }));
        await sandbox.drawGraph(mockDoc, splitted, [], history);

        let renderedHtml = mockDoc.getElementById('graphContent').innerHTML;
        let marginTop = renderedHtml.match(/id="1111" style="margin-left: (\d+)px;"/);
        let marginD = renderedHtml.match(/id="dddd" style="margin-left: (\d+)px;"/);
        assert.ok(marginTop && marginD, 'Rendered commit rows must have margin-left');
        assert.strictEqual(marginTop[1], marginD[1], 'Default rightAlignGraphText in swim-lanes mode aligns all rows to the same right column');

        // Now disable rightAlignGraphText for this repo
        const flowRun = createSandbox(['main', 'feature'], 'main');
        flowRun.sandbox.MODE = 'swim-lanes';
        flowRun.sandbox.state.repos[0].rightAlignGraphText = false;
        await flowRun.sandbox.drawGraph(flowRun.mockDoc, splitted, [], history);

        renderedHtml = flowRun.mockDoc.getElementById('graphContent').innerHTML;
        marginTop = renderedHtml.match(/id="1111" style="margin-left: (\d+)px;"/);
        marginD = renderedHtml.match(/id="dddd" style="margin-left: (\d+)px;"/);
        assert.ok(Number(marginTop[1]) < Number(marginD[1]), 'With rightAlignGraphText=false, top row follows local flow closer to lane 0');

        // Auto-disable rightAlignGraphText if right-aligned text would start behind or extend behind #rightInsert
        const narrowRun = createSandbox(['main', 'feature', 'b3'], 'main');
        narrowRun.sandbox.MODE = 'swim-lanes';
        narrowRun.sandbox.document = narrowRun.mockDoc;
        narrowRun.mockDoc.getElementById('rightInsert').getBoundingClientRect = () => ({ left: 500, width: 180 });
        narrowRun.mockDoc.getElementById('mySvg').getBoundingClientRect = () => ({ left: 20 });
        narrowRun.mockDoc.getElementById('graphContent').querySelectorAll = () => ([
            { getBoundingClientRect: () => ({ right: 560 }) },
            { getBoundingClientRect: () => ({ right: 580 }) },
            { getBoundingClientRect: () => ({ right: 570 }) }
        ]);
        const wideSplitted = [
            ...splitted,
            makeLogRow({
                subject: 'Third branch',
                date: '2026-12-29T09:00:00+01:00',
                decoration: ' (b3)',
                hash: 'bbbb',
                parents: ['cccc'],
                note: 'b3'
            })
        ];
        const wideHistory = wideSplitted.map((_, i) => ({ hash: ['1111', '0000', 'ffff', 'eeee', 'dddd', 'cccc', 'bbbb'][i] }));
        await narrowRun.sandbox.drawGraph(narrowRun.mockDoc, wideSplitted, [], wideHistory);

        assert.strictEqual(narrowRun.sandbox.state.repos[0].rightAlignGraphText, false, 'Auto-disables rightAlignGraphText when text would hide behind #rightInsert');
        assert.strictEqual(narrowRun.mockDoc.getElementById('rightAlignText').checked, false, 'Unchecks #rightAlignText when auto-disabled');
        renderedHtml = narrowRun.mockDoc.getElementById('graphContent').innerHTML;
        marginTop = renderedHtml.match(/id="1111" style="margin-left: (\d+)px;"/);
        marginD = renderedHtml.match(/id="dddd" style="margin-left: (\d+)px;"/);
        assert.ok(Number(marginTop[1]) < Number(marginD[1]), 'Auto-disabled rightAlignGraphText falls back to local flow offsets');

        // When user manually toggles #rightAlignText (allowAutoDisableRightAlign = false), do not reset it
        narrowRun.sandbox.allowAutoDisableRightAlign = false;
        narrowRun.sandbox.state.repos[0].rightAlignGraphText = true;
        narrowRun.mockDoc.getElementById('rightAlignText').checked = true;
        await narrowRun.sandbox.drawGraph(narrowRun.mockDoc, wideSplitted, [], wideHistory);
        assert.strictEqual(narrowRun.sandbox.state.repos[0].rightAlignGraphText, true, 'Manual toggle is preserved and not auto-reset');
        assert.strictEqual(narrowRun.mockDoc.getElementById('rightAlignText').checked, true, 'Checkbox stays checked after manual toggle');
    }

    console.log('PASS: All graph.js branch assignment and swimlane tests passed!');
}

runTests().catch(err => {
    console.error('FAIL:', err);
    process.exit(1);
});
