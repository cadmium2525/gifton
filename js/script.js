
// State
let selectedMonsters = {
    // Feature 1
    gf_f: null, gf_ff: null, gf_fm: null,
    gf_m: null, gf_mf: null, gf_mm: null,
    // Feature 2
    opt_child: null,
    // Feature 3: 補完探索
    rev_child: null, rev_f: null, rev_ff: null, rev_fm: null, rev_m: null, rev_mf: null, rev_mm: null,
    // Feature: 詳細探索
    det_child: null, det_f: null, det_ff: null, det_fm: null, det_m: null, det_mf: null, det_mm: null,
    // Feature 4
    gen_ff: null, gen_fm: null, gen_mf: null, gen_mm: null,
    // Feature 4: Matching Mode
    gen_match_p: null, gen_match_gp1: null, gen_match_gp2: null
};

// Target Bloodline State
let searchTargetMode = 'all'; // 'all' or 'designated'
let targetBloodlines = new Set(); // Stores IDs of selected monsters

// Set of excluded IDs (共通)
let excludedMonsters = new Set();

// 詳細探索用の道別除外セット
let excludedFatherMonsters = new Set(); // 父親側除外
let excludedMotherMonsters = new Set(); // 母親側除外
let detailExclusionTarget = null; // '父親側' or '母親側' (モーダルのターゲット)

// --- Init ---
document.addEventListener('DOMContentLoaded', () => {
    loadFromLocalStorage();
    renderMonstersToModal();
    renderExclusionModal();
    renderDetailExclusionModal();
    updateAllPlaceholders();
    updateExclusionCounts();
    updateDetailExclusionCounts();
    syncSliderLabels();
    initPatchSystem(); // Initialize Data/Patch System
    initNobleData();
    initBloodlineData(); // 血統データ初期化
    syncGeneralSearchForm();
});

// ブラウザがリロード時に復元したフォーム状態と内部状態を揃える
function syncGeneralSearchForm() {
    toggleTargetMode();
    const targetSlider = document.getElementById('gen-target-val');
    const targetDisp = document.getElementById('gen-target-val-disp');
    if (targetSlider && targetDisp) targetDisp.innerText = targetSlider.value;
    updateGenSearchEstimate();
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
            s3: s3, s2: s2, noble: noble
        };

        renderResults('gift-results', results, context);
        return;
    }

    if (ids.some(x => x === null)) {
        alert("親・祖父母をすべて指定してください");
        return;
    }
}

// --- 共通: 探索ヘルパー ---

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

// 育成モンスター1体に対する上位N件を厳密に求める
// (祖父/祖母を入れ替えただけの重複組合せは除く)
// candidates: { f, ff, fm, m, mf, mm } 各枠の候補ID配列 (固定枠は要素1つ)
function searchSingleChildTop(childId, candidates, limit) {
    const top = LineageSearch.createSearch({
        matrix: snapshotMatrix(),
        children: [childId],
        mode: 'min',
        candidates: candidates,
        limit: limit || 10
    }).runToCompletion();
    return top.items.map(e => ({
        f: e.f, ff: e.ff, fm: e.fm,
        m: e.m, mf: e.mf, mm: e.mm,
        child: childId,
        rawScore: e.p
    }));
}

// 大きな数を「万・億・兆」で表示
function formatJapaneseCount(n) {
    const fmt = (v) => (Math.round(v * 10) / 10).toString();
    if (n >= 1e12) return fmt(n / 1e12) + '兆';
    if (n >= 1e8) return fmt(n / 1e8) + '億';
    if (n >= 1e4) return fmt(n / 1e4) + '万';
    return String(n);
}

// --- Feature 2: Optimization ---
function runOptimization() {
    const childId = selectedMonsters.opt_child;
    const targetSymbolScore = Number(document.getElementById('target-symbol').value);

    if (childId === null) {
        alert("育成モンスター(子)を選択してください");
        return;
    }

    const valid = getValidMonsters(excludedMonsters);
    const topCombos = searchSingleChildTop(childId, {
        f: valid, ff: valid, fm: valid,
        m: valid, mf: valid, mm: valid
    });

    if (topCombos.length === 0) {
        alert("有効な結果が見つかりませんでした (除外リストを確認してください)");
        return;
    }

    renderTabbedResults('opt-results', topCombos, targetSymbolScore);
}

// --- Feature 3: Completion Search ---
function runReverseOpt() {
    const childId = selectedMonsters.rev_child;
    if (childId === null) {
        alert("育成モンスター(子)を選択してください");
        return;
    }

    // 固定枠はその1体、空欄枠は除外されていない全モンスターが候補
    const valid = getValidMonsters(excludedMonsters);
    const pick = (id) => (id !== null ? [id] : valid);

    const topCombos = searchSingleChildTop(childId, {
        f: pick(selectedMonsters.rev_f),
        ff: pick(selectedMonsters.rev_ff),
        fm: pick(selectedMonsters.rev_fm),
        m: pick(selectedMonsters.rev_m),
        mf: pick(selectedMonsters.rev_mf),
        mm: pick(selectedMonsters.rev_mm)
    });

    if (topCombos.length === 0) {
        alert("探索候補が見つかりませんでした");
        return;
    }

    const targetSymbolScore = Number(document.getElementById('target-symbol-rev').value);
    renderTabbedResults('rev-opt-results', topCombos, targetSymbolScore);
}

