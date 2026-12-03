
// State
let selectedMonsters = {
    // Gift / Tyrant
    gf_f: null, gf_ff: null, gf_fm: null,
    gf_m: null, gf_mf: null, gf_mm: null,
    // 系統探索の固定枠
    lin_f: null, lin_ff: null, lin_fm: null,
    lin_m: null, lin_mf: null, lin_mm: null,
    // 高潔探索の固定枠
    ns_f: null, ns_ff: null, ns_fm: null,
    ns_m: null, ns_mf: null, ns_mm: null
};

// 系統探索・高潔探索: 育成モンスター (子)。1体でも複数でもよい
let searchChildren = { lin: new Set(), ns: new Set() };

// 高潔探索: 所持しているノーブル (血統ごと)
let ownedNobleMonsters = new Set();
// 高潔探索: 祖父母に未所持 (レンタル) を使うか
let nobleUseRental = true;

// 系統探索: 父親側・母親側の除外
let excludedFatherMonsters = new Set(); // 父親側除外
let excludedMotherMonsters = new Set(); // 母親側除外
let detailExclusionTarget = null; // 'father' or 'mother' (モーダルのターゲット)

// --- Init ---
document.addEventListener('DOMContentLoaded', () => {
    loadFromLocalStorage();
    initBloodlineData(); // 血統データ初期化 (ノーブル判定に使うので先に読む)
    renderMonstersToModal();
    renderDetailExclusionModal();
    updateAllPlaceholders();
    updateDetailExclusionCounts();
    syncSliderLabels();
    initPatchSystem(); // Initialize Data/Patch System
    initNobleData();
    restoreTyrantItems(); // 前回の秘伝・ノーブル入力を復元
    ['secret3', 'secret2', 'noble'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('input', saveTyrantItems);
    });
    SEARCH_TABS.forEach(updateSearchChildUI);
    updateOwnedNobleUI();
});

// --- Tyrant: 秘伝・ノーブル入力の保存 ---
// 復元が終わるまでは保存しない (起動直後の初期値で上書きしないため)
let tyrantItemsRestored = false;

function saveTyrantItems() {
    if (!tyrantItemsRestored) return;
    try {
        localStorage.setItem('mf_sim_tyrant_items', JSON.stringify({
            s3: Number(document.getElementById('secret3').value),
            s2: Number(document.getElementById('secret2').value),
            nobleMode: nobleMode,
            noble: Number(document.getElementById('noble').value) // ★モードなら星数、123モードなら加算値
        }));
    } catch (e) {
        console.error(e); // ストレージが使えない環境でも動作は継続
    }
}

function restoreTyrantItems() {
    const saved = readStoredJSON('mf_sim_tyrant_items');
    if (saved && typeof saved === 'object') {
        const setSlider = (id, v) => {
            const el = document.getElementById(id);
            if (!el || typeof v !== 'number' || !Number.isFinite(v)) return;
            el.value = Math.min(Number(el.max), Math.max(Number(el.min), v));
        };
        setSlider('secret3', saved.s3);
        setSlider('secret2', saved.s2);
        if (saved.nobleMode === 'star' || saved.nobleMode === 'val') toggleNobleMode(saved.nobleMode);
        setSlider('noble', saved.noble);
    }
    syncSliderLabels();
    onNobleInput(document.getElementById('noble').value);
    tyrantItemsRestored = true;
}

function syncSliderLabels() {
    const s3 = document.getElementById('secret3');
    const s2 = document.getElementById('secret2');
    const noble = document.getElementById('noble');

    if (s3) document.getElementById('v3-val').innerText = s3.value;
    if (s2) document.getElementById('v2-val').innerText = s2.value;
    if (noble) document.getElementById('noble-val').innerText = noble.value;
}

// --- Logic Helpers ---

// Get compatibility from matrix. Row: Younger, Col: Older
function getComb(youngerIdx, olderIdx) {
    if (youngerIdx === null || olderIdx === null) return 0;
    if (!COMPATIBILITY_MATRIX[youngerIdx]) return 0;
    return COMPATIBILITY_MATRIX[youngerIdx][olderIdx] || 0;
}

// Calculate total compatibility score
function calculateScore(childId, fId, ffId, fmId, mId, mfId, mmId, sec3, sec2, noble) {
    if (childId === null || fId === null || ffId === null || fmId === null || mId === null || mfId === null || mmId === null) return 0;

    let term1 = getComb(childId, fId);
    let term2 = Math.min(getComb(fId, ffId), getComb(childId, ffId));
    let term3 = Math.min(getComb(fId, fmId), getComb(childId, fmId));
    let term4 = getComb(childId, mId);
    let term5 = Math.min(getComb(mId, mfId), getComb(childId, mfId));
    let term6 = Math.min(getComb(mId, mmId), getComb(childId, mmId));
    let term7 = getComb(fId, mId);

    let base = 224;
    let bonus = (sec2 * 5) + (sec3 * 12.5) + Number(noble);

    return term1 + term2 + term3 + term4 + term5 + term6 + term7 + base + bonus;
}

function getSymbol(score) {
    if (score >= 660) return "👑";
    if (score >= 614) return "☆";
    if (score >= 490) return "◎";
    if (score >= 374) return "○";
    if (score >= 255) return "△";
    return "×";
}

// --- Feature 1: Gift Search ---
function runGiftSearch() {
    const s3 = Number(document.getElementById('secret3').value);
    const s2 = Number(document.getElementById('secret2').value);
    let nobleInput = Number(document.getElementById('noble').value);
    let noble = nobleInput;
    if (nobleMode === 'star') {
        if (nobleInput === 0) noble = 0;
        else noble = currentNobleData[nobleInput] || 0;
    }

    const ids = [selectedMonsters.gf_f, selectedMonsters.gf_ff, selectedMonsters.gf_fm,
    selectedMonsters.gf_m, selectedMonsters.gf_mf, selectedMonsters.gf_mm];

    if (ids.every(x => x !== null)) {
        let results = [];
        MONSTER_NAMES.forEach((name, idx) => {
            let s = calculateScore(idx, ids[0], ids[1], ids[2], ids[3], ids[4], ids[5], s3, s2, noble);
            results.push({ id: idx, name: name, score: s, symbol: getSymbol(s) });
        });
        results.sort((a, b) => b.score - a.score);

        // Prepare context for image saving
        const context = {
            f: ids[0], ff: ids[1], fm: ids[2],
            m: ids[3], mf: ids[4], mm: ids[5],
            s3: s3, s2: s2, noble: noble,
            nobleStar: nobleMode === 'star' ? nobleInput : null // 星数で入力したときは星数で表示
        };

        renderResults('gift-results', results, context);
        scrollToResults(document.getElementById('gift-results'));
        return;
    }

    if (ids.some(x => x === null)) {
        alert("親・祖父母をすべて指定してください");
        return;
    }
}

// =============================================================
// --- 探索タブ共通 (系統探索・高潔探索) ---
// =============================================================
// 育成モンスター(子)を1体以上選び、固定枠以外の親・祖父母を探索する。
//   子1体     : その子の相性値を最大化
//   子2体以上 : 目標相性値「指定なし」→ 選んだ子全員の最低値を最大化
//               目標相性値を指定     → その値以上になる子の数を最大化
// 計算は js/search-engine.js (分枝限定法) で厳密に行う。
//
// タブごとの違い (要素IDの接頭辞 'lin' / 'ns'):
//   系統探索 (lin): 父親側・母親側の除外で候補を絞る
//   高潔探索 (ns) : ノーブルのみ。父母は所持ノーブル、祖父母は各側1体まで未所持(レンタル)可

const SEARCH_TABS = ['lin', 'ns'];
const SEARCH_TARGET_NONE = 349;    // 目標相性値スライダーの左端 = 指定なし
const SEARCH_TARGET_DEFAULT = 420; // 目標相性値の基準
const SLOT_KEYS = ['f', 'ff', 'fm', 'm', 'mf', 'mm'];
const SLOT_LABELS = { f: '父親', ff: '父親側の祖父', fm: '父親側の祖母', m: '母親', mf: '母親側の祖父', mm: '母親側の祖母' };

let activeSearches = { lin: null, ns: null }; // 実行中の探索

// 除外セットに含まれないモンスターIDの一覧
function getValidMonsters(excludedSet) {
    const list = [];
    for (let i = 0; i < MONSTER_NAMES.length; i++) {
        if (!excludedSet || !excludedSet.has(i)) list.push(i);
    }
    return list;
}

// 探索用に相性表を複製 (探索中にパッチを切り替えても結果が混ざらないように)
function snapshotMatrix() {
    return COMPATIBILITY_MATRIX.map(row => row.slice());
}

// 大きな数を「万・億・兆」で表示
function formatJapaneseCount(n) {
    const fmt = (v) => (Math.round(v * 10) / 10).toString();
    if (n >= 1e12) return fmt(n / 1e12) + '兆';
    if (n >= 1e8) return fmt(n / 1e8) + '億';
    if (n >= 1e4) return fmt(n / 1e4) + '万';
    return String(n);
}

function getSlot(tab, key) {
    return selectedMonsters[`${tab}_${key}`];
}

// --- ノーブル・所持状況 ---

// データタブの血統データ (ノーブル列) でノーブルかどうかを判定
function isNobleMonster(id) {
    const name = MONSTER_NAMES[id];
    const data = currentBloodlineData[name];
    return data ? data['ノーブル'] === true : NOBLE_MONSTER_NAMES.includes(name);
}

function getNobleMonsters() {
    return MONSTER_NAMES.map((_, i) => i).filter(isNobleMonster);
}

// 高潔探索の候補と制約
//   レンタルを使う  : 祖父母はノーブル全体から、各側2体のうち1体まで未所持
//   レンタルを使わない: 祖父母も所持ノーブルのみ
function getNobleSearchPool() {
    const nobles = getNobleMonsters();
    const owned = nobles.filter(id => ownedNobleMonsters.has(id));
    const unowned = new Set(nobles.filter(id => !ownedNobleMonsters.has(id)));
    const useRental = nobleUseRental;
    const grandparents = useRental ? nobles : owned;
    const rentalFilter = useRental ? (a, b) => !(unowned.has(a) && unowned.has(b)) : undefined;
    return { nobles, owned, unowned, useRental, grandparents, rentalFilter };
}

// --- 探索条件 ---

