// =============================================================
// --- 汎用セット探索 (管理者版のみ) ---
// =============================================================
// 片親側 (親・祖父・祖母) を1セットに固定し、相方 (もう片方の親・祖父母) を
// 子ごとに選び直す使い方で、どのセットが最も汎用的かを全通り比べる。
//
//   汎用セット : ノーブル一覧から 親1体 + 祖父母2体 (順不同・重複可)
//   相方       : 親は33血統から自由。祖父母は「1体はノーブル」(設定でオフ可)、もう1体は自由
//   評価       : 子ごとに相方を最適に選んだときの相性値 (秘伝・ノーブル加算なし)
//   下がり幅   : その子に合わせて汎用セットを作り分けた場合の最高値との差
//
// js/script.js の関数・状態 (相性表、子の選択モーダル、タイラントへの適用など) を使う。
// 保存キーは公開版と重ならないよう mf_admin_ で始める。

const GS_DEFAULT_NOBLE_NAMES = ['ピクシー', 'ハム', 'ニャー', 'アーク', 'ガリ', 'カワズモー', 'グジラ', 'プラント'];
const GS_SIDE_LABELS = { either: '子ごとに良いほう', father: '父親側', mother: '母親側' };
const GS_SORTS = {
    maxLoss: { label: '最大下がり幅が小さい順', cmp: (a, b) => a.maxLoss - b.maxLoss || b.avg - a.avg || b.min - a.min },
    avg: { label: '平均値が高い順', cmp: (a, b) => b.avg - a.avg || a.maxLoss - b.maxLoss || b.min - a.min },
    min: { label: '最低値が高い順', cmp: (a, b) => b.min - a.min || b.avg - a.avg || a.maxLoss - b.maxLoss },
    avgLoss: { label: '平均下がり幅が小さい順', cmp: (a, b) => a.avgLoss - b.avgLoss || a.maxLoss - b.maxLoss || b.min - a.min }
};
const GS_PAGE = 20; // 順位表の初期表示件数

let gsNobles = new Set();      // 汎用セットと相方の祖父母1枠に使うノーブル
let gsPartnerNoble = true;     // 相方の祖父母のうち1体をノーブルにするか
let gsSide = 'either';         // 汎用セットを置く側
let gsSort = 'maxLoss';        // 並べ替え
let gsLastResult = null;       // 直近の探索結果
let gsShowAll = false;         // 順位表をすべて表示するか

function gsDefaultNobles() {
    return new Set(GS_DEFAULT_NOBLE_NAMES.map(n => MONSTER_NAMES.indexOf(n)).filter(i => i >= 0));
}

// --- 保存・復元 ---
function gsLoad() {
    const toIds = (arr) => new Set(Array.isArray(arr) ? arr.filter(isValidMonsterId) : []);
    const saved = readStoredJSON('mf_admin_generic');
    searchChildren.gs = new Set(MONSTER_NAMES.map((_, i) => i)); // 初期値: 全血統
    gsNobles = gsDefaultNobles();
    if (saved && typeof saved === 'object') {
        if (Array.isArray(saved.children)) searchChildren.gs = toIds(saved.children);
        if (Array.isArray(saved.nobles)) gsNobles = toIds(saved.nobles);
        if (typeof saved.partnerNoble === 'boolean') gsPartnerNoble = saved.partnerNoble;
        if (saved.side in GS_SIDE_LABELS) gsSide = saved.side;
        if (saved.sort in GS_SORTS) gsSort = saved.sort;
    }
}

function gsSave() {
    try {
        localStorage.setItem('mf_admin_generic', JSON.stringify({
            children: Array.from(searchChildren.gs || []),
            nobles: Array.from(gsNobles),
            partnerNoble: gsPartnerNoble,
            side: gsSide,
            sort: gsSort
        }));
    } catch (e) {
        console.error(e);
    }
}