// --- Feature 4: General Search ---
// 祖父母から探索・マッチングモードとも、分枝限定法 (js/search-engine.js) で
// 厳密な上位10件を求める。空欄枠の数に制限はなく、時間分割で実行するので
// 画面は固まらず、途中で中止もできる。
let activeGenSearch = null; // 実行中の汎用探索

// 汎用探索の評価方法と評価対象の血統
function getGeneralSearchObjective() {
    const threshold = Number(document.getElementById('gen-target-val').value);
    if (searchTargetMode === 'designated') {
        // 血統指定: 対象血統の最低相性値 (最低保証) を最大化
        return { mode: 'min', children: Array.from(targetBloodlines).sort((a, b) => a - b), threshold };
    }
    // 全血統: 目標相性値以上となる血統数を最大化
    return { mode: 'count', children: MONSTER_NAMES.map((_, i) => i), threshold };
}

// 汎用探索の探索条件 (各枠の候補) を組み立てる
function buildGeneralSearchSpecs() {
    const valid = getValidMonsters(excludedMonsters);
    const pick = (id) => (id !== null ? [id] : valid);
    const mode = document.getElementById('gen_mode').value;

    if (mode === 'matching') {
        const p = selectedMonsters.gen_match_p;
        const gp1 = selectedMonsters.gen_match_gp1;
        const gp2 = selectedMonsters.gen_match_gp2;
        if (p === null || gp1 === null || gp2 === null) {
            return { error: "親・祖父・祖母の3体をすべて指定してください。" };
        }
        return {
            specs: [
                // 入力系統を父親側に置き、母親側を探索
                { f: [p], ff: [gp1], fm: [gp2], m: valid, mf: valid, mm: valid },
                // 入力系統を母親側に置き、父親側を探索
                { f: valid, ff: valid, fm: valid, m: [p], mf: [gp1], mm: [gp2] }
            ]
        };
    }

    // 祖父母から探索: 親は常に探索、祖父母は空欄なら探索
    return {
        specs: [{
            f: valid,
            ff: pick(selectedMonsters.gen_ff),
            fm: pick(selectedMonsters.gen_fm),
            m: valid,
            mf: pick(selectedMonsters.gen_mf),
            mm: pick(selectedMonsters.gen_mm)
        }]
    };
}

// 総当たりした場合の組合せ数
function estimateSearchSpace(specs) {
    return specs.reduce((total, c) =>
        total + c.f.length * c.m.length
        * LineageSearch.countPairs(c.ff, c.fm)
        * LineageSearch.countPairs(c.mf, c.mm), 0);
}

// 探索空間の目安を表示
function updateGenSearchEstimate() {
    const el = document.getElementById('gen-search-space');
    if (!el || typeof LineageSearch === 'undefined') return;
    const built = buildGeneralSearchSpecs();
    if (built.error) {
        el.innerText = '';
        return;
    }
    const space = estimateSearchSpace(built.specs);
    el.innerText = space > 0
        ? `探索空間: ${space >= 1e4 ? '約' : ''}${formatJapaneseCount(space)}通り（枝刈りで厳密解を探索します）`
        : '探索候補がありません（除外モンスターの設定を確認してください）';
}

// 実行中の汎用探索を止める (discard=true なら結果を表示しない)
function cancelGeneralSearch(discard) {
    const runner = activeGenSearch;
    if (!runner) return;
    runner.discard = !!discard;
    runner.cancel();
}