// 目標相性値 (子が2体以上で指定ありのときだけ数値、それ以外は null)
function getSearchTarget(tab) {
    if (searchChildren[tab].size < 2) return null;
    const slider = document.getElementById(`${tab}-target-val`);
    const v = slider ? Number(slider.value) : SEARCH_TARGET_NONE;
    return v > SEARCH_TARGET_NONE ? v : null;
}

// 評価方法と評価対象の子
function getSearchObjective(tab) {
    const children = Array.from(searchChildren[tab]).sort((a, b) => a - b);
    const threshold = getSearchTarget(tab);
    if (threshold !== null) return { mode: 'count', children, threshold };
    return { mode: 'min', children, threshold: null };
}

// 各枠の候補 (固定枠はその1体) と祖父母ペアの制約
function buildSearchSpec(tab) {
    const pick = (key, list) => {
        const id = getSlot(tab, key);
        return id !== null ? [id] : list;
    };
    if (tab === 'ns') {
        const pool = getNobleSearchPool();
        return {
            candidates: {
                f: pick('f', pool.owned), ff: pick('ff', pool.grandparents), fm: pick('fm', pool.grandparents),
                m: pick('m', pool.owned), mf: pick('mf', pool.grandparents), mm: pick('mm', pool.grandparents)
            },
            pairFilter: pool.rentalFilter ? { father: pool.rentalFilter, mother: pool.rentalFilter } : null,
            rentalSet: pool.unowned
        };
    }
    const validFather = getValidMonsters(excludedFatherMonsters);
    const validMother = getValidMonsters(excludedMotherMonsters);
    return {
        candidates: {
            f: pick('f', validFather), ff: pick('ff', validFather), fm: pick('fm', validFather),
            m: pick('m', validMother), mf: pick('mf', validMother), mm: pick('mm', validMother)
        },
        pairFilter: null,
        rentalSet: null
    };
}

// 高潔探索の入力チェック。問題があればメッセージを返す
function validateNobleSearch() {
    const pool = getNobleSearchPool();
    if (pool.owned.length === 0) {
        return "所持ノーブルが設定されていません。\n「所持ノーブル」の設定を開いて、所持しているノーブルを選んでください。";
    }
    for (const key of SLOT_KEYS) {
        const id = getSlot('ns', key);
        if (id === null) continue;
        if (!isNobleMonster(id)) {
            return `${SLOT_LABELS[key]}にノーブル以外のモンスター（${MONSTER_NAMES[id]}）が入っています。`;
        }
        if ((key === 'f' || key === 'm') && pool.unowned.has(id)) {
            return `${SLOT_LABELS[key]}（${MONSTER_NAMES[id]}）は未所持です。\n父母には所持しているノーブルだけを使えます。`;
        }
        if (!pool.useRental && pool.unowned.has(id)) {
            return `${SLOT_LABELS[key]}（${MONSTER_NAMES[id]}）は未所持です。\n「レンタルを使用する」がオフのため、祖父母にも所持しているノーブルだけを使えます。`;
        }
    }
    for (const [side, a, b] of [['父親側', 'ff', 'fm'], ['母親側', 'mf', 'mm']]) {
        const x = getSlot('ns', a), y = getSlot('ns', b);
        if (x !== null && y !== null && pool.unowned.has(x) && pool.unowned.has(y)) {
            return `${side}の祖父母に未所持のノーブルが2体入っています。\nレンタルできるのは各側1体までです。`;
        }
    }
    return null;
}

// 総当たりした場合の組合せ数 (祖父/祖母の入れ替えは同一視)
function estimateSearchSpace(spec) {
    const c = spec.candidates;
    const pf = spec.pairFilter || {};
    return c.f.length * c.m.length
        * LineageSearch.countPairs(c.ff, c.fm, pf.father)
        * LineageSearch.countPairs(c.mf, c.mm, pf.mother);
}

// 探索空間の目安を表示
function updateSearchEstimate(tab) {
    const el = document.getElementById(`${tab}-search-space`);
    if (!el || typeof LineageSearch === 'undefined') return;
    if (tab === 'ns' && getNobleSearchPool().owned.length === 0) {
        el.innerText = '所持ノーブルを設定すると探索できます';
        return;
    }
    const space = estimateSearchSpace(buildSearchSpec(tab));
    el.innerText = space > 0
        ? `探索空間: ${space >= 1e4 ? '約' : ''}${formatJapaneseCount(space)}通り`
        : (tab === 'ns'
            ? '探索候補がありません（固定枠と所持ノーブルの設定を確認してください）'
            : '探索候補がありません（除外モンスターの設定を確認してください）');
}

function updateAllSearchEstimates() {
    SEARCH_TABS.forEach(updateSearchEstimate);
}

// --- 目標相性値スライダー ---
function onSearchTargetInput(tab) {
    const slider = document.getElementById(`${tab}-target-val`);
    const disp = document.getElementById(`${tab}-target-val-disp`);
    const note = document.getElementById(`${tab}-target-note`);
    if (!slider) return;
    const v = Number(slider.value);
    const none = v <= SEARCH_TARGET_NONE;
    if (disp) {
        disp.innerText = none ? '指定なし' : String(v);
        disp.classList.toggle('is-none', none);
    }
    if (note) {
        note.innerText = none
            ? '選んだ子全員の最低値が最大になる組合せを探索します'
            : `選んだ子のうち、相性値が${v}以上になる数が最大の組合せを探索します（秘伝・ノーブルの加算なしの値で判定）`;
    }
    updateSearchModeUI(tab);
}

// −/＋ボタン。「指定なし」から＋で基準値 420 へ、最小値から−で「指定なし」へ
function adjustSearchTarget(tab, delta) {
    const slider = document.getElementById(`${tab}-target-val`);
    if (!slider) return;
    let v = Number(slider.value);
    if (v <= SEARCH_TARGET_NONE && delta > 0) {
        v = SEARCH_TARGET_DEFAULT;
    } else {
        v = Math.min(Number(slider.max), Math.max(Number(slider.min), v + delta));
    }
    slider.value = v;
    onSearchTargetInput(tab);
}

// 子の数・目標相性値に応じて表示する項目を切り替える
function updateSearchModeUI(tab) {
    const multi = searchChildren[tab].size >= 2;
    const targetArea = document.getElementById(`${tab}-target-val-area`);
    if (targetArea) targetArea.style.display = multi ? 'block' : 'none';
    // 推奨秘伝数は「最低値 (1体ならその値)」を目標シンボルへ届かせる計算なので、数の最大化では使わない
    const symbolArea = document.getElementById(`${tab}-symbol-area`);
    if (symbolArea) symbolArea.style.display = getSearchTarget(tab) === null ? 'block' : 'none';
}

// 子のアイコンの大きさ。選んだ数が少ないほど大きく表示する
function childIconSizeClass(count) {
    if (count <= 8) return 'icons-xl';
    if (count <= 16) return 'icons-l';
    if (count <= 22) return 'icons-m';
    return 'icons-s';
}

// 育成モンスター(子)ボタンの表示を更新
function updateSearchChildUI(tab) {
    const btn = document.getElementById(`${tab}-child-btn`);
    if (btn) {
        const ids = Array.from(searchChildren[tab]).sort((a, b) => a - b);
        btn.classList.toggle('placeholder', ids.length === 0);
        btn.classList.toggle('multi', ids.length >= 2);
        if (ids.length === 0) {
            btn.innerHTML = '選択';
        } else if (ids.length === 1) {
            const name = MONSTER_NAMES[ids[0]];
            btn.innerHTML = `<img src="images/${name}.png" onerror="this.src=''">${name}`;
        } else {
            const icons = ids.map(id => `<img src="images/${MONSTER_NAMES[id]}.png" title="${MONSTER_NAMES[id]}" onerror="this.src=''">`).join('');
            const label = ids.length === MONSTER_NAMES.length ? `全血統 (${ids.length}体)` : `${ids.length}体`;
            btn.innerHTML = `<div class="child-icons ${childIconSizeClass(ids.length)}">${icons}</div><div class="child-count">${label}</div>`;
        }
    }
    onSearchTargetInput(tab);
}

// 固定枠を父親側・母親側で入れ替える (系統探索は除外設定も入れ替える)
function swapSearchSides(tab) {
    const s = selectedMonsters;
    for (const [a, b] of [['f', 'm'], ['ff', 'mf'], ['fm', 'mm']]) {
        [s[`${tab}_${a}`], s[`${tab}_${b}`]] = [s[`${tab}_${b}`], s[`${tab}_${a}`]];
    }
    if (tab === 'lin') {
        [excludedFatherMonsters, excludedMotherMonsters] = [excludedMotherMonsters, excludedFatherMonsters];
    }
    saveToLocalStorage();
    updateAllPlaceholders();
    updateDetailExclusionCounts();
}

// --- 実行 ---

