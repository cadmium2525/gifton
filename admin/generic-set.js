// =============================================================
// --- 汎用セット探索 (管理者版のみ) ---
// =============================================================
// 片親側 (親・祖父・祖母) を1セットに固定し、相方 (もう片方の親・祖父母) を
// 子ごとに選び直す使い方で、どのセットが最も汎用的かを全通り比べる。
//
//   子         : 全血統 (33体) で固定。子のオーラを1色指定できる
//   汎用セット : ノーブル (データタブ「血統データ」のノーブル列) から 親1体 + 祖父母2体 (順不同・重複可)
//                高潔探索と同じ決まり: 親は所持ノーブルのみ、祖父母は「レンタルを使用する」なら1体まで未所持
//                所持状況・「レンタルを使用する」は高潔探索と共通
//   相方       : 親と祖父母 (ノーブル枠以外) は、子のオーラを持つ血統 (血統データのオーラ列) から選ぶ
//                (オーラ指定なしなら33血統から)。祖父母の1体はノーブル枠 (設定でオフ可) で、
//                ノーブル枠はオーラ・所持状況を問わない
//   評価       : 子ごとに相方を最適に選んだときの相性値 (秘伝・ノーブル加算なし)
//   下がり幅   : その子に合わせて汎用セットを作り分けた場合 (同じ条件の候補の中で) の最高値との差
//
// js/script.js の関数・状態 (相性表、血統データ、ノーブル判定、所持状況、タイラントへの適用など) を使う。
// この画面だけの設定は公開版と重ならないキー mf_admin_generic に保存する。

const GS_SIDE_LABELS = { either: '子ごとに良いほう', father: '父親側', mother: '母親側' };
const GS_SORTS = {
    maxLoss: { label: '最大下がり幅が小さい順', cmp: (a, b) => a.maxLoss - b.maxLoss || b.avg - a.avg || b.min - a.min },
    avg: { label: '平均値が高い順', cmp: (a, b) => b.avg - a.avg || a.maxLoss - b.maxLoss || b.min - a.min },
    min: { label: '最低値が高い順', cmp: (a, b) => b.min - a.min || b.avg - a.avg || a.maxLoss - b.maxLoss },
    avgLoss: { label: '平均下がり幅が小さい順', cmp: (a, b) => a.avgLoss - b.avgLoss || a.maxLoss - b.maxLoss || b.min - a.min }
};
const GS_PAGE = 20; // 順位表の初期表示件数
const GS_AURAS = ['赤', '青', '黄', '緑', '白', '黒']; // 子のオーラ ('' は指定なし)

let gsAura = '';               // 子のオーラ
let gsPartnerNoble = true;     // 相方の祖父母のうち1体をノーブルにするか
let gsSide = 'either';         // 汎用セットを置く側
let gsSort = 'maxLoss';        // 並べ替え
let gsLastResult = null;       // 直近の探索結果
let gsShowAll = false;         // 順位表をすべて表示するか

// --- 保存・復元 ---
function gsLoad() {
    const saved = readStoredJSON('mf_admin_generic');
    if (saved && typeof saved === 'object') {
        if (GS_AURAS.includes(saved.aura)) gsAura = saved.aura;
        if (typeof saved.partnerNoble === 'boolean') gsPartnerNoble = saved.partnerNoble;
        if (saved.side in GS_SIDE_LABELS) gsSide = saved.side;
        if (saved.sort in GS_SORTS) gsSort = saved.sort;
    }
}

function gsSave() {
    try {
        localStorage.setItem('mf_admin_generic', JSON.stringify({
            aura: gsAura,
            partnerNoble: gsPartnerNoble,
            side: gsSide,
            sort: gsSort
        }));
    } catch (e) {
        console.error(e);
    }
}

// script.js の処理に、この画面の保存・表示更新を足す
const gsBaseSave = saveToLocalStorage;
saveToLocalStorage = function () {
    gsBaseSave();
    gsSave();
};
// 所持状況・レンタル設定・ノーブル列 (データタブ) が変わったとき
const gsBaseOwnedUI = updateOwnedNobleUI;
updateOwnedNobleUI = function () {
    gsBaseOwnedUI();
    gsUpdateUI();
};
// 血統データのオーラ列が変わったとき (相方の候補が変わる)
const gsBaseToggleBloodline = toggleBloodlineCheck;
toggleBloodlineCheck = function (name, aura, checked) {
    gsBaseToggleBloodline(name, aura, checked);
    if (aura !== 'ノーブル') gsUpdateUI(); // ノーブル列は updateOwnedNobleUI 経由で更新済み
};