function runGeneralSearch() {
    if (activeGenSearch) return; // 実行中

    const objective = getGeneralSearchObjective();
    if (objective.mode === 'min' && objective.children.length === 0) {
        alert("育成対象が選択されていません。「対象モンスターを選択」から血統を指定してください。");
        return;
    }

    const built = buildGeneralSearchSpecs();
    if (built.error) {
        alert(built.error);
        return;
    }

    const matrix = snapshotMatrix();
    const top = new LineageSearch.TopList(10);
    const searches = built.specs.map(candidates => LineageSearch.createSearch({
        matrix: matrix,
        children: objective.children,
        mode: objective.mode,
        threshold: objective.threshold,
        candidates: candidates,
        top: top
    }));
    const space = searches.reduce((a, s) => a + s.searchSpace, 0);
    if (space === 0) {
        alert("探索候補がありません（除外モンスターの設定を確認してください）");
        return;
    }

    const loadingDiv = document.getElementById('gen-loading');
    const resultContainer = document.getElementById('gen-results');
    const runBtn = document.getElementById('gen-run-btn');
    const progressText = document.getElementById('gen-progress-text');
    const progressBar = document.getElementById('gen-progress-bar');

    resultContainer.className = '';
    resultContainer.innerHTML = '';
    loadingDiv.style.display = 'block';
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

    const runner = LineageSearch.runChunked(searches, { onProgress: setProgress });
    activeGenSearch = runner;

    const finishUI = () => {
        if (activeGenSearch !== runner) return;
        activeGenSearch = null;
        loadingDiv.style.display = 'none';
        if (runBtn) runBtn.disabled = false;
    };

    runner.promise.then(result => {
        finishUI();
        if (runner.discard) return;

        if (top.items.length === 0) {
            const msg = result.cancelled ? '探索を中止しました。' : '条件を満たす組合せが見つかりませんでした。';
            resultContainer.innerHTML = `<div style="text-align:center; padding:20px; color:#888;">${msg}</div>`;
            return;
        }

        const childCount = objective.children.length;
        const topCombos = top.items.map(e => ({
            f: e.f, m: e.m,
            gps: [e.ff, e.fm, e.mf, e.mm],
            val: e.p,
            avg: e.s / childCount
        }));

        renderGeneralTabbedResults('gen-results', topCombos, objective.threshold, {
            mode: objective.mode,
            children: objective.children,
            cancelled: result.cancelled,
            elapsed: result.elapsed,
            space: space
        });
    }).catch(err => {
        finishUI();
        console.error(err);
        alert("探索中にエラーが発生しました: " + (err && err.message ? err.message : err));
    });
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
    if (feature === 'opt') {
        selectedMonsters.opt_child = null;
        document.getElementById('target-symbol').value = "999";
        document.getElementById('opt-results').innerHTML = '';
    }
    if (feature === 'rev') {
        selectedMonsters.rev_child = null;
        selectedMonsters.rev_f = null; selectedMonsters.rev_ff = null; selectedMonsters.rev_fm = null;
        selectedMonsters.rev_m = null; selectedMonsters.rev_mf = null; selectedMonsters.rev_mm = null;
        document.getElementById('target-symbol-rev').value = "999";
        document.getElementById('rev-opt-results').innerHTML = '';
    }
    if (feature === 'detail') {
        selectedMonsters.det_child = null;
        selectedMonsters.det_f = null; selectedMonsters.det_ff = null; selectedMonsters.det_fm = null;
        selectedMonsters.det_m = null; selectedMonsters.det_mf = null; selectedMonsters.det_mm = null;
        document.getElementById('target-symbol-det').value = "999";
        document.getElementById('det-opt-results').innerHTML = '';
    }
    if (feature === 'gen') {
        cancelGeneralSearch(true);
        const mode = document.getElementById('gen_mode').value;
        if (mode === 'matching') {
            selectedMonsters.gen_match_p = null;
            selectedMonsters.gen_match_gp1 = null;
            selectedMonsters.gen_match_gp2 = null;
        } else {
            selectedMonsters.gen_ff = null;
            selectedMonsters.gen_fm = null;
            selectedMonsters.gen_mf = null;
            selectedMonsters.gen_mm = null;
        }
        document.getElementById('gen-results').innerHTML = '';
    }
    saveToLocalStorage();
    updateAllPlaceholders();
}