// 探索結果の位置まで自動でスクロール (別のタブを表示中なら何もしない)
function scrollToResults(container) {
    if (!container || container.offsetParent === null) return;
    container.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// 実行中の探索を止める (discard=true なら結果を表示しない)
function cancelSearch(tab, discard) {
    const runner = activeSearches[tab];
    if (!runner) return;
    runner.discard = !!discard;
    runner.cancel();
}

function runSearch(tab) {
    if (activeSearches[tab]) return; // 実行中

    const objective = getSearchObjective(tab);
    if (objective.children.length === 0) {
        alert("育成モンスター(子)を選択してください");
        return;
    }
    if (tab === 'ns') {
        const problem = validateNobleSearch();
        if (problem) {
            alert(problem);
            return;
        }
    }

    const spec = buildSearchSpec(tab);
    const space = estimateSearchSpace(spec);
    if (space === 0) {
        alert(tab === 'ns'
            ? "探索候補がありません（固定枠と所持ノーブルの設定を確認してください）"
            : "探索候補がありません（除外モンスターの設定を確認してください）");
        return;
    }

    const targetSymbol = Number(document.getElementById(`${tab}-target-symbol`).value);
    const search = LineageSearch.createSearch({
        matrix: snapshotMatrix(),
        children: objective.children,
        mode: objective.mode,
        threshold: objective.threshold || 0,
        candidates: spec.candidates,
        pairFilter: spec.pairFilter || undefined,
        limit: 10
    });

    const loadingDiv = document.getElementById(`${tab}-loading`);
    const resultContainer = document.getElementById(`${tab}-results`);
    const runBtn = document.getElementById(`${tab}-run-btn`);
    const progressText = document.getElementById(`${tab}-progress-text`);
    const progressBar = document.getElementById(`${tab}-progress-bar`);

    resultContainer.innerHTML = '';
    if (runBtn) runBtn.disabled = true;

    const spaceText = formatJapaneseCount(space);
    const setProgress = (ratio, elapsed) => {
        const pct = Math.floor(ratio * 100);
        if (progressBar) progressBar.style.width = `${pct}%`;
        if (progressText) {
            progressText.innerText = `探索中... ${pct}%（探索空間 ${spaceText}通り / ${(elapsed / 1000).toFixed(1)}秒）`;
        }
    };
    setProgress(0, 0);
    // すぐ終わる探索で表示がちらつかないよう、少し待ってから進捗を出す
    const showTimer = setTimeout(() => { loadingDiv.style.display = 'block'; }, 150);

    const runner = LineageSearch.runChunked([search], { onProgress: setProgress });
    activeSearches[tab] = runner;

    const finishUI = () => {
        clearTimeout(showTimer);
        if (activeSearches[tab] !== runner) return;
        activeSearches[tab] = null;
        loadingDiv.style.display = 'none';
        if (runBtn) runBtn.disabled = false;
    };

    runner.promise.then(result => {
        finishUI();
        if (runner.discard) return;

        const items = search.top.items;
        if (items.length === 0) {
            const msg = result.cancelled ? '探索を中止しました。' : '条件を満たす組合せが見つかりませんでした。';
            resultContainer.innerHTML = `<div style="text-align:center; padding:20px; color:#888;">${msg}</div>`;
            scrollToResults(resultContainer);
            return;
        }

        const childCount = objective.children.length;
        const results = items.map(e => {
            const combo = { f: e.f, ff: e.ff, fm: e.fm, m: e.m, mf: e.mf, mm: e.mm };
            let recItems = { s3: 0, s2: 0, noble: 0 };
            let bonus = 0;
            if (objective.mode === 'min') {
                // 秘伝・ノーブルは全員に同じだけ加算されるので、最低値が届けば全員が届く
                const r = calculateItemsForScore(e.p, targetSymbol);
                recItems = { s3: r.s3, s2: r.s2, noble: r.noble };
                bonus = r.totalScore - e.p;
            }
            return { combo, val: e.p, avg: e.s / childCount, items: recItems, bonus };
        });

        renderSearchResults(`${tab}-results`, results, {
            mode: objective.mode,
            children: objective.children,
            threshold: objective.threshold,
            rentalSet: spec.rentalSet,
            filePrefix: tab === 'ns' ? 'noble' : 'lineage',
            cancelled: result.cancelled,
            elapsed: result.elapsed,
            space: space
        });
        scrollToResults(resultContainer);
    }).catch(err => {
        finishUI();
        console.error(err);
        alert("探索中にエラーが発生しました: " + (err && err.message ? err.message : err));
    });
}

// --- 所持ノーブルの設定 ---

function openOwnedModal() {
    renderOwnedModal();
    document.getElementById('owned-modal').classList.add('open');
}

function closeOwnedModal() {
    document.getElementById('owned-modal').classList.remove('open');
}

function toggleOwnedNoble(idx) {
    if (ownedNobleMonsters.has(idx)) {
        ownedNobleMonsters.delete(idx);
    } else {
        ownedNobleMonsters.add(idx);
    }
    saveToLocalStorage();
    renderOwnedModal();
    updateOwnedNobleUI();
}

function setAllOwnedNobles(owned) {
    getNobleMonsters().forEach(id => {
        if (owned) ownedNobleMonsters.add(id);
        else ownedNobleMonsters.delete(id);
    });
    saveToLocalStorage();
    renderOwnedModal();
    updateOwnedNobleUI();
}

function renderOwnedModal() {
    const grid = document.getElementById('owned-grid');
    if (!grid) return;
    const nobles = getNobleMonsters();
    if (nobles.length === 0) {
        grid.innerHTML = '<div style="grid-column:1/-1; text-align:center; color:#888; font-size:0.85rem;">ノーブルのモンスターがいません（データタブの血統データで設定できます）</div>';
        return;
    }
    grid.innerHTML = nobles.map(id => {
        const name = MONSTER_NAMES[id];
        const owned = ownedNobleMonsters.has(id);
        return `
        <div class="modal-item owned-item ${owned ? 'is-owned' : 'is-unowned'}" onclick="toggleOwnedNoble(${id})">
            <img src="images/${name}.png" alt="${name}" style="width:32px; height:32px;">
            <div>${name}</div>
            <div class="owned-state">${owned ? '所持' : '未所持'}</div>
        </div>`;
    }).join('');
}

// 「レンタルを使用する」の切り替え
function setNobleUseRental(checked) {
    nobleUseRental = !!checked;
    saveToLocalStorage();
    updateOwnedNobleUI();
}

// 高潔探索画面の所持状況の表示を更新
function updateOwnedNobleUI() {
    const pool = getNobleSearchPool();
    const rentalBox = document.getElementById('ns-use-rental');
    if (rentalBox) rentalBox.checked = pool.useRental;
    const unownedLabel = document.getElementById('ns-unowned-label');
    if (unownedLabel) {
        unownedLabel.innerText = pool.useRental
            ? '未所持（祖父母のレンタル候補）'
            : '未所持（レンタルを使用しないため探索に使いません）';
    }
    const countEl = document.getElementById('ns-owned-count');
    if (countEl) countEl.innerText = `所持 ${pool.owned.length}体 / 未所持 ${pool.unowned.size}体`;
    const icons = (ids) => ids.length
        ? ids.map(id => `<img src="images/${MONSTER_NAMES[id]}.png" class="owned-icon" title="${MONSTER_NAMES[id]}">`).join('')
        : '<span class="owned-none">なし</span>';
    const ownedEl = document.getElementById('ns-owned-icons');
    if (ownedEl) ownedEl.innerHTML = icons(pool.owned);
    const unownedEl = document.getElementById('ns-unowned-icons');
    if (unownedEl) {
        unownedEl.innerHTML = icons(Array.from(pool.unowned));
        unownedEl.classList.toggle('rental-off', !pool.useRental);
    }
    updateSearchEstimate('ns');
}

// --- UI Helpers ---

function resetInputs(feature) {
    if (feature === 'gift') {
        selectedMonsters.gf_f = null; selectedMonsters.gf_ff = null; selectedMonsters.gf_fm = null;
        selectedMonsters.gf_m = null; selectedMonsters.gf_mf = null; selectedMonsters.gf_mm = null;
        document.getElementById('secret3').value = 0;
        document.getElementById('secret2').value = 0;
        document.getElementById('noble').value = 0;
        document.getElementById('v3-val').innerText = '0';
        document.getElementById('v2-val').innerText = '0';
        onNobleInput(0); // ★モードでも表示を正しく戻す
        document.getElementById('gift-results').innerHTML = '';
    }
    if (SEARCH_TABS.includes(feature)) {
        const tab = feature;
        cancelSearch(tab, true);
        searchChildren[tab].clear();
        SLOT_KEYS.forEach(k => { selectedMonsters[`${tab}_${k}`] = null; });
        document.getElementById(`${tab}-target-val`).value = SEARCH_TARGET_NONE;
        document.getElementById(`${tab}-target-symbol`).value = "999";
        document.getElementById(`${tab}-results`).innerHTML = '';
        updateSearchChildUI(tab);
    }
    saveToLocalStorage();
    updateAllPlaceholders();
}

function switchTab(tabId, navEl) {
    document.querySelectorAll('section').forEach(el => el.classList.remove('active'));
    document.getElementById(tabId).classList.add('active');

    document.querySelectorAll('.nav-item').forEach(el => el.classList.remove('active'));
    navEl.classList.add('active');

    // 他タブでパッチを切り替えた場合に備えて相性表を描き直す
    if (tabId === 'tab-data' && currentDataTab === 'matrix') renderMatrix();
}

let currentModalTarget = null;

function openMonsterModal(slotKey) {
    currentModalTarget = slotKey;
    // 高潔探索の枠はノーブルだけを表示する
    renderMonstersToModal(slotKey.startsWith('ns_') ? 'noble' : 'all');
    document.getElementById('monster-modal').classList.add('open');
}

function closeModal() {
    document.getElementById('monster-modal').classList.remove('open');
}

function selectMonster(idx) {
    if (currentModalTarget) {
        selectedMonsters[currentModalTarget] = idx;
        saveToLocalStorage();
        updateAllPlaceholders();
    }
    closeModal();
}

// 父親側・母親側の除外カウンター更新
function updateDetailExclusionCounts() {
    const fCount = excludedFatherMonsters.size;
    const mCount = excludedMotherMonsters.size;
    const fEl = document.getElementById('exclusion-count-det-f');
    const mEl = document.getElementById('exclusion-count-det-m');
    if (fEl) fEl.innerText = `${fCount}体 除外中`;
    if (mEl) mEl.innerText = `${mCount}体 除外中`;

    const renderIcons = (containerId, targetSet) => {
        const el = document.getElementById(containerId);
        if (!el) return;
        el.innerHTML = Array.from(targetSet).map(id =>
            `<img src="images/${MONSTER_NAMES[id]}.png" class="excluded-icon" title="${MONSTER_NAMES[id]}">`
        ).join('');
    };
    renderIcons('exclusion-icons-det-f', excludedFatherMonsters);
    renderIcons('exclusion-icons-det-m', excludedMotherMonsters);

    updateSearchEstimate('lin');
}

function updateAllPlaceholders() {
    for (let key in selectedMonsters) {
        const idx = selectedMonsters[key];
        const el = document.querySelector(`.monster-btn[data-slot="${key}"]`);
        if (!el) continue;

        if (idx !== null) {
            el.innerHTML = `<img src="images/${MONSTER_NAMES[idx]}.png" onerror="this.src=''">${MONSTER_NAMES[idx]}`;
            el.classList.remove('placeholder');
        } else {
            el.innerHTML = "選択";
            el.classList.add('placeholder');
        }
    }
    updateAllSearchEstimates();
}

// filter: 'all' (全血統) / 'noble' (ノーブルのみ。未所持には印を付ける)
function renderMonstersToModal(filter = 'all') {
    const grid = document.getElementById('modal-grid');
    const nobleOnly = filter === 'noble';
    const title = document.getElementById('monster-modal-title');
    if (title) title.innerText = nobleOnly ? 'ノーブルを選択' : 'モンスターを選択';
    // Add "Empty" option first
    const emptyOption = `
        <div class="modal-item" onclick="selectMonster(null)" style="background:#444; border:1px dashed #777;">
            <div style="display:flex; flex-direction:column; align-items:center; justify-content:center; height:100%;">
                <span style="font-size:1.5rem; color:#aaa;">X</span>
                <span style="font-size:0.7rem;">空欄に戻す</span>
            </div>
        </div>
    `;

    const ids = nobleOnly ? getNobleMonsters() : MONSTER_NAMES.map((_, i) => i);
    const monsterOptions = ids.map(idx => {
        const name = MONSTER_NAMES[idx];
        const unowned = nobleOnly && !ownedNobleMonsters.has(idx);
        return `
        <div class="modal-item ${unowned ? 'is-unowned' : ''}" onclick="selectMonster(${idx})">
            <div>
                <img src="images/${name}.png" alt="${name}" style="width:32px; height:32px; display:block; margin:0 auto;"><br>
                ${name}
                ${unowned ? '<div class="owned-state">未所持</div>' : ''}
            </div>
        </div>`;
    }).join('');

    grid.innerHTML = emptyOption + monsterOptions;
}

// --- Image Saving ---
function saveAsImage(elementId, fileName) {
    const element = document.getElementById(elementId);
    if (!element) return;
    if (typeof html2canvas === 'undefined') {
        alert("画像保存用ライブラリを読み込めませんでした。\nインターネット接続を確認するか、OSのスクリーンショット機能を使用してください。");
        return;
    }

    // Temporarily hide buttons inside the element from screenshot? 
    // Or just let them be visible. User might want to see them.
    // Spec says "capture result". Usually buttons are excluded, but let's keep it simple first.
    // If we want to exclude, we can use 'ignoreElements' callback.

    // Use logging to see what happens
    html2canvas(element, {
        backgroundColor: "#1e1e1e", // Match card-bg or bg-color
        scale: 2, // High res
        logging: false
    }).then(canvas => {
        try {
            const link = document.createElement('a');
            link.download = `${fileName}.png`;
            link.href = canvas.toDataURL();
            link.click();
        } catch (e) {
            if (e.name === "SecurityError") {
                alert("【画像の保存に失敗しました】\n\nローカルファイル(file://)から直接実行している場合、ブラウザのセキュリティ制限により画像を保存できません。\n\n解決策：\n1. ローカルサーバー(VSCodeのLive Server等)を使用する\n2. OSのスクリーンショット機能を使用する");
            } else {
                throw e;
            }
        }
    }).catch(err => {
        console.error("Image save failed:", err);
        const message = String((err && err.message) || err);
        if ((err && err.name === "SecurityError") || message.includes("Tainted")) {
            alert("【画像の保存に失敗しました】\n\nローカルファイル(file://)から直接実行している場合、ブラウザのセキュリティ制限により画像を保存できません。\n\n解決策：\n1. ローカルサーバー(VSCodeのLive Server等)を使用する\n2. OSのスクリーンショット機能を使用する");
        } else {
            alert("画像の保存に失敗しました: " + message);
        }
    });
}

function renderResults(containerId, list, context) {
    const container = document.getElementById(containerId);

    // KEY FIX: The container usually has 'result-grid' class which breaks layout if we add children directly.
    // We remove it from the parent and put it on the inner wrapper.
    container.classList.remove('result-grid');

    let headerHTML = '';
    if (context) {
        headerHTML = `
        <div style="margin-bottom:15px; padding:5px;">
             <div class="result-card-2x3">
                <div class="result-header"> 共通秘伝Ⅲ:${context.s3}　共通秘伝Ⅱ:${context.s2}<br>${context.nobleStar !== null && context.nobleStar !== undefined
                    ? `ノーブル星数:★${context.nobleStar} (${context.noble})`
                    : `ノーブル:${context.noble}`}</div>
                <div class="result-parents-grid">
                    <div class="parent-label">父親側</div>
                    <div class="mini-card"><img src="images/${MONSTER_NAMES[context.f]}.png" onerror="this.src=''"><div>父<br>${MONSTER_NAMES[context.f]}</div></div>
                    <div class="mini-card"><img src="images/${MONSTER_NAMES[context.ff]}.png" onerror="this.src=''"><div>祖父<br>${MONSTER_NAMES[context.ff]}</div></div>
                    <div class="mini-card"><img src="images/${MONSTER_NAMES[context.fm]}.png" onerror="this.src=''"><div>祖母<br>${MONSTER_NAMES[context.fm]}</div></div>
                </div>
                <div class="result-parents-grid">
                    <div class="parent-label">母親側</div>
                    <div class="mini-card"><img src="images/${MONSTER_NAMES[context.m]}.png" onerror="this.src=''"><div>母<br>${MONSTER_NAMES[context.m]}</div></div>
                    <div class="mini-card"><img src="images/${MONSTER_NAMES[context.mf]}.png" onerror="this.src=''"><div>祖父<br>${MONSTER_NAMES[context.mf]}</div></div>
                    <div class="mini-card"><img src="images/${MONSTER_NAMES[context.mm]}.png" onerror="this.src=''"><div>祖母<br>${MONSTER_NAMES[context.mm]}</div></div>
                </div>
            </div>
        </div>`;
    }

    let html = list.map(item => `
        <div class="result-card">
            <img src="images/${item.name}.png" onerror="this.src=''">
            <div>${item.name}</div>
            <div class="result-score">${item.score.toFixed(1)}</div>
            <div class="result-symbol">${item.symbol}</div>
        </div>
    `).join('');

    // Wrap in a capture div (which will have the grid layout) + button
    container.innerHTML = `
        <div id="capture-${containerId}" style="padding:10px; background:#121212;">
            ${headerHTML}
            <div class="result-grid" style="margin-top:0;">${html}</div>
        </div>
        <div style="text-align:center; margin-top:15px;">
            <button class="save-img-btn" onclick="saveAsImage('capture-${containerId}', 'gift_result')">📷 画像を保存</button>
        </div>
    `;
}

// --- 育成モンスター(子)の選択 ---
let childPickMode = 'single'; // 'single': タップした1体を選択 / 'multi': タップで選択・解除
let childModalTab = 'lin';    // どの探索タブの子を選んでいるか

function openChildModal(tab) {
    childModalTab = tab;
    setChildPickMode(searchChildren[tab].size >= 2 ? 'multi' : 'single');
    document.getElementById('child-modal').classList.add('open');
}

function closeChildModal() {
    document.getElementById('child-modal').classList.remove('open');
    saveToLocalStorage();
    updateSearchChildUI(childModalTab);
}

function setChildPickMode(mode) {
    childPickMode = mode;
    document.getElementById('child-pick-single').classList.toggle('active', mode === 'single');
    document.getElementById('child-pick-multi').classList.toggle('active', mode === 'multi');
    document.getElementById('child-multi-tools').style.display = mode === 'multi' ? 'block' : 'none';
    document.getElementById('child-pick-hint').innerText = mode === 'multi'
        ? 'タップして選択/解除'
        : 'タップした1体を選択します';
    renderChildModal();
}

function pickChild(idx) {
    if (childPickMode === 'single') {
        searchChildren[childModalTab] = new Set([idx]);
        closeChildModal();
        return;
    }
    const children = searchChildren[childModalTab];
    if (children.has(idx)) {
        children.delete(idx);
    } else {
        children.add(idx);
    }
    renderChildModal();
}

function selectAllChildren() {
    for (let i = 0; i < MONSTER_NAMES.length; i++) searchChildren[childModalTab].add(i);
    renderChildModal();
}

function clearAllChildren() {
    searchChildren[childModalTab].clear();
    renderChildModal();
}

// モン類ごとの一括選択
const GROUP_INDICES = {
    'inorganic': [20, 31, 11, 4, 3],
    'creation': [12, 9, 27, 29],
    'phantom': [32, 19, 14, 25, 18, 17],
    'demon': [1, 22, 26, 13, 16, 0],
    'beast': [24, 7, 8, 10, 5, 2],
    'monster': [28, 30, 21, 23, 6, 15]
};

function selectGroup(groupKey) {
    const indices = GROUP_INDICES[groupKey];
    if (!indices) return;
    for (let idx of indices) searchChildren[childModalTab].add(idx);
    renderChildModal();
}

function renderChildModal() {
    const grid = document.getElementById('child-grid');
    if (!grid) return;
    const children = searchChildren[childModalTab];
    grid.innerHTML = MONSTER_NAMES.map((name, i) => {
        const selected = children.has(i);
        const style = selected ? 'border:2px solid var(--accent-color); background:#333;' : '';
        return `
        <div class="modal-item" style="${style}" onclick="pickChild(${i})">
            <img src="images/${name}.png" style="width:30px;height:30px;display:block;margin-bottom:2px;">
            <div>${name}</div>
        </div>`;
    }).join('');
    document.getElementById('child-count').innerText = `${children.size}体 選択中`;
}


function saveToLocalStorage() {
    try {
        localStorage.setItem('mf_sim_data', JSON.stringify(selectedMonsters));
        localStorage.setItem('mf_sim_lineage_children', JSON.stringify(Array.from(searchChildren.lin)));
        localStorage.setItem('mf_sim_noble_children', JSON.stringify(Array.from(searchChildren.ns)));
        localStorage.setItem('mf_sim_owned_nobles', JSON.stringify(Array.from(ownedNobleMonsters)));
        localStorage.setItem('mf_sim_noble_use_rental', JSON.stringify(nobleUseRental));
        localStorage.setItem('mf_sim_excluded_father', JSON.stringify(Array.from(excludedFatherMonsters)));
        localStorage.setItem('mf_sim_excluded_mother', JSON.stringify(Array.from(excludedMotherMonsters)));
    } catch (e) {
        console.error(e); // ストレージが使えない環境でも動作は継続
    }
    saveTyrantItems(); // リセットや「タイラントツールへ適用」での変更も保存
}

function isValidMonsterId(v) {
    return Number.isInteger(v) && v >= 0 && v < MONSTER_NAMES.length;
}

// 壊れた保存データがあっても起動処理が止まらないように読み込む
function readStoredJSON(key) {
    try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : null;
    } catch (e) {
        console.error(e);
        return null;
    }
}

