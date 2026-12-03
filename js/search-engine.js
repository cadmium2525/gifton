// =============================================================
// 系統探索エンジン (分枝限定法 / Branch & Bound)
// -------------------------------------------------------------
// 子 c に対する相性値:
//   S(c) = C[c][f] + min(C[f][ff], C[c][ff]) + min(C[f][fm], C[c][fm])
//        + C[c][m] + min(C[m][mf], C[c][mf]) + min(C[m][mm], C[c][mm])
//        + C[f][m] + 224
//
// 評価値は辞書式 (primary, secondary) で比較する。
//   primary   : mode 'min'   → 対象血統の最低相性値 (最低保証)
//               mode 'count' → threshold 以上となる対象血統の数
//   secondary : 対象血統の相性値の合計 (同点時のタイブレーク)
//
// 親 (f, m) を決めると祖父母の寄与は父側・母側で独立になるので、
//   1) 親ペアごとの上界で並べ替え → 上界が上位N件に届かない時点で探索終了
//   2) 父側祖父母ペアごとの上界で並べ替え → 届かない時点で打ち切り
//   3) 母側祖父母ペアは早期打ち切り付きで評価
// という3段の枝刈りを行う。結果は総当たりと同じ (厳密解)。
// 同じ候補集合を持つ祖父/祖母の枠は順不同として扱い、入れ替えただけの
// 重複組合せは列挙しない。
// =============================================================
(function (root) {
    'use strict';

    const BASE_SCORE = 224;

    const now = (typeof performance !== 'undefined' && performance.now)
        ? () => performance.now()
        : () => Date.now();

    function uniqSorted(list) {
        return Array.from(new Set(list)).sort((a, b) => a - b);
    }

    function sameList(a, b) {
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) {
            if (a[i] !== b[i]) return false;
        }
        return true;
    }

    // 祖父母2枠の候補ペア数 (filter(a, b) が false のペアは数えない)
    function countPairs(candA, candB, filter) {
        if (filter) return buildPairs(candA, candB, filter).length / 2;
        const a = uniqSorted(candA);
        const b = uniqSorted(candB);
        if (sameList(a, b)) return a.length * (a.length + 1) / 2;
        return a.length * b.length;
    }

    // 祖父母2枠の候補ペアを [a0, b0, a1, b1, ...] の形で返す
    // filter(a, b) を渡すと、それが true のペアだけを残す (例: レンタルは片方まで)
    function buildPairs(candA, candB, filter) {
        const a = uniqSorted(candA);
        const b = uniqSorted(candB);
        const out = [];
        const add = (x, y) => {
            if (!filter || filter(x, y)) out.push(x, y);
        };
        if (sameList(a, b)) {
            for (let i = 0; i < a.length; i++) {
                for (let j = i; j < a.length; j++) add(a[i], a[j]);
            }
        } else {
            for (const x of a) {
                for (const y of b) add(x, y);
            }
        }
        return Int32Array.from(out);
    }

    // 祖父/祖母の入れ替えを同一視した系統キー
    function lineageKey(e) {
        const a = Math.min(e.ff, e.fm), b = Math.max(e.ff, e.fm);
        const c = Math.min(e.mf, e.mm), d = Math.max(e.mf, e.mm);
        return e.f + ',' + a + ',' + b + ',' + e.m + ',' + c + ',' + d;
    }

    // 上位N件を保持するリスト (降順)
    class TopList {
        constructor(limit) {
            this.limit = limit;
            this.items = [];
            this.keys = new Set();
        }

        get full() {
            return this.items.length >= this.limit;
        }

        get worst() {
            return this.items[this.items.length - 1];
        }

        canBeat(p, s) {
            if (this.items.length < this.limit) return true;
            const w = this.items[this.items.length - 1];
            return p > w.p || (p === w.p && s > w.s);
        }

        insert(entry) {
            if (!this.canBeat(entry.p, entry.s)) return false;
            const key = lineageKey(entry);
            if (this.keys.has(key)) return false;
            let i = this.items.length;
            while (i > 0) {
                const o = this.items[i - 1];
                if (o.p > entry.p || (o.p === entry.p && o.s >= entry.s)) break;
                i--;
            }
            this.items.splice(i, 0, entry);
            this.keys.add(key);
            if (this.items.length > this.limit) {
                const removed = this.items.pop();
                this.keys.delete(lineageKey(removed));
            }
            return true;
        }
    }

    /**
     * 探索インスタンスを作る。
     * opts = {
     *   matrix:     相性表 (C[若い世代][古い世代])
     *   children:   評価対象の子 (血統ID配列)
     *   mode:       'min' | 'count'
     *   threshold:  mode 'count' の目標相性値
     *   candidates: { f, ff, fm, m, mf, mm } 各枠の候補ID配列 (固定枠は要素1つ)
     *   pairFilter: { father(a, b), mother(a, b) } 祖父母ペアの制約 (省略可)
     *   top:        既存の TopList (複数探索で上位を共有する場合)
     *   limit:      上位件数 (top 未指定時, 既定 10)
     * }
     */
    function createSearch(opts) {
        const C = opts.matrix;
        const children = Int32Array.from(uniqSorted(opts.children || []));
        const K = children.length;
        const isCount = opts.mode === 'count';
        const T = Number(opts.threshold) || 0;
        const top = opts.top || new TopList(opts.limit || 10);
        const cand = opts.candidates;

        const val = (younger, older) => {
            const row = C[younger];
            return (row && row[older]) || 0;
        };

        const lists = {};
        let empty = K === 0;
        for (const key of ['f', 'ff', 'fm', 'm', 'mf', 'mm']) {
            lists[key] = uniqSorted(cand[key] || []);
            if (lists[key].length === 0) empty = true;
        }

        const pairFilter = opts.pairFilter || {};
        const fatherPairs = buildPairs(lists.ff, lists.fm, pairFilter.father);
        const shareSide = sameList(lists.ff, lists.mf) && sameList(lists.fm, lists.mm)
            && pairFilter.father === pairFilter.mother;
        const motherPairs = shareSide ? fatherPairs : buildPairs(lists.mf, lists.mm, pairFilter.mother);
        const OF = fatherPairs.length / 2;
        const OM = motherPairs.length / 2;
        if (OF === 0 || OM === 0) empty = true;

        const searchSpace = lists.f.length * lists.m.length * OF * OM;

        // 親 p ・祖父母ペア o ごとの寄与ベクトル (子ごと) を親単位でキャッシュ
        function makeSideCache(pairs) {
            return { pairs, O: pairs.length / 2, cache: new Map() };
        }
        const fatherSide = makeSideCache(fatherPairs);
        const motherSide = shareSide ? fatherSide : makeSideCache(motherPairs);

        function sideTable(side, p) {
            let t = side.cache.get(p);
            if (t) return t;
            const { pairs, O } = side;
            const vec = new Float64Array(O * K);
            const sum = new Float64Array(O);
            const max = new Float64Array(K).fill(-Infinity);
            let maxSum = -Infinity;
            const gCache = new Map();
            const gOf = (x) => {
                let g = gCache.get(x);
                if (!g) {
                    g = new Float64Array(K);
                    const px = val(p, x);
                    for (let k = 0; k < K; k++) {
                        const cx = val(children[k], x);
                        g[k] = px < cx ? px : cx;
                    }
                    gCache.set(x, g);
                }
                return g;
            };
            for (let o = 0; o < O; o++) {
                const ga = gOf(pairs[2 * o]);
                const gb = gOf(pairs[2 * o + 1]);
                const off = o * K;
                let s = 0;
                for (let k = 0; k < K; k++) {
                    const v = ga[k] + gb[k];
                    vec[off + k] = v;
                    s += v;
                    if (v > max[k]) max[k] = v;
                }
                sum[o] = s;
                if (s > maxSum) maxSum = s;
            }
            t = { vec, sum, max, maxSum };
            side.cache.set(p, t);
            return t;
        }

        // ---- Level 1: 親ペアの上界を計算して降順に並べる ----
        const pairList = [];
        if (!empty) {
            for (const f of lists.f) {
                const Ft = sideTable(fatherSide, f);
                for (const m of lists.m) {
                    const Mt = sideTable(motherSide, m);
                    const fmv = val(f, m) + BASE_SCORE;
                    let P = isCount ? 0 : Infinity;
                    let sumBase = 0;
                    for (let k = 0; k < K; k++) {
                        const c = children[k];
                        const b = val(c, f) + val(c, m) + fmv;
                        sumBase += b;
                        const ub = b + Ft.max[k] + Mt.max[k];
                        if (isCount) {
                            if (ub >= T) P++;
                        } else if (ub < P) {
                            P = ub;
                        }
                    }
                    pairList.push({ f, m, P, S: sumBase + Ft.maxSum + Mt.maxSum });
                }
            }
            pairList.sort((a, b) => (b.P - a.P) || (b.S - a.S));
        }

        const base = new Float64Array(K);
        const partial = new Float64Array(K);
        let evaluated = 0;

        function processPair(pr) {
            const f = pr.f, m = pr.m;
            const Ft = sideTable(fatherSide, f);
            const Mt = sideTable(motherSide, m);
            const Fvec = Ft.vec, Mvec = Mt.vec, Mmax = Mt.max, Msum = Mt.sum;
            const fmv = val(f, m) + BASE_SCORE;
            let sumBase = 0;
            for (let k = 0; k < K; k++) {
                const c = children[k];
                const b = val(c, f) + val(c, m) + fmv;
                base[k] = b;
                sumBase += b;
            }

            // ---- Level 2: 父側祖父母ペア ----
            const level2 = [];
            for (let o1 = 0; o1 < OF; o1++) {
                const off = o1 * K;
                let P;
                if (isCount) {
                    P = 0;
                    for (let k = 0; k < K; k++) {
                        if (base[k] + Fvec[off + k] + Mmax[k] >= T) P++;
                    }
                } else {
                    P = Infinity;
                    for (let k = 0; k < K; k++) {
                        const v = base[k] + Fvec[off + k] + Mmax[k];
                        if (v < P) P = v;
                    }
                }
                const S = sumBase + Ft.sum[o1] + Mt.maxSum;
                if (top.canBeat(P, S)) level2.push({ o1, P, S });
            }
            level2.sort((a, b) => (b.P - a.P) || (b.S - a.S));

            for (const cd of level2) {
                if (!top.canBeat(cd.P, cd.S)) break;
                const o1 = cd.o1;
                const off1 = o1 * K;
                for (let k = 0; k < K; k++) partial[k] = base[k] + Fvec[off1 + k];
                const sumPartial = sumBase + Ft.sum[o1];

                // ---- Level 3: 母側祖父母ペア (早期打ち切り付き評価) ----
                for (let o2 = 0; o2 < OM; o2++) {
                    const S = sumPartial + Msum[o2];
                    const off2 = o2 * K;
                    let P;
                    evaluated++;
                    if (top.items.length >= top.limit) {
                        const w = top.items[top.items.length - 1];
                        // 合計で勝てない場合は primary で厳密に上回る必要がある
                        const strict = !(S > w.s);
                        if (isCount) {
                            const allowedMiss = K - (strict ? w.p + 1 : w.p);
                            if (allowedMiss < 0) continue;
                            let miss = 0, k = 0;
                            for (; k < K; k++) {
                                if (partial[k] + Mvec[off2 + k] < T && ++miss > allowedMiss) break;
                            }
                            if (k < K) continue;
                            P = K - miss;
                        } else {
                            const lim = w.p;
                            let mn = Infinity, k = 0;
                            for (; k < K; k++) {
                                const v = partial[k] + Mvec[off2 + k];
                                if (v < mn) {
                                    mn = v;
                                    if (strict ? mn <= lim : mn < lim) break;
                                }
                            }
                            if (k < K) continue;
                            P = mn;
                        }
                    } else if (isCount) {
                        P = 0;
                        for (let k = 0; k < K; k++) {
                            if (partial[k] + Mvec[off2 + k] >= T) P++;
                        }
                    } else {
                        P = Infinity;
                        for (let k = 0; k < K; k++) {
                            const v = partial[k] + Mvec[off2 + k];
                            if (v < P) P = v;
                        }
                    }
                    top.insert({
                        p: P, s: S,
                        f: f, ff: fatherPairs[2 * o1], fm: fatherPairs[2 * o1 + 1],
                        m: m, mf: motherPairs[2 * o2], mm: motherPairs[2 * o2 + 1]
                    });
                }
            }
        }

        let index = 0;
        let done = empty || pairList.length === 0;

        return {
            top,
            searchSpace,
            totalPairs: pairList.length,
            get evaluated() { return evaluated; },
            get done() { return done; },
            progress() {
                if (done) return 1;
                return pairList.length ? index / pairList.length : 1;
            },
            // deadline (performance.now 基準) まで処理する。完了したら true
            step(deadline) {
                while (!done) {
                    if (index >= pairList.length) {
                        done = true;
                        break;
                    }
                    const pr = pairList[index];
                    // 親ペアは上界の降順なので、届かなくなったら残りも全て届かない
                    if (!top.canBeat(pr.P, pr.S)) {
                        done = true;
                        break;
                    }
                    processPair(pr);
                    index++;
                    if (now() >= deadline) break;
                }
                return done;
            },
            runToCompletion() {
                while (!this.step(Infinity)) { /* continue */ }
                return top;
            }
        };
    }

    // 複数の探索を時間分割で実行する (UIを固めない)
    function runChunked(searches, options) {
        const opts = options || {};
        const slice = opts.sliceMs || 30;
        const onProgress = opts.onProgress || (() => { });
        let cancelled = false;
        const startedAt = now();

        const totalWeight = searches.reduce((a, s) => a + Math.max(1, s.totalPairs), 0) || 1;

        const promise = new Promise((resolve, reject) => {
            let i = 0;
            const tick = () => {
                if (cancelled) {
                    resolve({ cancelled: true, elapsed: now() - startedAt });
                    return;
                }
                try {
                    const deadline = now() + slice;
                    while (i < searches.length && now() < deadline) {
                        if (searches[i].step(deadline)) i++;
                    }
                } catch (e) {
                    reject(e);
                    return;
                }
                if (i >= searches.length) {
                    resolve({ cancelled: false, elapsed: now() - startedAt });
                    return;
                }
                let doneWeight = 0;
                for (let j = 0; j < searches.length; j++) {
                    const w = Math.max(1, searches[j].totalPairs);
                    doneWeight += j < i ? w : (j === i ? w * searches[j].progress() : 0);
                }
                onProgress(doneWeight / totalWeight, now() - startedAt);
                setTimeout(tick, 0);
            };
            setTimeout(tick, 0);
        });

        return {
            promise,
            cancel() { cancelled = true; }
        };
    }

    const api = { createSearch, runChunked, TopList, countPairs, lineageKey, BASE_SCORE };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    } else {
        root.LineageSearch = api;
    }
})(typeof window !== 'undefined' ? window : this);