// --- Feature 4 Mode Toggle ---
function toggleGenMode(mode) {
    if (!mode) return; // safety

    // Update hidden input
    document.getElementById('gen_mode').value = mode;

    // Update Tab Styles
    document.getElementById('tab-gen-gp').classList.toggle('active', mode === 'grandparents');
    document.getElementById('tab-gen-match').classList.toggle('active', mode === 'matching');

    const gpDiv = document.getElementById('gen-input-grandparents');
    const matchDiv = document.getElementById('gen-input-matching');
    const gpLabel = document.getElementById('gen-label-gp');
    const matchLabel = document.getElementById('gen-label-match');

    // Description is now inside the div, so it toggles automatically with the div.
    // We just need to ensure the Labels for "Parents" vs "Grandparents" toggle if they are separate.

    if (mode === 'matching') {
        gpDiv.style.display = 'none';
        matchDiv.style.display = 'block';
        gpLabel.style.display = 'none';
        matchLabel.style.display = 'inline';
        if (document.getElementById('gen-note-gp')) document.getElementById('gen-note-gp').style.display = 'none';
    } else {
        gpDiv.style.display = 'block';
        matchDiv.style.display = 'none';
        gpLabel.style.display = 'inline';
        matchLabel.style.display = 'none';
        if (document.getElementById('gen-note-gp')) document.getElementById('gen-note-gp').style.display = 'block';
    }
    // Clear results when switching
    cancelGeneralSearch(true);
    document.getElementById('gen-results').innerHTML = '';
    updateGenSearchEstimate();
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

function openExclusionModal() {
    document.getElementById('exclusion-modal').classList.add('open');
}

function closeExclusionModal() {
    document.getElementById('exclusion-modal').classList.remove('open');
    updateExclusionCounts();
}

function selectNonNoble() {
    // 血統データタブのノーブル列を参照して除外リストを更新
    excludedMonsters.clear();
    MONSTER_NAMES.forEach((name, idx) => {
        const data = currentBloodlineData[name];
        const isNoble = data ? data['ノーブル'] === true : NOBLE_MONSTER_NAMES.includes(name);
        if (!isNoble) {
            excludedMonsters.add(idx);
        }
    });
    renderExclusionModal();
    updateExclusionCounts();
    saveToLocalStorage();
}

function clearExclusions() {
    excludedMonsters.clear();
    renderExclusionModal();
    updateExclusionCounts();
    saveToLocalStorage();
}

function toggleExclusion(idx) {
    if (excludedMonsters.has(idx)) {
        excludedMonsters.delete(idx);
    } else {
        excludedMonsters.add(idx);
    }
    renderExclusionModal();
    saveToLocalStorage();
}

function renderExclusionModal() {
    const grid = document.getElementById('exclusion-grid');
    grid.innerHTML = MONSTER_NAMES.map((name, idx) => {
        const isExcluded = excludedMonsters.has(idx);
        const style = isExcluded ? 'background: #500; border: 1px solid red;' : '';
        return `
        <div class="modal-item" style="${style}" onclick="toggleExclusion(${idx})">
            <div>
                <img src="images/${name}.png" alt="${name}" style="width:32px; height:32px; display:block; margin:0 auto; opacity:${isExcluded ? 0.5 : 1}"><br>
                ${name}
            </div>
        </div>
    `}).join('');
}

function updateExclusionCounts() {
    const count = excludedMonsters.size;
    const optEl = document.getElementById('exclusion-count-opt');
    const revEl = document.getElementById('exclusion-count-rev');
    const genEl = document.getElementById('exclusion-count-gen');
    if (optEl) optEl.innerText = `${count}体 除外中`;
    if (revEl) revEl.innerText = `${count}体 除外中`;
    if (genEl) genEl.innerText = `${count}体 除外中`;

    // アイコン表示の更新
    const renderIcons = (containerId) => {
        const el = document.getElementById(containerId);
        if (!el) return;
        el.innerHTML = Array.from(excludedMonsters).map(id =>
            `<img src="images/${MONSTER_NAMES[id]}.png" class="excluded-icon" title="${MONSTER_NAMES[id]}">`
        ).join('');
    };

    renderIcons('exclusion-icons-opt');
    renderIcons('exclusion-icons-rev');
    renderIcons('exclusion-icons-gen');

    updateGenSearchEstimate();
}

// 詳細探索用除外カウンター更新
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
    updateGenSearchEstimate();
}

function renderMonstersToModal() {
    const grid = document.getElementById('modal-grid');
    // Add "Empty" option first
    const emptyOption = `
        <div class="modal-item" onclick="selectMonster(null)" style="background:#444; border:1px dashed #777;">
            <div style="display:flex; flex-direction:column; align-items:center; justify-content:center; height:100%;">
                <span style="font-size:1.5rem; color:#aaa;">X</span>
                <span style="font-size:0.7rem;">空欄に戻す</span>
            </div>
        </div>
    `;

    const monsterOptions = MONSTER_NAMES.map((name, idx) => `
        <div class="modal-item" onclick="selectMonster(${idx})">
            <div>
                <img src="images/${name}.png" alt="${name}" style="width:32px; height:32px; display:block; margin:0 auto;"><br>
                ${name}
            </div>
        </div>
    `).join('');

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
                <div class="result-header"> 共通秘伝Ⅲ:${context.s3}　共通秘伝Ⅱ:${context.s2}<br>ノーブル:${context.noble}</div>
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

// --- Target Bloodline Logic ---

function toggleTargetMode() {
    const radios = document.getElementsByName('target_mode');
    for (let r of radios) {
        if (r.checked) {
            searchTargetMode = r.value;
            break;
        }
    }
    const selectorArea = document.getElementById('target-selector-area');
    const targetValArea = document.getElementById('target-val-area'); // New slider area

    if (searchTargetMode === 'designated') {
        selectorArea.style.display = 'block';
        if (targetValArea) targetValArea.style.display = 'none'; // Hide slider
        updateTargetCount();
    } else {
        selectorArea.style.display = 'none';
        if (targetValArea) targetValArea.style.display = 'block'; // Show slider
    }
}

function openBloodlineModal() {
    renderBloodlineModal();
    document.getElementById('bloodline-modal').classList.add('open');
}

function closeBloodlineModal() {
    document.getElementById('bloodline-modal').classList.remove('open');
    updateTargetCount();
}

function toggleTarget(idx) {
    if (targetBloodlines.has(idx)) {
        targetBloodlines.delete(idx);
    } else {
        targetBloodlines.add(idx);
    }
    renderBloodlineModal(); // re-render to update styles
    updateTargetCount();
}

function selectAllTargets() {
    for (let i = 0; i < MONSTER_NAMES.length; i++) {
        targetBloodlines.add(i);
    }
    renderBloodlineModal();
    updateTargetCount();
}

function clearAllTargets() {
    targetBloodlines.clear();
    renderBloodlineModal();
    updateTargetCount();
}

// Group definitions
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

    // logic: Add all.
    for (let idx of indices) {
        targetBloodlines.add(idx);
    }
    renderBloodlineModal();
    updateTargetCount();
}