function loadFromLocalStorage() {
    const toIdSet = (arr) => new Set(Array.isArray(arr) ? arr.filter(isValidMonsterId) : []);
    let migrated = false;

    const parsed = readStoredJSON('mf_sim_data');
    if (parsed && typeof parsed === 'object') {
        // 既知のスロットのみ、有効なIDだけを復元
        for (const key in selectedMonsters) {
            if (key in parsed) selectedMonsters[key] = isValidMonsterId(parsed[key]) ? parsed[key] : null;
        }
        // 旧バージョンの詳細探索 (なければ補完探索) の入力を系統探索へ引き継ぐ
        if (!('lin_f' in parsed)) {
            const prefix = (isValidMonsterId(parsed.det_child) || !isValidMonsterId(parsed.rev_child)) ? 'det' : 'rev';
            ['f', 'ff', 'fm', 'm', 'mf', 'mm'].forEach(k => {
                const v = parsed[`${prefix}_${k}`];
                selectedMonsters[`lin_${k}`] = isValidMonsterId(v) ? v : null;
            });
            const child = parsed[`${prefix}_child`];
            if (isValidMonsterId(child)) searchChildren.lin = new Set([child]);
            migrated = true;
        }
    }

    const children = readStoredJSON('mf_sim_lineage_children');
    if (children) searchChildren.lin = toIdSet(children);
    const nobleChildren = readStoredJSON('mf_sim_noble_children');
    if (nobleChildren) searchChildren.ns = toIdSet(nobleChildren);
    const owned = readStoredJSON('mf_sim_owned_nobles');
    if (owned) ownedNobleMonsters = toIdSet(owned);
    const useRental = readStoredJSON('mf_sim_noble_use_rental');
    if (typeof useRental === 'boolean') nobleUseRental = useRental;
    const exFData = readStoredJSON('mf_sim_excluded_father');
    if (exFData) excludedFatherMonsters = toIdSet(exFData);
    const exMData = readStoredJSON('mf_sim_excluded_mother');
    if (exMData) excludedMotherMonsters = toIdSet(exMData);

    // 旧バージョンの共通除外 (補完探索・汎用探索) は、父母別の除外が未設定なら両側に引き継ぐ
    const legacyExcluded = readStoredJSON('mf_sim_excluded');
    if (legacyExcluded !== null) {
        const legacy = toIdSet(legacyExcluded);
        if (legacy.size > 0 && excludedFatherMonsters.size === 0 && excludedMotherMonsters.size === 0) {
            excludedFatherMonsters = new Set(legacy);
            excludedMotherMonsters = new Set(legacy);
        }
        try { localStorage.removeItem('mf_sim_excluded'); } catch (e) { console.error(e); }
        migrated = true;
    }

    if (migrated) saveToLocalStorage();
}