// 子の選択モーダル (script.js) を閉じたときなどに、この画面の設定も保存・表示更新する
const gsBaseSave = saveToLocalStorage;
saveToLocalStorage = function () {
    gsBaseSave();
    gsSave();
};
const gsBaseCloseChild = closeChildModal;
closeChildModal = function () {
    gsBaseCloseChild();
    if (childModalTab === 'gs') gsUpdateUI();
};

// --- 計算 ---
function gsNobleList() {
    return MONSTER_NAMES.map((_, i) => i).filter(i => gsNobles.has(i));
}

// 汎用セットの全候補を評価する
function gsCompute(children, nobles, partnerNoble, side) {
    const C = COMPATIBILITY_MATRIX;
    const N = MONSTER_NAMES.length;
    const ALL = MONSTER_NAMES.map((_, i) => i);
    const h = (c, p, x) => Math.min(C[p][x], C[c][x]); // 祖父母1体ぶん
    const argmax = (list, f) => {
        let best = list[0], bv = f(best);
        for (const x of list) { const v = f(x); if (v > bv) { bv = v; best = x; } }
        return best;
    };

    // 相方の親 p ごとの最適な祖父母 (x: ノーブル枠, y: 自由枠) と、相方側の値 A = C[c][p] + 祖父母
    const partner = {};
    for (const c of children) {
        partner[c] = ALL.map(p => {
            const y = argmax(ALL, v => h(c, p, v));
            const x = partnerNoble ? argmax(nobles, v => h(c, p, v)) : y;
            return { x, y, A: C[c][p] + h(c, p, x) + h(c, p, y) };
        });
    }
    // 汎用セットの親 g と子 c ごとに、相方の親を最適に選んだ値 (父母間の相性は向きで変わる)
    const bestPartner = (c, g, gSide) => {
        let best = -Infinity, p0 = 0;
        for (const p of ALL) {
            const cross = gSide === 'father' ? C[g][p] : C[p][g];
            const v = partner[c][p].A + cross;
            if (v > best) { best = v; p0 = p; }
        }
        return { v: best, p: p0 };
    };
    const bp = {};
    for (const c of children) {
        bp[c] = {};
        for (const g of nobles) bp[c][g] = { father: bestPartner(c, g, 'father'), mother: bestPartner(c, g, 'mother') };
    }

    // 汎用セット候補: 親 × 祖父母 (順不同・重複可)
    const sets = [];
    for (const g of nobles) {
        for (let i = 0; i < nobles.length; i++) {
            for (let j = i; j < nobles.length; j++) sets.push([g, nobles[i], nobles[j]]);
        }
    }

    const evalOne = (set, c) => {
        const [g, a, b] = set;
        const base = C[c][g] + h(c, g, a) + h(c, g, b) + 224;
        const f = base + bp[c][g].father.v;
        const m = base + bp[c][g].mother.v;
        let useSide = side;
        if (side === 'either') useSide = f >= m ? 'father' : 'mother';
        return { v: useSide === 'father' ? f : m, side: useSide, f, m };
    };

    const values = sets.map(set => children.map(c => evalOne(set, c).v));
    // 子ごとの「作り分けた場合」の最高値
    const tailored = children.map((_, k) => Math.max(...values.map(row => row[k])));
    const rows = sets.map((set, s) => {
        const vals = values[s];
        const loss = vals.map((v, k) => tailored[k] - v);
        const sum = (arr) => arr.reduce((x, y) => x + y, 0);
        return {
            set,
            avg: sum(vals) / vals.length,
            min: Math.min(...vals),
            maxLoss: Math.max(...loss),
            avgLoss: sum(loss) / loss.length,
            zero: loss.filter(l => l === 0).length
        };
    });

    // 1セットの子ごとの内訳 (最適な相方つき)
    const detail = (set) => children.map((c, k) => {
        const e = evalOne(set, c);
        const p = bp[c][set[0]][e.side].p;
        const { x, y } = partner[c][p];
        const combo = e.side === 'father'
            ? { f: set[0], ff: set[1], fm: set[2], m: p, mf: x, mm: y }
            : { f: p, ff: x, fm: y, m: set[0], mf: set[1], mm: set[2] };
        return { c, v: e.v, f: e.f, m: e.m, side: e.side, tailored: tailored[k], loss: tailored[k] - e.v, combo };
    });

    return { rows, detail, setCount: sets.length };
}