// --- 候補 ---
// 汎用セットの候補。高潔探索 (getNobleSearchPool) と同じ決まり
function gsPool() {
    const pool = getNobleSearchPool();
    return {
        nobles: pool.nobles, owned: pool.owned, unowned: pool.unowned, useRental: pool.useRental,
        mode: pool.useRental ? 'rental' : 'owned',
        parents: pool.owned,
        grandparents: pool.grandparents,
        gpFilter: pool.rentalFilter || null
    };
}

// 汎用セット候補: 親 × 祖父母 (順不同・重複可・祖父母の制約つき)
function gsBuildSets(P) {
    const sets = [];
    const gp = P.grandparents;
    for (const g of P.parents) {
        for (let i = 0; i < gp.length; i++) {
            for (let j = i; j < gp.length; j++) {
                if (P.gpFilter && !P.gpFilter(gp[i], gp[j])) continue;
                sets.push([g, gp[i], gp[j]]);
            }
        }
    }
    return sets;
}

const GS_MODE_LABELS = {
    rental: '所持ノーブル（祖父母は1体までレンタル）',
    owned: '所持ノーブルのみ（レンタルなし）'
};

// 相方の親・祖父母 (ノーブル枠以外) の候補: 子のオーラを持つ血統 (指定なしなら全血統)
function gsAuraMonsters(aura) {
    const ids = MONSTER_NAMES.map((_, i) => i);
    if (!aura) return ids;
    return ids.filter(i => {
        const d = currentBloodlineData[MONSTER_NAMES[i]];
        return !!d && d[aura] === true;
    });
}

const gsAuraText = (aura) => aura ? `${aura}オーラ` : 'オーラ指定なし';