function applyToTyrant(combo, items) {
    if (!combo) return;

    // 1. Set Tyrant Feature State
    // 1. Set Tyrant Feature State
    selectedMonsters.gf_f = combo.f;
    // Check for gps array (General Search) or direct props (Optimal Search)
    if (combo.gps && Array.isArray(combo.gps) && combo.gps.length === 4) {
        selectedMonsters.gf_ff = combo.gps[0];
        selectedMonsters.gf_fm = combo.gps[1];
        selectedMonsters.gf_mf = combo.gps[2];
        selectedMonsters.gf_mm = combo.gps[3];
    } else {
        selectedMonsters.gf_ff = combo.ff;
        selectedMonsters.gf_fm = combo.fm;
        selectedMonsters.gf_mf = combo.mf;
        selectedMonsters.gf_mm = combo.mm;
    }
    selectedMonsters.gf_m = combo.m;

    // 2. Fix Noble Mode if needed
    if (nobleMode === 'star') {
        toggleNobleMode('val'); // Force switch to 123 mode
    }

    // 3. Set Items if present
    if (items) {
        document.getElementById('secret3').value = items.s3 || 0;
        document.getElementById('secret2').value = items.s2 || 0;
        document.getElementById('noble').value = items.noble || 0;
    } else {
        document.getElementById('secret3').value = 0;
        document.getElementById('secret2').value = 0;
        document.getElementById('noble').value = 0;
    }

    // 3. Update UI
    saveToLocalStorage();
    updateAllPlaceholders();
    syncSliderLabels();

    // 4. Switch Tab
    const giftTab = document.querySelector('a[onclick*="tab-gift"]');
    if (giftTab) giftTab.click();

    // 5. 計算して結果までスクロール (結果の先頭に適用した組合せと秘伝数が表示される)
    setTimeout(() => {
        runGiftSearch();
    }, 300);
}

// --- Top 10 & Tab Helpers ---

function calculateItemsForScore(currentScore, targetScore) {
    if (targetScore === 999 || currentScore >= targetScore) {
        return { s3: 0, s2: 0, noble: 0, totalScore: currentScore };
    }
    let diff = targetScore - currentScore;
    let s3Part = diff * (12 / 25);
    let s2Part = diff * (1 / 25);
    let n3 = Math.round(s3Part / 12.5);
    let n2 = Math.round(s2Part / 5);

    // Optimization to reduce items if possible (consistent with existing logic)
    let currentCover = (n3 * 12.5) + (n2 * 5);
    let remainder = diff - currentCover;
    let nn = Math.ceil(remainder);
    if (nn < 0) nn = 0;
    if ((n3 * 12.5) + (n2 * 5) + nn < diff) {
        nn = Math.ceil(diff - ((n3 * 12.5) + (n2 * 5)));
    }
    return {
        s3: n3, s2: n2, noble: nn,
        totalScore: currentScore + (n3 * 12.5) + (n2 * 5) + nn
    };
}

window.showResultTab = function (containerId, tabName) {
    const bestDiv = document.getElementById(`${containerId}-best`);
    const top10Div = document.getElementById(`${containerId}-top10`);
    if (bestDiv) bestDiv.style.display = 'none';
    if (top10Div) top10Div.style.display = 'none';

    const tabs = document.querySelectorAll(`#${containerId}-tabs .sub-tab`);
    tabs.forEach(t => t.classList.remove('active'));

    const targetDiv = document.getElementById(`${containerId}-${tabName}`);
    if (targetDiv) targetDiv.style.display = 'block';

    const activeTab = document.querySelector(`#${containerId}-tabs .sub-tab[onclick*="'${tabName}'"]`);
    if (activeTab) activeTab.classList.add('active');
}

// --- 系統探索・高潔探索の結果表示 ---
// results: [{ combo: {f, ff, fm, m, mf, mm}, val, avg, items: {s3, s2, noble}, bonus }]
// meta:    { mode: 'min'|'count', children: [...], threshold, rentalSet, filePrefix, cancelled, elapsed, space }
//          rentalSet があれば、その血統を「レンタル」(未所持) として表示する
function renderSearchResults(containerId, results, meta) {
    const container = document.getElementById(containerId);
    const K = meta.children.length;
    const isCount = meta.mode === 'count';
    const childSet = new Set(meta.children);
    const imgOf = (id) => `images/${MONSTER_NAMES[id]}.png`;

    // 対象の子
    const targetsLine = () => {
        if (K === 1) {
            const c = meta.children[0];
            return `<div class="result-target-line"><span>育成モンスター:</span><img src="${imgOf(c)}" onerror="this.src=''"><span>${MONSTER_NAMES[c]}</span></div>`;
        }
        if (K === MONSTER_NAMES.length) {
            return `<div class="result-target-line">対象: 全血統 (${K}体)</div>`;
        }
        const icons = meta.children.map(c => `<img src="${imgOf(c)}" title="${MONSTER_NAMES[c]}" onerror="this.src=''">`).join('');
        return `<div class="result-target-line ${childIconSizeClass(K)}"><span>対象 ${K}体:</span>${icons}</div>`;
    };

    // 評価値の見出し (推奨秘伝がある場合は加算後の値)
    const headline = (r) => {
        if (isCount) {
            return `条件達成 <span class="result-big">${r.val}</span> / ${K}体 <span class="result-sub">(目標 ${meta.threshold}〜 / 平均 ${r.avg.toFixed(1)})</span>`;
        }
        const v = r.val + r.bonus;
        if (K === 1) {
            return `${getSymbol(v)} <span class="result-big">${v.toFixed(1)}</span>`;
        }
        return `最低保証 ${getSymbol(v)} <span class="result-big">${v.toFixed(1)}</span> <span class="result-sub">(対象平均 ${(r.avg + r.bonus).toFixed(1)})</span>`;
    };

    const itemsBlock = (r) => {
        if (!(r.bonus > 0)) return '';
        return `
        <div style="margin-top:10px; padding-top:10px; border-top:1px dashed #444; font-size:0.9rem; text-align:center;">
            <div>推奨共通秘伝数・加算値${K > 1 ? '（選んだ子全員に加算）' : ''}</div>
            <div style="color:var(--accent-color); font-weight:bold; margin-top:5px;">
                共通秘伝Ⅲ：${r.items.s3}個, 共通秘伝Ⅱ：${r.items.s2}個, ノーブル秘伝：${r.items.noble}
            </div>
        </div>`;
    };

    const rentalSet = meta.rentalSet || null;
    const filePrefix = meta.filePrefix || 'lineage';
    const miniCard = (id, label) => {
        const rental = rentalSet && rentalSet.has(id);
        return `<div class="mini-card${rental ? ' rental' : ''}">${rental ? '<span class="rental-badge">レンタル</span>' : ''}<img src="${imgOf(id)}" onerror="this.src=''"><div>${label}<br>${MONSTER_NAMES[id]}</div></div>`;
    };

    const card = (r, cardId, showTargets) => `
        <div id="${cardId}" class="result-card-2x3">
            <div class="result-header">
                ${showTargets ? targetsLine() : ''}
                ${headline(r)}
            </div>
            <div class="result-parents-grid">
                <div class="parent-label">父親側</div>
                ${miniCard(r.combo.f, '父')}${miniCard(r.combo.ff, '祖父')}${miniCard(r.combo.fm, '祖母')}
            </div>
            <div class="result-parents-grid">
                <div class="parent-label">母親側</div>
                ${miniCard(r.combo.m, '母')}${miniCard(r.combo.mf, '祖父')}${miniCard(r.combo.mm, '祖母')}
            </div>
            ${itemsBlock(r)}
        </div>`;

    const actions = (r, captureId, fileName) => `
        <div class="result-actions">
            <button class="mini-action-btn"
                onclick='applyToTyrant(${JSON.stringify(r.combo)}, ${JSON.stringify(r.items)})'>
                タイラントツールへ適用
            </button>
            <button class="save-img-btn" style="margin-top:0;" onclick="saveAsImage('${captureId}', '${fileName}')">📷 画像を保存</button>
        </div>`;

    // 最適な組合せでの全モンスター相性一覧
    const best = results[0];
    const c = best.combo;
    const scoreList = MONSTER_NAMES.map((name, id) => ({
        id, name,
        base: calculateScore(id, c.f, c.ff, c.fm, c.m, c.mf, c.mm, 0, 0, 0)
    })).sort((a, b) => b.base - a.base);
    const gridHTML = scoreList.map(item => {
        const shown = item.base + best.bonus;
        const highlight = childSet.has(item.id) && (!isCount || item.base >= meta.threshold);
        return `
            <div class="result-card ${highlight ? 'designated-highlight' : ''}">
                <img src="${imgOf(item.id)}" onerror="this.src=''">
                <div>${item.name}</div>
                <div class="result-score">${shown.toFixed(1)}</div>
                <div class="result-symbol">${getSymbol(shown)}</div>
            </div>`;
    }).join('');

    const bestCapture = `${containerId}-capture`;
    const bestTab = `
        <div id="${bestCapture}" style="padding:10px; background:#121212;">
            ${card(best, `${containerId}-best-card`, true)}
            <div style="margin-top:20px; font-size:0.9rem; color:#aaa; text-align:center;">
                全モンスター相性一覧${best.bonus > 0 ? '（推奨秘伝込み）' : ''}
            </div>
            <div class="result-grid">${gridHTML}</div>
        </div>
        ${actions(best, bestCapture, `${filePrefix}_best`)}`;

    const top10Tab = results.map((r, i) => {
        const cardId = `${containerId}-top10-${i}`;
        return `<div style="position:relative;">
            <div style="position:absolute; top:5px; left:5px; font-weight:bold; color:#888; z-index:10;">#${i + 1}</div>
            ${card(r, cardId, K === 1)}
            ${actions(r, cardId, `${filePrefix}_top${i + 1}`)}
        </div>`;
    }).join('');

    // 探索状況 (中止時は暫定結果である旨を表示)
    let statusHTML = '';
    if (meta.cancelled) {
        statusHTML = `<div class="search-status warn">⚠ 探索を中止しました。表示は途中までの暫定結果です。</div>`;
    } else if (meta.space) {
        statusHTML = `<div class="search-status">探索空間 ${formatJapaneseCount(meta.space)}通りを厳密に探索しました（${(meta.elapsed / 1000).toFixed(2)}秒）</div>`;
    }

    container.innerHTML = `
        ${statusHTML}
        <div id="${containerId}-tabs" class="sub-tabs">
            <div class="sub-tab active" onclick="showResultTab('${containerId}', 'best')">最適となる組合せ</div>
            <div class="sub-tab" onclick="showResultTab('${containerId}', 'top10')">上位10件の組合せ</div>
        </div>
        <div id="${containerId}-best">${bestTab}</div>
        <div id="${containerId}-top10" style="display:none;">${top10Tab}</div>
    `;
}