function renderBloodlineModal() {
    const grid = document.getElementById('target-grid');
    grid.innerHTML = '';

    for (let i = 0; i < MONSTER_NAMES.length; i++) {
        const div = document.createElement('div');
        div.className = 'modal-item';
        // highlight if selected
        if (targetBloodlines.has(i)) {
            div.style.border = "2px solid var(--accent-color)";
            div.style.background = "#333";
        }

        div.onclick = () => toggleTarget(i);
        div.innerHTML = `
            <img src="images/${MONSTER_NAMES[i]}.png" style="width:30px;height:30px;display:block;margin-bottom:2px;">
            <div>${MONSTER_NAMES[i]}</div>
        `;
        grid.appendChild(div);
    }

    document.getElementById('target-count').innerText = `${targetBloodlines.size}体 選択中`;
}

function updateTargetCount() {
    // Updates the count on the main screen button
    const btnCount = document.getElementById('target-btn-count');
    if (btnCount) btnCount.innerText = `(${targetBloodlines.size})`;

    // Check Icons Preview
    const previewContainer = document.getElementById('target-icons-preview');
    if (previewContainer) {
        previewContainer.innerHTML = '';
        targetBloodlines.forEach(idx => {
            const img = document.createElement('img');
            img.src = `images/${MONSTER_NAMES[idx]}.png`;
            img.style.width = '30px';
            img.style.height = '30px';
            img.style.borderRadius = '4px';
            img.style.border = '1px solid #555';
            img.title = MONSTER_NAMES[idx];
            previewContainer.appendChild(img);
        });
    }
}