// --- 画面 ---
const gsImg = (id, cls = '') => `<img src="images/${MONSTER_NAMES[id]}.png" class="${cls}" title="${MONSTER_NAMES[id]}" onerror="this.src=''">`;
const gsNum = (v) => Number.isInteger(v) ? String(v) : v.toFixed(1);

function gsUpdateUI() {
    const nobles = gsNobleList();
    const countEl = document.getElementById('gs-noble-count');
    if (countEl) countEl.innerText = `${nobles.length}体`;
    const iconsEl = document.getElementById('gs-noble-icons');
    if (iconsEl) iconsEl.innerHTML = nobles.length ? nobles.map(id => gsImg(id, 'owned-icon')).join('') : '<span class="owned-none">なし</span>';
    const partnerBox = document.getElementById('gs-partner-noble');
    if (partnerBox) partnerBox.checked = gsPartnerNoble;
    document.querySelectorAll('#gs-side-tabs .sub-tab').forEach(el => el.classList.toggle('active', el.dataset.side === gsSide));
    const sortSel = document.getElementById('gs-sort');
    if (sortSel) sortSel.value = gsSort;

    const P = nobles.length;
    const sets = P * P * (P + 1) / 2;
    const K = (searchChildren.gs || new Set()).size;
    const spaceEl = document.getElementById('gs-search-space');
    if (spaceEl) {
        spaceEl.innerText = P === 0
            ? 'ノーブルを1体以上選んでください'
            : `汎用セット候補 ${sets.toLocaleString()}通り × 子 ${K}体`;
    }
}

function gsSetSide(side) {
    if (!(side in GS_SIDE_LABELS)) return;
    gsSide = side;
    gsSave();
    gsUpdateUI();
}

function gsSetSort(sort) {
    if (!(sort in GS_SORTS)) return;
    gsSort = sort;
    gsSave();
    gsUpdateUI();
    if (gsLastResult) gsRenderRanking(); // 並べ替えだけなら再計算不要
}

function gsSetPartnerNoble(checked) {
    gsPartnerNoble = !!checked;
    gsSave();
    gsUpdateUI();
}

function gsReset() {
    searchChildren.gs = new Set(MONSTER_NAMES.map((_, i) => i));
    gsNobles = gsDefaultNobles();
    gsPartnerNoble = true;
    gsSide = 'either';
    gsSort = 'maxLoss';
    gsLastResult = null;
    document.getElementById('gs-results').innerHTML = '';
    gsSave();
    updateSearchChildUI('gs');
    gsUpdateUI();
}

// --- ノーブル一覧の設定モーダル ---
function gsOpenNobleModal() {
    gsRenderNobleModal();
    document.getElementById('gs-noble-modal').classList.add('open');
}

function gsCloseNobleModal() {
    document.getElementById('gs-noble-modal').classList.remove('open');
    gsUpdateUI();
}

function gsToggleNoble(id) {
    if (gsNobles.has(id)) gsNobles.delete(id); else gsNobles.add(id);
    gsSave();
    gsRenderNobleModal();
}

function gsNoblesFromBloodline() {
    gsNobles = new Set(getNobleMonsters());
    gsSave();
    gsRenderNobleModal();
}

function gsNoblesDefault() {
    gsNobles = gsDefaultNobles();
    gsSave();
    gsRenderNobleModal();
}

function gsRenderNobleModal() {
    const grid = document.getElementById('gs-noble-grid');
    if (!grid) return;
    grid.innerHTML = MONSTER_NAMES.map((name, id) => {
        const on = gsNobles.has(id);
        return `
        <div class="modal-item owned-item ${on ? 'is-owned' : 'is-unowned'}" onclick="gsToggleNoble(${id})">
            <img src="images/${name}.png" alt="${name}" style="width:32px; height:32px;">
            <div>${name}</div>
            <div class="owned-state">${on ? 'ノーブル' : '－'}</div>
        </div>`;
    }).join('');
    const count = document.getElementById('gs-noble-modal-count');
    if (count) count.innerText = `${gsNobles.size}体 選択中`;
}