// --- Data / Patching System ---

let ORIGINAL_MATRIX = null;
let patchData = {}; // Key: "childIdx-parentIdx", Value: diff (number)
let isPatchActive = true;
let isOverlayVisible = false;
let currentEditTarget = null; // {c, p}

function initPatchSystem() {
    // 1. Capture Original
    if (typeof structuredClone === 'function') {
        ORIGINAL_MATRIX = structuredClone(COMPATIBILITY_MATRIX);
    } else {
        // Fallback for older browsers
        ORIGINAL_MATRIX = JSON.parse(JSON.stringify(COMPATIBILITY_MATRIX));
    }

    // 2. Load Data
    const savedPatch = readStoredJSON('mf_sim_patch_data');
    if (savedPatch) patchData = sanitizePatchData(savedPatch) || {};

    const savedOverlay = localStorage.getItem('mf_sim_overlay_visible');
    if (savedOverlay) {
        isOverlayVisible = (savedOverlay === 'true');
    }

    // 3. Apply Patch
    // Default Active on load? Yes "Auto load last applied..." implies active.
    applyPatchToMatrix();

    // 4. Update UI
    document.getElementById('overlay-toggle').checked = isOverlayVisible;
    updateOverlayUI();
    renderMatrix();

    // Init state
    currentDataTab = 'matrix';
}

let currentDataTab = 'matrix'; // 'matrix' or 'noble'

// パッチデータ {"子-親": 差分} のうち有効なエントリだけを残す。オブジェクトでなければ null
function sanitizePatchData(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    const clean = {};
    for (const key in obj) {
        const parts = key.split('-');
        if (parts.length !== 2) continue;
        const c = Number(parts[0]), p = Number(parts[1]);
        const diff = Number(obj[key]);
        if (isValidMonsterId(c) && isValidMonsterId(p) && Number.isFinite(diff) && diff !== 0) {
            clean[`${c}-${p}`] = diff;
        }
    }
    return clean;
}

// ノーブル秘伝データ {星数: 加算値} を検証して既定値に上書きしたものを返す。不正なら null
function sanitizeNobleData(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    const clean = JSON.parse(JSON.stringify(DEFAULT_NOBLE_DATA));
    let found = 0;
    for (const key in obj) {
        const star = Number(key);
        const val = Number(obj[key]);
        if (Number.isInteger(star) && star >= 1 && star <= 36 && Number.isFinite(val)) {
            clean[star] = val;
            found++;
        }
    }
    return found > 0 ? clean : null;
}

function applyPatchToMatrix() {
    // Reset to Original
    for (let i = 0; i < MONSTER_NAMES.length; i++) {
        for (let j = 0; j < MONSTER_NAMES.length; j++) {
            COMPATIBILITY_MATRIX[i][j] = ORIGINAL_MATRIX[i][j];
        }
    }

    const body = document.body;
    const statusText = document.getElementById('patch-status-text');
    const toggleBtn = document.getElementById('patch-toggle-btn');

    if (isPatchActive) {
        // Apply Diffs
        for (let key in patchData) {
            const [c, p] = key.split('-').map(Number);
            const diff = Number(patchData[key]);
            if (isValidMonsterId(c) && isValidMonsterId(p) && Number.isFinite(diff)) {
                COMPATIBILITY_MATRIX[c][p] += diff;
            }
        }
        body.classList.add('patch-active');
        if (statusText) statusText.innerText = "パッチ適用中";
        if (statusText) statusText.style.color = "var(--accent-color)";
        if (toggleBtn) toggleBtn.classList.add('on');
    } else {
        body.classList.remove('patch-active');
        if (statusText) statusText.innerText = "パッチOFF";
        if (statusText) statusText.style.color = "#aaa";
        if (toggleBtn) toggleBtn.classList.remove('on');
    }

    // Update Matrix View if visible?
    // Optimization: only if data tab is active? 
    // Just render it.
    const matrixTable = document.getElementById('matrix-table');
    if (matrixTable && matrixTable.offsetParent !== null) {
        renderMatrix();
    }
}

function togglePatchActive() {
    isPatchActive = !isPatchActive;
    applyPatchToMatrix();
}

function toggleOverlaySetting() {
    const cb = document.getElementById('overlay-toggle');
    isOverlayVisible = cb.checked;
    localStorage.setItem('mf_sim_overlay_visible', isOverlayVisible);
    updateOverlayUI();
}

function updateOverlayUI() {
    const overlay = document.getElementById('patch-overlay');
    if (isOverlayVisible) {
        overlay.style.display = 'flex';
    } else {
        overlay.style.display = 'none';
    }
}

function renderMatrix() {
    const table = document.getElementById('matrix-table');
    if (!table) return;

    // Header
    let html = '<thead><tr><th class="corner">子\\親</th>';
    MONSTER_NAMES.forEach(name => {
        html += `<th><img src="images/${name}.png" style="width:20px;"></th>`;
    });
    html += '</tr></thead><tbody>';

    // Body
    MONSTER_NAMES.forEach((childName, cIdx) => {
        html += `<tr>`;
        // Row Header
        html += `<th class="row-header"><img src="images/${childName}.png" style="width:20px;"></th>`;

        MONSTER_NAMES.forEach((parentName, pIdx) => {
            const currentVal = COMPATIBILITY_MATRIX[cIdx][pIdx];
            const originalVal = ORIGINAL_MATRIX[cIdx][pIdx];
            const diff = currentVal - originalVal;

            // Diff display
            let diffHTML = '';
            // Only show diff if patch is active AND there is a diff
            if (isPatchActive && diff !== 0) {
                const sign = diff > 0 ? '+' : '';
                const cls = diff < 0 ? 'neg' : '';
                diffHTML = `<span class="diff-val ${cls}">(${sign}${diff})</span>`;
            } else if (patchData[`${cIdx}-${pIdx}`] && !isPatchActive) {
                // Show that a patch exists but inactive? (Optional)
                // User asked: "view change amount... (0) -> +n"
                // Let's stick to current active value state.
            }

            // Cell color?
            // User requested: "視覚的にわかりやすく" (visually clear)
            // Maybe colorize based on value?
            // High value = Gold/Yellow?
            let bgStyle = '';
            if (currentVal >= 30) bgStyle = 'background:rgba(255,215,0, 0.1);';
            if (currentVal >= 35) bgStyle = 'background:rgba(255,215,0, 0.2);';
            if (currentVal < 20) bgStyle = 'background:rgba(255,0,0, 0.1);';

            html += `<td class="matrix-cell" style="${bgStyle}" onclick="openEditModal(${cIdx}, ${pIdx})">
                ${currentVal}
                ${diffHTML}
            </td>`;
        });
        html += `</tr>`;
    });
    html += '</tbody>';
    table.innerHTML = html;
}

// --- Edit Logic ---