// --- 計算 ---
// 汎用セットの全候補を評価する
// partnerIds: 相方の親と祖父母 (ノーブル枠以外) に使える血統
function gsCompute(children, P, partnerNoble, side, partnerIds) {
    const C = COMPATIBILITY_MATRIX;
    const h = (c, p, x) => Math.min(C[p][x], C[c][x]); // 祖父母1体ぶん
    const argmax = (list, f) => {
        let best = list[0], bv = f(best);
        for (const x of list) { const v = f(x); if (v > bv) { bv = v; best = x; } }
        return best;
    };

    // 相方の親 p ごとの最適な祖父母 (x: ノーブル枠, y: オーラ枠) と、相方側の値 A = C[c][p] + 祖父母
    // 祖父母2体の値は足し算で独立なので、枠ごとに最大を選べばよい
    const partner = {};
    for (const c of children) {
        partner[c] = {};
        for (const p of partnerIds) {
            const y = argmax(partnerIds, v => h(c, p, v));
            const x = partnerNoble ? argmax(P.nobles, v => h(c, p, v)) : y;
            partner[c][p] = { x, y, A: C[c][p] + h(c, p, x) + h(c, p, y) };
        }
    }
    // 汎用セットの親 g と子 c ごとに、相方の親を最適に選んだ値 (父母間の相性は向きで変わる)
    const bestPartner = (c, g, gSide) => {
        let best = -Infinity, p0 = partnerIds[0];
        for (const p of partnerIds) {
            const cross = gSide === 'father' ? C[g][p] : C[p][g];
            const v = partner[c][p].A + cross;
            if (v > best) { best = v; p0 = p; }
        }
        return { v: best, p: p0 };
    };
    const bp = {};
    for (const c of children) {
        bp[c] = {};
        for (const g of P.parents) bp[c][g] = { father: bestPartner(c, g, 'father'), mother: bestPartner(c, g, 'mother') };
    }

    const sets = gsBuildSets(P);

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
    // 子ごとの「作り分けた場合」の最高値 (同じ条件の候補の中で)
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

// 親・祖父・祖母のアイコンと名前。marked に含まれる血統 (未所持) はオレンジで示す
function gsTrioHTML(trio, marked, titleCls = 'gs-icon-p') {
    const isMarked = (id) => !!marked && marked.has(id);
    const icon = (id, cls) => gsImg(id, cls + (isMarked(id) ? ' gs-unowned-icon' : ''));
    const name = (id) => isMarked(id) ? `<span class="gs-unowned-name">${MONSTER_NAMES[id]}</span>` : MONSTER_NAMES[id];
    return `${icon(trio[0], titleCls)}<span class="gs-gp">${icon(trio[1], 'gs-icon-gp')}${icon(trio[2], 'gs-icon-gp')}</span>`
        + `<div class="gs-set-name">${name(trio[0])}（${name(trio[1])}・${name(trio[2])}）</div>`;
}

function gsSetLabel(set) {
    return `${MONSTER_NAMES[set[0]]}（${MONSTER_NAMES[set[1]]}・${MONSTER_NAMES[set[2]]}）`;
}

function gsUpdateUI() {
    const P = gsPool();

    // 子のオーラと、相方に使える血統
    document.querySelectorAll('#gs-aura-btns .gs-aura-btn').forEach(el => el.classList.toggle('active', el.dataset.aura === gsAura));
    const partnerIds = gsAuraMonsters(gsAura);
    const auraLabel = document.getElementById('gs-aura-label');
    if (auraLabel) {
        auraLabel.innerText = gsAura
            ? `${gsAura}オーラの血統 ${partnerIds.length}体（相方の親・祖父母の候補）`
            : 'オーラ指定なし（相方は全血統から選びます）';
    }
    const auraIcons = document.getElementById('gs-aura-icons');
    if (auraIcons) {
        auraIcons.style.display = gsAura ? '' : 'none';
        auraIcons.innerHTML = partnerIds.length
            ? partnerIds.map(id => gsImg(id, 'owned-icon')).join('')
            : '<span class="owned-none">なし（データタブの血統データでオーラを設定してください）</span>';
    }

    // 所持ノーブル (高潔探索と共通)
    const countEl = document.getElementById('gs-owned-count');
    if (countEl) countEl.innerText = `所持 ${P.owned.length}体 / 未所持 ${P.unowned.size}体`;
    const icons = (ids) => ids.length
        ? ids.map(id => gsImg(id, 'owned-icon')).join('')
        : '<span class="owned-none">なし</span>';
    const ownedEl = document.getElementById('gs-owned-icons');
    if (ownedEl) ownedEl.innerHTML = icons(P.owned);
    const unownedEl = document.getElementById('gs-unowned-icons');
    if (unownedEl) {
        unownedEl.innerHTML = icons(Array.from(P.unowned));
        unownedEl.classList.toggle('rental-off', P.mode === 'owned');
    }
    const unownedLabel = document.getElementById('gs-unowned-label');
    if (unownedLabel) {
        unownedLabel.innerText = P.mode === 'rental'
            ? '未所持（汎用セットの祖父母のレンタル候補）'
            : '未所持（レンタルを使用しないため探索に使いません）';
    }
    const rentalBox = document.getElementById('gs-use-rental');
    if (rentalBox) rentalBox.checked = P.useRental;

    const partnerBox = document.getElementById('gs-partner-noble');
    if (partnerBox) partnerBox.checked = gsPartnerNoble;
    document.querySelectorAll('#gs-side-tabs .sub-tab').forEach(el => el.classList.toggle('active', el.dataset.side === gsSide));
    const sortSel = document.getElementById('gs-sort');
    if (sortSel) sortSel.value = gsSort;

    const spaceEl = document.getElementById('gs-search-space');
    if (spaceEl) {
        const count = gsBuildSets(P).length;
        if (P.nobles.length === 0) {
            spaceEl.innerText = 'ノーブルがいません（データタブの血統データで設定してください）';
        } else if (P.owned.length === 0) {
            spaceEl.innerText = '所持ノーブルを設定すると探索できます';
        } else if (partnerIds.length === 0) {
            spaceEl.innerText = `${gsAura}オーラの血統がいません（データタブの血統データで設定してください）`;
        } else {
            spaceEl.innerText = `汎用セット候補 ${count.toLocaleString()}通り × 子 全血統${MONSTER_NAMES.length}体`;
        }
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

function gsSetAura(aura) {
    if (aura !== '' && !GS_AURAS.includes(aura)) return;
    gsAura = aura;
    gsSave();
    gsUpdateUI();
}

// この画面の設定を初期値に戻す (所持状況・レンタル設定は高潔探索と共通なので変えない)
function gsReset() {
    gsAura = '';
    gsPartnerNoble = true;
    gsSide = 'either';
    gsSort = 'maxLoss';
    gsLastResult = null;
    document.getElementById('gs-results').innerHTML = '';
    gsSave();
    gsUpdateUI();
}

// --- 実行 ---
function runGenericSearch() {
    const children = MONSTER_NAMES.map((_, i) => i); // 子は全血統で固定
    const P = gsPool();
    const partnerIds = gsAuraMonsters(gsAura);
    if (P.nobles.length === 0) {
        alert('ノーブルがいません。\nデータタブ「血統データ」のノーブル列で設定してください。');
        return;
    }
    if (P.owned.length === 0) {
        alert('所持ノーブルが設定されていません。\n「設定を開く」から所持しているノーブルを選んでください。');
        return;
    }
    if (partnerIds.length === 0) {
        alert(`${gsAura}オーラの血統がいません。\nデータタブ「血統データ」の${gsAura}列で設定してください。`);
        return;
    }
    if (gsBuildSets(P).length === 0) {
        alert('条件に合う汎用セットがありません。所持ノーブルとレンタルの設定を確認してください。');
        return;
    }
    const t0 = performance.now();
    const r = gsCompute(children, P, gsPartnerNoble, gsSide, partnerIds);
    gsLastResult = {
        ...r, children, pool: P, partnerNoble: gsPartnerNoble, side: gsSide, aura: gsAura,
        marked: new Set(P.unowned), // 未所持 (レンタル) のノーブルを結果で示す
        elapsed: performance.now() - t0, selected: null
    };
    gsShowAll = false;
    gsRenderResults();
    scrollToResults(document.getElementById('gs-results'));
}

function gsSortedRows() {
    return [...gsLastResult.rows].sort(GS_SORTS[gsSort].cmp);
}

function gsMarkNote(R) {
    if (!R.marked || R.marked.size === 0 || R.pool.mode !== 'rental') return '';
    return 'オレンジは未所持（レンタル）のノーブルです。';
}

// 相方の条件の説明
function gsPartnerText(R) {
    const from = R.aura ? `${R.aura}オーラ` : '全血統';
    return R.partnerNoble
        ? `親と祖父母1体は${from}、祖父母のもう1体はノーブル`
        : `親と祖父母は${from}`;
}

function gsRenderResults() {
    const R = gsLastResult;
    const container = document.getElementById('gs-results');
    container.innerHTML = `
        <div class="search-status">汎用セット ${R.setCount.toLocaleString()}通りを全探索しました（${(R.elapsed / 1000).toFixed(2)}秒）</div>
        <div class="gs-conditions">
            子: 全血統 ${R.children.length}体（${gsAuraText(R.aura)}） ／ 汎用セット: ${GS_MODE_LABELS[R.pool.mode]} ／ 置く側: ${GS_SIDE_LABELS[R.side]} ／ 相方: ${gsPartnerText(R)}
        </div>
        <div class="gs-note">値は秘伝・ノーブル加算なしの相性値です。下がり幅は、同じ条件の中でその子に合わせて汎用セットを作り分けた場合の最高値との差です。${gsMarkNote(R)}行をタップすると子ごとの内訳を表示します。</div>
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
                    <td class="gs-set">${gsTrioHTML(r.set, R.marked)}</td>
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
    const partnerTrio = (d) => d.side === 'father' ? [d.combo.m, d.combo.mf, d.combo.mm] : [d.combo.f, d.combo.ff, d.combo.fm];
    const note = gsMarkNote(R);
    el.innerHTML = `
        <div class="gs-detail-card">
            <div class="result-header">
                <div class="gs-detail-title">${gsTrioHTML(set, R.marked, 'gs-icon-title')}</div>
                <div class="result-sub">最大下がり幅 ${gsNum(row.maxLoss)} / 平均下がり幅 ${row.avgLoss.toFixed(1)} / 平均 ${row.avg.toFixed(1)} / 最低 ${gsNum(row.min)}</div>
                ${note ? `<div class="gs-note" style="margin:4px 0 0;">${note}</div>` : ''}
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
                        <td class="gs-set">${gsTrioHTML(partnerTrio(d), null)}<div class="gs-side">相方は${d.side === 'father' ? '母親側' : '父親側'}</div></td>
                        <td><button class="mini-action-btn gs-apply-btn" onclick="gsApply(${i})" title="Tyrantへ適用">適用</button></td>
                    </tr>`).join('')}
                </tbody>
            </table>
            </div>
            <div class="gs-note">最適な相方は、${gsPartnerText(R)}から選んでいます${R.partnerNoble ? '（相方の祖父母は、左がノーブル枠・右がオーラ枠。ノーブル枠のオーラ・所持状況は問いません）' : ''}。「適用」で、汎用セットと最適な相方の組合せを秘伝・ノーブルなしでTyrantに入れます。</div>
        </div>`;
}

// --- 初期化 ---
gsLoad();
document.addEventListener('DOMContentLoaded', gsUpdateUI);