// --- 実行 ---
function runGenericSearch() {
    const children = Array.from(searchChildren.gs || []).sort((a, b) => a - b);
    const nobles = gsNobleList();
    if (children.length === 0) {
        alert('育成モンスター(子)を選択してください');
        return;
    }
    if (nobles.length === 0) {
        alert('ノーブルを1体以上選んでください');
        return;
    }
    const t0 = performance.now();
    const r = gsCompute(children, nobles, gsPartnerNoble, gsSide);
    gsLastResult = {
        ...r, children, nobles, partnerNoble: gsPartnerNoble, side: gsSide,
        elapsed: performance.now() - t0, selected: null
    };
    gsShowAll = false;
    gsRenderResults();
    scrollToResults(document.getElementById('gs-results'));
}

function gsSortedRows() {
    return [...gsLastResult.rows].sort(GS_SORTS[gsSort].cmp);
}

function gsSetLabel(set) {
    return `${MONSTER_NAMES[set[0]]}（${MONSTER_NAMES[set[1]]}・${MONSTER_NAMES[set[2]]}）`;
}

function gsRenderResults() {
    const R = gsLastResult;
    const container = document.getElementById('gs-results');
    const K = R.children.length;
    const childText = K === MONSTER_NAMES.length ? `全血統 ${K}体` : `${K}体`;
    container.innerHTML = `
        <div class="search-status">汎用セット ${R.setCount.toLocaleString()}通りを全探索しました（子 ${childText} / ${GS_SIDE_LABELS[R.side]} / 相方の祖父母${R.partnerNoble ? '1体はノーブル' : 'は自由'}・${(R.elapsed / 1000).toFixed(2)}秒）</div>
        <div class="gs-note">値は秘伝・ノーブル加算なしの相性値です。下がり幅は、その子に合わせて汎用セットを作り分けた場合の最高値との差です。行をタップすると子ごとの内訳を表示します。</div>
        <div id="gs-ranking"></div>`;
    gsRenderRanking();
}

function gsRenderRanking() {
    const R = gsLastResult;
    const el = document.getElementById('gs-ranking');
    if (!R || !el) return;
    const rows = gsSortedRows();
    const shown = gsShowAll ? rows : rows.slice(0, GS_PAGE);
    const selKey = R.selected ? R.selected.join(',') : null;
    el.innerHTML = `
        <div class="gs-sort-line">${GS_SORTS[gsSort].label}</div>
        <div class="gs-table-wrap">
        <table class="gs-table">
            <thead><tr><th>#</th><th>汎用セット 親（祖父・祖母）</th><th>最大<br>下がり幅</th><th>平均<br>下がり幅</th><th>平均</th><th>最低</th></tr></thead>
            <tbody>
            ${shown.map((r, i) => `
                <tr class="${r.set.join(',') === selKey ? 'selected' : ''}" onclick="gsSelectSet(${r.set.join(',')})">
                    <td class="gs-rank">${i + 1}</td>
                    <td class="gs-set">${gsImg(r.set[0], 'gs-icon-p')}<span class="gs-gp">${gsImg(r.set[1], 'gs-icon-gp')}${gsImg(r.set[2], 'gs-icon-gp')}</span><div class="gs-set-name">${gsSetLabel(r.set)}</div></td>
                    <td>${gsNum(r.maxLoss)}</td>
                    <td>${r.avgLoss.toFixed(1)}</td>
                    <td>${r.avg.toFixed(1)}</td>
                    <td>${gsNum(r.min)}</td>
                </tr>`).join('')}
            </tbody>
        </table>
        </div>
        ${!gsShowAll && rows.length > GS_PAGE
            ? `<button class="action-btn gs-more-btn" onclick="gsShowAll = true; gsRenderRanking();">すべて表示（${rows.length.toLocaleString()}件）</button>`
            : ''}`;
}