function openEditModal(c, p) {
    currentEditTarget = { c, p };
    const currentVal = COMPATIBILITY_MATRIX[c][p];

    document.getElementById('edit-target-label').innerText = `${MONSTER_NAMES[c]} (子) × ${MONSTER_NAMES[p]} (親)`;
    document.getElementById('edit-child-img').src = `images/${MONSTER_NAMES[c]}.png`;
    document.getElementById('edit-parent-img').src = `images/${MONSTER_NAMES[p]}.png`;

    document.getElementById('edit-val-input').value = currentVal;

    document.getElementById('edit-value-modal').classList.add('open');
}

function closeEditModal() {
    document.getElementById('edit-value-modal').classList.remove('open');
    currentEditTarget = null;
}

function confirmEditValue() {
    if (!currentEditTarget) return;
    const { c, p } = currentEditTarget;
    const rawInput = String(document.getElementById('edit-val-input').value).trim();
    const inputVal = Number(rawInput);
    if (rawInput === '' || !Number.isFinite(inputVal)) {
        alert("数値を入力してください");
        return;
    }

    // Calculate Diff relative to ORIGINAL
    const originalVal = ORIGINAL_MATRIX[c][p];
    const diff = inputVal - originalVal;

    const key = `${c}-${p}`;
    if (diff === 0) {
        delete patchData[key];
    } else {
        patchData[key] = diff;
    }

    // Save
    try { localStorage.setItem('mf_sim_patch_data', JSON.stringify(patchData)); } catch (e) { console.error(e); }

    // 編集結果を確認できるよう、パッチOFF中ならONにしてから適用する
    // (旧実装は true にした直後に togglePatchActive() で false に戻していた)
    isPatchActive = true;
    applyPatchToMatrix();

    closeEditModal();
}

function resetEditValue() {
    if (!currentEditTarget) return;
    const { c, p } = currentEditTarget;
    document.getElementById('edit-val-input').value = ORIGINAL_MATRIX[c][p];
}

function resetPatch() {
    if (currentDataTab === 'noble') {
        if (!confirm("ノーブル秘伝のデータをリセットし、初期値に戻しますか？")) return;
        resetNobleData();
    } else {
        if (!confirm("現在のパッチを全てリセットし、元の数値に戻しますか？")) return;
        patchData = {};
        localStorage.removeItem('mf_sim_patch_data');
        applyPatchToMatrix();
    }
}

// --- Export / Import ---

function exportPatch() {
    if (currentDataTab === 'noble') {
        exportNobleData();
        return;
    }
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(patchData));
    const downloadAnchorNode = document.createElement('a');
    downloadAnchorNode.setAttribute("href", dataStr);
    downloadAnchorNode.setAttribute("download", "mf_sim_patch.json");
    document.body.appendChild(downloadAnchorNode); // required for firefox
    downloadAnchorNode.click();
    downloadAnchorNode.remove();
}

function importPatch(inputElement) {
    const file = inputElement.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = function (e) {
        try {
            const imported = JSON.parse(e.target.result);
            if (currentDataTab === 'noble') {
                // Import Noble
                const nobleData = sanitizeNobleData(imported);
                if (!nobleData) {
                    alert("読み込みエラー: ノーブル秘伝データの形式ではありません");
                    return;
                }
                currentNobleData = nobleData;
                localStorage.setItem('mf_sim_noble_data', JSON.stringify(currentNobleData));
                renderNobleTable();

                // Also update main slider if in star mode
                const s = document.getElementById('noble');
                if (nobleMode === 'star') onNobleInput(s.value);

                alert("ノーブル秘伝データを読み込みました");
            } else {
                // Import Patch
                const cleanPatch = sanitizePatchData(imported);
                if (!cleanPatch) {
                    alert("読み込みエラー: パッチデータの形式ではありません");
                    return;
                }
                patchData = cleanPatch;
                localStorage.setItem('mf_sim_patch_data', JSON.stringify(patchData));
                applyPatchToMatrix();
                alert("パッチを読み込みました");
            }
        } catch (err) {
            console.error(err);
            alert("読み込みエラー: " + err.message);
        }
    };
    reader.readAsText(file);
    inputElement.value = ''; // Reset
}

// --- Slider Helper ---
function adjustSlider(id, delta) {
    const input = document.getElementById(id);
    if (!input) return;

    let val = Number(input.value);
    let step = Number(input.step) || 1;
    let min = Number(input.min);
    let max = Number(input.max);

    let newVal = val + (delta * step);

    if (newVal < min) newVal = min;
    if (newVal > max) newVal = max;

    input.value = newVal;

    // Trigger input event
    input.dispatchEvent(new Event('input'));
}

// --- Noble Data & Logic ---
let nobleMode = 'val'; // 'val' or 'star'
let currentNobleData = {};

function initNobleData() {
    // Clone Default
    if (typeof structuredClone === 'function') {
        currentNobleData = structuredClone(DEFAULT_NOBLE_DATA);
    } else {
        currentNobleData = JSON.parse(JSON.stringify(DEFAULT_NOBLE_DATA));
    }

    // Load Override
    const saved = sanitizeNobleData(readStoredJSON('mf_sim_noble_data'));
    if (saved) currentNobleData = saved;

    // UI Init (Ensure correct mode)
    // Default to 'star' as requested
    toggleNobleMode('star');
}

function toggleNobleMode(mode) {
    const prevMode = nobleMode;
    if (mode === prevMode) return; // 同じモードを再選択しても値を変換しない
    nobleMode = mode;

    const slider = document.getElementById('noble');
    const prevVal = Number(slider.value);

    document.getElementById('nb-mode-star').classList.toggle('active', mode === 'star');
    document.getElementById('nb-mode-val').classList.toggle('active', mode === 'val');

    if (mode === 'star') {
        slider.max = 36;
        slider.step = 1;

        // Switch Logic: 123 -> Star
        // Find closest start
        let closestStar = 0;
        let minDiff = 9999;

        // Loop 1-36
        for (let i = 1; i <= 36; i++) {
            const starVal = currentNobleData[i] || 0;
            const diff = Math.abs(starVal - prevVal);
            if (diff < minDiff) {
                minDiff = diff;
                closestStar = i;
            }
        }

        // If prevVal is 0, keep 0
        if (prevVal === 0) closestStar = 0;

        slider.value = closestStar;

        // Markers Update
        document.getElementById('noble-markers').innerHTML = `
            <span class="marker-label" style="left: 0%">0</span>
            <span class="marker-label" style="left: 50%">18</span>
            <span class="marker-label" style="left: 100%">36</span>
        `;
    } else {
        // Switching TO '123' (val) mode FROM 'star' mode
        let targetVal = prevVal; // default if not star

        if (prevMode === 'star') {
            if (prevVal === 0) targetVal = 0;
            else targetVal = currentNobleData[prevVal] || 0;
        }

        slider.max = 300;
        slider.step = 0.5;
        slider.value = targetVal;

        document.getElementById('noble-markers').innerHTML = `
            <span class="marker-label" style="left: 0%">0</span>
            <span class="marker-label" style="left: 50%">150</span>
            <span class="marker-label" style="left: 100%">300</span>
        `;
    }

    onNobleInput(slider.value);
    saveTyrantItems();
}

function onNobleInput(val) {
    val = Number(val);
    const labelMain = document.getElementById('noble-label-text');
    const disp = document.getElementById('noble-val');

    if (nobleMode === 'star') {
        labelMain.innerText = "ノーブル星数";
        if (val === 0) {
            disp.innerText = "★0 (0)";
        } else {
            const addedVal = currentNobleData[val] || 0;
            disp.innerText = `★${val} (${addedVal})`;
        }
    } else {
        labelMain.innerText = "ノーブル加算値";
        disp.innerText = val;
    }
}

// Data Tab Switching
// switchDataTab は末尾で血統データタブ対応版として定義済み

function renderNobleTable() {
    const tableDiv = document.getElementById('data-view-noble');
    // Generate Div Grid 6 columns
    // We replace the innerHTML directly, no table element needed if we just use grid

    let html = `
        <div style="
            display: grid; 
            grid-template-columns: repeat(6, 1fr); 
            gap: 5px; 
            margin-bottom: 20px;
        ">
    `;

    for (let i = 1; i <= 36; i++) {
        const val = currentNobleData[i] || 0;
        html += `
            <div style="
                background: #2a2a2a; 
                padding: 5px; 
                border-radius: 4px; 
                text-align: center;
                border: 1px solid #444;
            ">
                <div style="font-size:0.7rem; color:var(--accent-color); margin-bottom:2px;">★${i}</div>
                <input type="number" step="0.5" value="${val}" 
                    style="
                        width:100%; 
                        text-align:center; 
                        background:#111; 
                        color:#fff; 
                        border:1px solid #555; 
                        padding:2px;
                        font-size:0.8rem;
                    "
                    onchange="updateNobleData(${i}, this.value)">
            </div>
        `;
    }
    html += `</div>`;

    // Add specific Noble Buttons here if not in main layout? 
    // User asked for "Reset/Export/Import" to disappear/appear based on tab.
    // I will handle that via 'noble-ops-container' in HTML, but can inject buttons here if easier.
    // Plan: Use HTML containers toggle.

    tableDiv.innerHTML = html;
}

function updateNobleData(star, val) {
    currentNobleData[star] = Number(val);
    localStorage.setItem('mf_sim_noble_data', JSON.stringify(currentNobleData));

    // Update live view if needed (if currently in star mode and selecting this star)
    const slider = document.getElementById('noble');
    if (nobleMode === 'star' && Number(slider.value) === star) {
        onNobleInput(slider.value);
    }
}

function resetNobleData() {
    if (typeof structuredClone === 'function') {
        currentNobleData = structuredClone(DEFAULT_NOBLE_DATA);
    } else {
        currentNobleData = JSON.parse(JSON.stringify(DEFAULT_NOBLE_DATA));
    }
    localStorage.removeItem('mf_sim_noble_data');
    renderNobleTable();
    alert("ノーブル秘伝データを初期値に戻しました");
}

function exportNobleData() {
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(currentNobleData));
    const downloadAnchorNode = document.createElement('a');
    downloadAnchorNode.setAttribute("href", dataStr);
    downloadAnchorNode.setAttribute("download", "mf_noble_data.json");
    document.body.appendChild(downloadAnchorNode);
    downloadAnchorNode.click();
    downloadAnchorNode.remove();
}

// =============================================================
// --- 系統探索: 父親側・母親側の除外設定 ---
// =============================================================