function saveToLocalStorage() {
    try {
        localStorage.setItem('mf_sim_data', JSON.stringify(selectedMonsters));
        localStorage.setItem('mf_sim_excluded', JSON.stringify(Array.from(excludedMonsters)));
        localStorage.setItem('mf_sim_excluded_father', JSON.stringify(Array.from(excludedFatherMonsters)));
        localStorage.setItem('mf_sim_excluded_mother', JSON.stringify(Array.from(excludedMotherMonsters)));
    } catch (e) {
        console.error(e); // ストレージが使えない環境でも動作は継続
    }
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
    const parsed = readStoredJSON('mf_sim_data');
    if (parsed && typeof parsed === 'object') {
        // 既知のスロットのみ、有効なIDだけを復元 (新しいスロットがない場合にも対応)
        for (const key in selectedMonsters) {
            if (key in parsed) selectedMonsters[key] = isValidMonsterId(parsed[key]) ? parsed[key] : null;
        }
    }
    const toIdSet = (arr) => new Set(Array.isArray(arr) ? arr.filter(isValidMonsterId) : []);
    const exData = readStoredJSON('mf_sim_excluded');
    if (exData) excludedMonsters = toIdSet(exData);
    const exFData = readStoredJSON('mf_sim_excluded_father');
    if (exFData) excludedFatherMonsters = toIdSet(exFData);
    const exMData = readStoredJSON('mf_sim_excluded_mother');
    if (exMData) excludedMotherMonsters = toIdSet(exMData);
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

    // 5. Scroll & Run
    setTimeout(() => {
        const tyrantArea = document.getElementById('tyrant-calc');
        if (tyrantArea) tyrantArea.scrollIntoView({ behavior: 'smooth' });

        // Auto-run calculation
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

function generate2x3HTML(containerId, combo, finalScore, items) {
    let itemsHTML = '';
    // Normalize items object structure (remove totalScore or keep it, doesn't matter)
    // The items object usually has { s3, s2, noble }
    if (items && (items.s3 > 0 || items.s2 > 0 || items.noble > 0)) {
        itemsHTML = `
        <div style="margin-top:10px; padding-top:10px; border-top:1px dashed #444; font-size:0.9rem; text-align:center;">
            <div>推奨共通秘伝数・加算値</div>
            <div style="color:var(--accent-color); font-weight:bold; margin-top:5px;">
                共通秘伝Ⅲ：${items.s3}個, 共通秘伝Ⅱ：${items.s2}個, ノーブル秘伝：${items.noble}
            </div>
        </div>`;
    }

    const captureId = `capture-${containerId}`; // Unique capture ID based on container
    // Note: If we use this for best result, it works.

    return `
        <div id="${captureId}" class="result-card-2x3">
            <div class="result-header">
                ${combo.child != null ? `<div style="margin-bottom:5px; font-size:0.9rem; color:#ccc; display:flex; align-items:center; justify-content:center; gap:6px;">
                    <span>育成モンスター:</span>
                    <img src="images/${MONSTER_NAMES[combo.child]}.png" style="width:24px; height:24px; border-radius:4px; vertical-align:middle;">
                    <span>${MONSTER_NAMES[combo.child]}</span>
                </div>` : ''}
                ${getSymbol(finalScore)} <span style="font-size:1.2rem; margin-left:10px; font-weight:bold;">${finalScore.toFixed(1)}</span>
            </div>
            
            <div class="result-parents-grid">
                <div class="parent-label">父親側</div>
                <div class="mini-card"><img src="images/${MONSTER_NAMES[combo.f]}.png" onerror="this.src=''"><div>父<br>${MONSTER_NAMES[combo.f]}</div></div>
                <div class="mini-card"><img src="images/${MONSTER_NAMES[combo.ff]}.png" onerror="this.src=''"><div>祖父<br>${MONSTER_NAMES[combo.ff]}</div></div>
                <div class="mini-card"><img src="images/${MONSTER_NAMES[combo.fm]}.png" onerror="this.src=''"><div>祖母<br>${MONSTER_NAMES[combo.fm]}</div></div>
            </div>
            
            <div class="result-parents-grid">
                <div class="parent-label">母親側</div>
                <div class="mini-card"><img src="images/${MONSTER_NAMES[combo.m]}.png" onerror="this.src=''"><div>母<br>${MONSTER_NAMES[combo.m]}</div></div>
                <div class="mini-card"><img src="images/${MONSTER_NAMES[combo.mf]}.png" onerror="this.src=''"><div>祖父<br>${MONSTER_NAMES[combo.mf]}</div></div>
                <div class="mini-card"><img src="images/${MONSTER_NAMES[combo.mm]}.png" onerror="this.src=''"><div>祖母<br>${MONSTER_NAMES[combo.mm]}</div></div>
            </div>
            
            ${itemsHTML}
        </div>
        <div style="text-align:right; margin-top:10px; display:flex; justify-content:flex-end; gap:10px;">
            <button class="mini-action-btn" 
                onclick='applyToTyrant(${JSON.stringify(combo)}, ${JSON.stringify(items || {})})'>
                タイラントツールへ適用
            </button>
            <button class="save-img-btn" style="margin-top:0;" onclick="saveAsImage('${captureId}', '${containerId}_result')">📷 画像を保存</button>
        </div>
    `;
}

function renderTabbedResults(containerId, topCombos, targetScore) {
    const container = document.getElementById(containerId);

    // Process Top 10
    const processed = topCombos.map(c => {
        const itemRes = calculateItemsForScore(c.rawScore, targetScore);
        // Clean items object for stringify
        const itemsClean = { s3: itemRes.s3, s2: itemRes.s2, noble: itemRes.noble };
        return { ...c, items: itemsClean, finalScore: itemRes.totalScore };
    });

    const best = processed[0];

    // Generate Best HTML
    const bestHTML = generate2x3HTML(containerId + '-best-card', best, best.finalScore, best.items);

    // Generate Top 10 List HTML
    const listHTML = processed.map((p, idx) => {
        // Reuse generate2x3HTML logic for consistency (Icon Style)
        // Add #Rank label wrapper
        const cardHTML = generate2x3HTML(`${containerId}-top10-${idx}`, p, p.finalScore, p.items);

        return `<div style="position:relative;">
            <div style="position:absolute; top:5px; left:5px; font-weight:bold; color:#888; z-index:10;">#${idx + 1}</div>
            ${cardHTML}
        </div>`;
    }).join('');

    container.innerHTML = `
        <div id="${containerId}-tabs" class="sub-tabs">
            <div class="sub-tab active" onclick="showResultTab('${containerId}', 'best')">最適となる組合せ</div>
            <div class="sub-tab" onclick="showResultTab('${containerId}', 'top10')">上位10件の組合せ</div>
        </div>
        <div id="${containerId}-best">${bestHTML}</div>
        <div id="${containerId}-top10" style="display:none;">${listHTML}</div>
    `;
}

// --- General Search Rendering ---
// meta: { mode: 'count'|'min', children: [...], cancelled, elapsed, space }
function renderGeneralTabbedResults(containerId, topCombos, targetVal, meta) {
    const container = document.getElementById(containerId);
    meta = meta || {};
    // 探索実行時の条件で表示する (探索中に設定を変えても表示がずれないように)
    const isCount = meta.mode ? meta.mode === 'count' : searchTargetMode === 'all';
    const targetSet = meta.children ? new Set(meta.children) : targetBloodlines;

    // Apply button for General Search (No items)
    const getApplyBtn = (p) => {
        const dummyItems = { s3: 0, s2: 0, noble: 0 };
        return `<button class="mini-action-btn" onclick='applyToTyrant(${JSON.stringify(p)}, ${JSON.stringify(dummyItems)})'>
                 タイラントツールへ適用
                </button>`;
    };

    // Helper to generate a card HTML (Icon Style)
    // result structure: { f, m, gps: [ff, fm, mf, mm], val, avg }
    const generateCard = (p, isBest, suppressButton = false) => {
        const fId = p.f;
        const mId = p.m;
        const gps = p.gps || [];
        const ffId = gps[0], fmId = gps[1];
        const mfId = gps[2], mmId = gps[3];

        const score = p.val !== undefined ? p.val : (p.score !== undefined ? p.score : 0);
        let targetText = "";
        if (isCount) {
            targetText = isBest ? `条件達成 ${score}体 (目標 ${targetVal}〜)` : `条件達成 ${score}体`;
        } else {
            targetText = isBest ? `推奨系統 (最低保証 ${score.toFixed(1)})` : `最低保証 ${score.toFixed(1)}`;
        }
        if (typeof p.avg === 'number') {
            targetText += ` <span style="font-size:0.8rem; color:#aaa;">/ ${isCount ? '平均' : '対象平均'} ${p.avg.toFixed(1)}</span>`;
        }

        let btnHTML = '';
        if (!suppressButton) {
            btnHTML = `
             <div style="text-align:center;">
                  ${getApplyBtn(p)}
             </div>`;
        }

        return `
        <div class="result-card-2x3" style="margin-bottom:10px; border:1px solid #444; padding:10px;">
             <div class="result-header" style="border-bottom:none; padding-bottom:5px; margin-bottom:5px;">
                ${targetText}
             </div>
             
             <div class="result-parents-grid">
                <div class="parent-label">父親側</div>
                <div class="mini-card"><img src="images/${MONSTER_NAMES[fId]}.png" onerror="this.src=''"><div>父<br>${MONSTER_NAMES[fId]}</div></div>
                <div class="mini-card"><img src="images/${MONSTER_NAMES[ffId]}.png" onerror="this.src=''"><div>祖父<br>${MONSTER_NAMES[ffId]}</div></div>
                <div class="mini-card"><img src="images/${MONSTER_NAMES[fmId]}.png" onerror="this.src=''"><div>祖母<br>${MONSTER_NAMES[fmId]}</div></div>
            </div>
            
            <div class="result-parents-grid">
                <div class="parent-label">母親側</div>
                <div class="mini-card"><img src="images/${MONSTER_NAMES[mId]}.png" onerror="this.src=''"><div>母<br>${MONSTER_NAMES[mId]}</div></div>
                <div class="mini-card"><img src="images/${MONSTER_NAMES[mfId]}.png" onerror="this.src=''"><div>祖父<br>${MONSTER_NAMES[mfId]}</div></div>
                <div class="mini-card"><img src="images/${MONSTER_NAMES[mmId]}.png" onerror="this.src=''"><div>祖母<br>${MONSTER_NAMES[mmId]}</div></div>
            </div>
             
             ${btnHTML}
        </div>`;
    };

    const best = topCombos[0];
    const bestHTML = generateCard(best, true, true); // true = suppress internal button

    const listHTML = topCombos.map((p, i) => {
        return `<div style="position:relative;">
            <div style="position:absolute; top:5px; left:5px; font-weight:bold; color:#888; z-index:10;">#${i + 1}</div>
            ${generateCard(p, false, false)}
        </div>`;
    }).join('');

    // 探索状況 (中止時は暫定結果である旨を表示)
    let statusHTML = '';
    if (meta.cancelled) {
        statusHTML = `<div class="search-status warn">⚠ 探索を中止しました。表示は途中までの暫定結果です。</div>`;
    } else if (meta.space) {
        statusHTML = `<div class="search-status">探索空間 ${formatJapaneseCount(meta.space)}通りを厳密に探索しました（${(meta.elapsed / 1000).toFixed(2)}秒）</div>`;
    }

    // Reuse capture container style for the Best tab so it can be saved as image
    const bestTabContent = `
        <div id="${containerId}-capture" style="padding:10px; background:#121212;">
            ${bestHTML}
            <div style="margin-top:20px; font-size:0.9rem; color:#aaa; text-align:center;">
                全モンスター相性一覧
            </div>
             <div class="result-grid" id="${containerId}-best-grid">
                <!-- Injected Logic for Grid -->
             </div>
        </div>
        <div style="text-align:right; margin-top:10px; display:flex; justify-content:flex-end; gap:10px;">
             ${getApplyBtn(best)}
             <button class="save-img-btn" style="margin-top:0;" onclick="saveAsImage('${containerId}-capture', 'general_search_best')">📷 画像を保存</button>
        </div>
    `;

    // Fix for Tab Layout Bug: Clear any existing grid classes on container
    container.className = '';

    container.innerHTML = `
        ${statusHTML}
        <div id="${containerId}-tabs" class="sub-tabs">
            <div class="sub-tab active" onclick="showResultTab('${containerId}', 'best')">最適となる組合せ</div>
            <div class="sub-tab" onclick="showResultTab('${containerId}', 'top10')">上位10件の組合せ</div>
        </div>
        <div id="${containerId}-best">${bestTabContent}</div>
        <div id="${containerId}-top10" style="display:none;">${listHTML}</div>
    `;

    // 最適組合せでの全モンスター相性一覧
    const gridContainer = document.getElementById(`${containerId}-best-grid`);
    if (gridContainer) {
        const f = best.f; const m = best.m;
        const gps = best.gps || [];

        const list = [];
        for (let c = 0; c < MONSTER_NAMES.length; c++) {
            // calculateScore(child, f, ff, fm, m, mf, mm, ...)
            let s = calculateScore(c, f, gps[0], gps[1], m, gps[2], gps[3], 0, 0, 0);
            list.push({ name: MONSTER_NAMES[c], score: s, id: c });
        }
        list.sort((a, b) => b.score - a.score);

        gridContainer.innerHTML = list.map(item => {
            let highlightClass = '';
            if (!isCount && targetSet.has(item.id)) highlightClass = 'designated-highlight';
            else if (isCount && item.score >= targetVal) highlightClass = 'designated-highlight';

            return `
                <div class="result-card ${highlightClass}">
                    <img src="images/${item.name}.png" onerror="this.src=''">
                    <div>${item.name}</div>
                    <div class="result-score">${item.score.toFixed(1)}</div>
                    <div class="result-symbol">${getSymbol(item.score)}</div>
                </div>
             `;
        }).join('');
    }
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
// --- 詳細探索 (Detail Search) ---
// =============================================================

// 詳細探索用の除外モーダルを開く
function openDetailExclusionModal(side) {
    // side: 'father' or 'mother'
    detailExclusionTarget = side;
    const title = document.getElementById('detail-exclusion-title');
    if (title) {
        title.innerText = side === 'father'
            ? '除外モンスター設定 (父親側)'
            : '除外モンスター設定 (母親側)';
    }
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
    MONSTER_NAMES.forEach((name, idx) => {
        const data = currentBloodlineData[name];
        const isNoble = data ? data['ノーブル'] === true : NOBLE_MONSTER_NAMES.includes(name);
        if (!isNoble) {
            targetSet.add(idx);
        }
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

// オーラで一括追加（共通除外モーダル用）
// 指定オーラを「持たない」モンスターを除外リストに追加
function addExclusionByAura(auraLabel) {
    MONSTER_NAMES.forEach((name, idx) => {
        const data = currentBloodlineData[name];
        // オーラを持たない場合（falseまたはデータなし）を除外対象にする
        if (!data || data[auraLabel] !== true) {
            excludedMonsters.add(idx);
        }
    });
    renderExclusionModal();
    updateExclusionCounts();
    saveToLocalStorage();
}

// オーラで一括追加（詳細探索除外モーダル用）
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

// 詳細探索メイン関数（補完探索をベースに父親側・母親側で別除外セットを使用）
function runDetailSearch() {
    const childId = selectedMonsters.det_child;
    if (childId === null) {
        alert('育成モンスター(子)を選択してください');
        return;
    }

    // 父親側・母親側それぞれの有効モンスターリスト
    const validFather = getValidMonsters(excludedFatherMonsters);
    const validMother = getValidMonsters(excludedMotherMonsters);
    const pickF = (id) => (id !== null ? [id] : validFather);
    const pickM = (id) => (id !== null ? [id] : validMother);

    const topCombos = searchSingleChildTop(childId, {
        f: pickF(selectedMonsters.det_f),
        ff: pickF(selectedMonsters.det_ff),
        fm: pickF(selectedMonsters.det_fm),
        m: pickM(selectedMonsters.det_m),
        mf: pickM(selectedMonsters.det_mf),
        mm: pickM(selectedMonsters.det_mm)
    });

    if (topCombos.length === 0) {
        alert('探索候補が見つかりませんでした');
        return;
    }

    const targetSymbolScore = Number(document.getElementById('target-symbol-det').value);
    renderTabbedResults('det-opt-results', topCombos, targetSymbolScore);
}

// =============================================================
// --- 血統データ管理 ---
// =============================================================

let currentBloodlineData = {};

function initBloodlineData() {
    // デフォルトデータをクローン
    if (typeof structuredClone === 'function') {
        currentBloodlineData = structuredClone(DEFAULT_BLOODLINE_DATA);
    } else {
        currentBloodlineData = JSON.parse(JSON.stringify(DEFAULT_BLOODLINE_DATA));
    }

    // 保存済みデータをロード
    const saved = localStorage.getItem('mf_bloodline_data');
    if (saved) {
        try {
            const parsed = JSON.parse(saved);
            // マージ（血統追加に対応）
            for (let name in parsed) {
                if (currentBloodlineData[name]) {
                    currentBloodlineData[name] = parsed[name];
                }
            }
        } catch (e) { console.error(e); }
    }
}

function saveBloodlineData() {
    localStorage.setItem('mf_bloodline_data', JSON.stringify(currentBloodlineData));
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