// 行をタップ: 子ごとの内訳をモーダルで表示 (順位表の位置はそのまま)
function gsSelectSet(g, a, b) {
    const R = gsLastResult;
    if (!R) return;
    R.selected = [g, a, b];
    gsRenderRanking();
    gsRenderDetail();
    const modal = document.getElementById('gs-detail-modal');
    modal.classList.add('open');
    const content = modal.querySelector('.modal-content');
    if (content) content.scrollTop = 0;
}

function gsCloseDetail() {
    document.getElementById('gs-detail-modal').classList.remove('open');
}

// 内訳の組合せをTyrantに入れる (秘伝・ノーブルなし)
function gsApply(index) {
    const R = gsLastResult;
    if (!R || !R.detailItems || !R.detailItems[index]) return;
    gsCloseDetail();
    applyToTyrant(R.detailItems[index].combo, { s3: 0, s2: 0, noble: 0 });
}

function gsRenderDetail() {
    const R = gsLastResult;
    const el = document.getElementById('gs-detail-body');
    if (!R || !el || !R.selected) return;
    const set = R.selected;
    const row = R.rows.find(r => r.set.join(',') === set.join(','));
    const items = R.detail(set).sort((x, y) => y.loss - x.loss || x.v - y.v);
    R.detailItems = items;
    const partnerText = (d) => {
        const p = d.side === 'father' ? [d.combo.m, d.combo.mf, d.combo.mm] : [d.combo.f, d.combo.ff, d.combo.fm];
        return `${gsImg(p[0], 'gs-icon-p')}<span class="gs-gp">${gsImg(p[1], 'gs-icon-gp')}${gsImg(p[2], 'gs-icon-gp')}</span><div class="gs-set-name">${gsSetLabel(p)}</div>`;
    };
    el.innerHTML = `
        <div class="gs-detail-card">
            <div class="result-header">
                <div class="gs-detail-title">${gsImg(set[0], 'gs-icon-title')}<span class="gs-gp">${gsImg(set[1], 'gs-icon-gp')}${gsImg(set[2], 'gs-icon-gp')}</span>${gsSetLabel(set)}</div>
                <div class="result-sub">最大下がり幅 ${gsNum(row.maxLoss)} / 平均下がり幅 ${row.avgLoss.toFixed(1)} / 平均 ${row.avg.toFixed(1)} / 最低 ${gsNum(row.min)}</div>
            </div>
            <div class="gs-table-wrap">
            <table class="gs-table gs-detail-table">
                <thead><tr><th>子</th><th>値</th><th>作り<br>分け</th><th>下がり<br>幅</th><th>最適な相方</th><th></th></tr></thead>
                <tbody>
                ${items.map((d, i) => `
                    <tr>
                        <td class="gs-child">${gsImg(d.c, 'gs-icon-p')}<div class="gs-set-name">${MONSTER_NAMES[d.c]}</div></td>
                        <td>${gsNum(d.v)}<div class="gs-side">${R.side === 'either' ? (d.side === 'father' ? '父側' : '母側') : ''}</div></td>
                        <td>${gsNum(d.tailored)}</td>
                        <td>${gsNum(d.loss)}</td>
                        <td class="gs-set">${partnerText(d)}<div class="gs-side">相方は${d.side === 'father' ? '母親側' : '父親側'}</div></td>
                        <td><button class="mini-action-btn gs-apply-btn" onclick="gsApply(${i})" title="Tyrantへ適用">適用</button></td>
                    </tr>`).join('')}
                </tbody>
            </table>
            </div>
            <div class="gs-note">「適用」で、汎用セットと最適な相方の組合せを秘伝・ノーブルなしでTyrantに入れます。</div>
        </div>`;
}

// --- 初期化 ---
gsLoad();
document.addEventListener('DOMContentLoaded', () => {
    updateSearchChildUI('gs');
    gsUpdateUI();
});