// 除外モーダルを開く
function openDetailExclusionModal(side) {
    // side: 'father' or 'mother'
    detailExclusionTarget = side;
    const title = document.getElementById('detail-exclusion-title');
    if (title) {
        title.innerText = side === 'father'
            ? '除外モンスター設定 (父親側)'
            : '除外モンスター設定 (母親側)';
    }
    const copyBtn = document.getElementById('detail-exclusion-copy-btn');
    if (copyBtn) copyBtn.innerText = side === 'father' ? '母親側にコピー' : '父親側にコピー';
    renderDetailExclusionModal();
    document.getElementById('detail-exclusion-modal').classList.add('open');
}

function closeDetailExclusionModal() {
    document.getElementById('detail-exclusion-modal').classList.remove('open');
    updateDetailExclusionCounts();
}

// 現在のターゲットセットを返すヘルパー
function getCurrentDetailSet() {
    return detailExclusionTarget === 'father' ? excludedFatherMonsters : excludedMotherMonsters;
}

function renderDetailExclusionModal() {
    const grid = document.getElementById('detail-exclusion-grid');
    if (!grid) return;
    const targetSet = getCurrentDetailSet();
    grid.innerHTML = MONSTER_NAMES.map((name, idx) => {
        const isExcluded = targetSet.has(idx);
        const style = isExcluded ? 'background: #500; border: 1px solid red;' : '';
        return `
        <div class="modal-item" style="${style}" onclick="toggleDetailExclusion(${idx})">
            <div>
                <img src="images/${name}.png" alt="${name}" style="width:32px; height:32px; display:block; margin:0 auto; opacity:${isExcluded ? 0.5 : 1}"><br>
                ${name}
            </div>
        </div>
    `;
    }).join('');
}

function toggleDetailExclusion(idx) {
    const targetSet = getCurrentDetailSet();
    if (targetSet.has(idx)) {
        targetSet.delete(idx);
    } else {
        targetSet.add(idx);
    }
    renderDetailExclusionModal();
    saveToLocalStorage();
}

function selectNonNobleDetail() {
    const targetSet = getCurrentDetailSet();
    targetSet.clear();
    MONSTER_NAMES.forEach((_, idx) => {
        if (!isNobleMonster(idx)) targetSet.add(idx);
    });
    renderDetailExclusionModal();
    saveToLocalStorage();
}

function clearDetailExclusions() {
    const targetSet = getCurrentDetailSet();
    targetSet.clear();
    renderDetailExclusionModal();
    saveToLocalStorage();
}

// オーラで一括追加
// 指定オーラを「持たない」モンスターを除外リストに追加
function addDetailExclusionByAura(auraLabel) {
    const targetSet = getCurrentDetailSet();
    MONSTER_NAMES.forEach((name, idx) => {
        const data = currentBloodlineData[name];
        // オーラを持たない場合（falseまたはデータなし）を除外対象にする
        if (!data || data[auraLabel] !== true) {
            targetSet.add(idx);
        }
    });
    renderDetailExclusionModal();
    saveToLocalStorage();
}

// 開いている側の除外設定を反対側にもコピー
function copyDetailExclusionToOtherSide() {
    const src = new Set(getCurrentDetailSet());
    if (detailExclusionTarget === 'father') {
        excludedMotherMonsters = src;
    } else {
        excludedFatherMonsters = src;
    }
    saveToLocalStorage();
    updateDetailExclusionCounts();
    const btn = document.getElementById('detail-exclusion-copy-btn');
    if (btn) {
        const label = btn.innerText;
        btn.innerText = 'コピーしました ✓';
        setTimeout(() => { btn.innerText = label; }, 1200);
    }
}

// =============================================================
// --- 血統データ管理 ---
// =============================================================

let currentBloodlineData = {};

// デフォルトのノーブルを追加したときは版を上げ、追加分を記録する。
// 保存済みの血統データ (データタブで編集した人) にも、追加分を一度だけ反映する
const BLOODLINE_DEFAULTS_VERSION = 2;
const NOBLES_ADDED_IN_VERSION = {
    2: ['カワズモー', 'ガリ', 'グジラ']
};

function initBloodlineData() {
    // デフォルトデータをクローン
    if (typeof structuredClone === 'function') {
        currentBloodlineData = structuredClone(DEFAULT_BLOODLINE_DATA);
    } else {
        currentBloodlineData = JSON.parse(JSON.stringify(DEFAULT_BLOODLINE_DATA));
    }

    // 保存済みデータをロード
    const parsed = readStoredJSON('mf_bloodline_data');
    const hasSaved = !!parsed && typeof parsed === 'object';
    if (hasSaved) {
        // マージ（血統追加に対応）。真偽値の項目だけを反映する
        for (let name in parsed) {
            const entry = parsed[name];
            if (!currentBloodlineData[name] || !entry || typeof entry !== 'object') continue;
            for (const label of AURA_LABELS) {
                if (typeof entry[label] === 'boolean') currentBloodlineData[name][label] = entry[label];
            }
        }
    }

    // 前の版のデフォルトで保存されたデータに、その後追加されたノーブルを反映
    try {
        const savedVersion = Number(localStorage.getItem('mf_bloodline_defaults_version')) || 1;
        if (savedVersion < BLOODLINE_DEFAULTS_VERSION) {
            if (hasSaved) {
                for (let v = savedVersion + 1; v <= BLOODLINE_DEFAULTS_VERSION; v++) {
                    (NOBLES_ADDED_IN_VERSION[v] || []).forEach(name => {
                        if (currentBloodlineData[name]) currentBloodlineData[name]['ノーブル'] = true;
                    });
                }
                saveBloodlineData();
            }
            localStorage.setItem('mf_bloodline_defaults_version', String(BLOODLINE_DEFAULTS_VERSION));
        }
    } catch (e) { console.error(e); }
}

function saveBloodlineData() {
    try {
        localStorage.setItem('mf_bloodline_data', JSON.stringify(currentBloodlineData));
    } catch (e) {
        console.error(e); // ストレージが使えない環境でも動作は継続
    }
}

function renderBloodlineDataTable() {
    const container = document.getElementById('data-view-bloodline');
    if (!container) return;

    // オーラ列（ノーブルを除く6色）
    const auraColors = {
        '赤': '#c0392b',
        '青': '#2980b9',
        '黄': '#f39c12',
        '緑': '#27ae60',
        '白': '#bdc3c7',
        '黒': '#555'
    };
    const auraCols = ['赤', '青', '黄', '緑', '白', '黒'];

    let html = `<table class="bloodline-table">
        <thead>
            <tr>
                <th class="bloodline-name-col">血統</th>
                ${auraCols.map(a => `<th class="bloodline-aura-col" style="color:${auraColors[a] || '#fff'}">${a}</th>`).join('')}
                <th class="bloodline-aura-col" style="color:var(--accent-color);">ノーブル</th>
            </tr>
        </thead>
        <tbody>`;

    MONSTER_NAMES.forEach(name => {
        const d = currentBloodlineData[name] || {};
        html += `<tr>
            <td class="bloodline-name-cell">
                <img src="images/${name}.png" style="width:20px;height:20px;vertical-align:middle;margin-right:4px;" onerror="this.style.display='none'">
                ${name}
            </td>`;

        // オーラ列（赤〜黒）
        auraCols.forEach(a => {
            const checked = d[a] === true;
            html += `<td class="bloodline-check-cell">
                <input type="checkbox" ${checked ? 'checked' : ''}
                    onchange="toggleBloodlineCheck('${name}', '${a}', this.checked)"
                    class="bloodline-checkbox">
            </td>`;
        });

        // ノーブル列（別扱い）
        const nobleChecked = d['ノーブル'] === true;
        html += `<td class="bloodline-check-cell">
            <input type="checkbox" ${nobleChecked ? 'checked' : ''}
                onchange="toggleBloodlineCheck('${name}', 'ノーブル', this.checked)"
                class="bloodline-checkbox noble-check">
        </td>`;

        html += `</tr>`;
    });

    html += `</tbody></table>`;
    container.innerHTML = html;
}

function toggleBloodlineCheck(name, aura, checked) {
    if (!currentBloodlineData[name]) return;
    currentBloodlineData[name][aura] = checked;
    saveBloodlineData();
    // ノーブルの増減は高潔探索の候補に影響する
    if (aura === 'ノーブル') updateOwnedNobleUI();
}

// =============================================================
// --- switchDataTab の拡張 (血統データタブ対応) ---
// =============================================================

// 血統データタブ対応版 switchDataTab（旧実装はコメントアウト済み）
function switchDataTab(tab) {
    currentDataTab = tab;

    // タブUI更新
    document.getElementById('dt-tab-matrix').classList.toggle('active', tab === 'matrix');
    document.getElementById('dt-tab-noble').classList.toggle('active', tab === 'noble');
    const bloodlineTab = document.getElementById('dt-tab-bloodline');
    if (bloodlineTab) bloodlineTab.classList.toggle('active', tab === 'bloodline');

    // コンテンツ表示切替
    document.getElementById('data-view-matrix').style.display = (tab === 'matrix' ? 'block' : 'none');
    document.getElementById('data-view-noble').style.display = (tab === 'noble' ? 'block' : 'none');
    const bloodlineView = document.getElementById('data-view-bloodline');
    if (bloodlineView) bloodlineView.style.display = (tab === 'bloodline' ? 'block' : 'none');

    // ボタンエリアの表示切替
    const patchConfig = document.getElementById('patch-config-container');
    const matrixButtons = document.getElementById('matrix-ops-container');
    const nobleButtons = document.getElementById('noble-ops-container');

    if (tab === 'noble') {
        if (patchConfig) patchConfig.style.display = 'none';
        if (matrixButtons) matrixButtons.style.display = 'none';
        if (nobleButtons) nobleButtons.style.display = 'flex';
        renderNobleTable();
    } else if (tab === 'bloodline') {
        if (patchConfig) patchConfig.style.display = 'none';
        if (matrixButtons) matrixButtons.style.display = 'none';
        if (nobleButtons) nobleButtons.style.display = 'none';
        renderBloodlineDataTable();
    } else {
        if (patchConfig) patchConfig.style.display = 'block';
        if (matrixButtons) matrixButtons.style.display = 'flex';
        if (nobleButtons) nobleButtons.style.display = 'none';
        renderMatrix();
    }
}

