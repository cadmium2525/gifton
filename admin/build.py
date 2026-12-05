#!/usr/bin/env python3
"""管理者版 (admin/index.html) を公開版 (index.html) から作る。

公開版の画面に「汎用セット探索」タブを足したものを admin/index.html に書き出す。
公開版のファイルは一切変更しない。JS・CSS・画像は公開版のものを共有する
(<base href="../"> で相対パスをサイトのトップから解決する)。

公開版の index.html を更新したら、このスクリプトを実行して管理者版にも反映する:
    python3 admin/build.py
"""
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / 'index.html'
DST = ROOT / 'admin' / 'index.html'

ADMIN_VERSION = '5'  # admin/*.js, admin/*.css を変えたら上げる (キャッシュ対策)

SECTION = '''        <!-- 管理者版のみ: 汎用セット探索 -->
        <section id="tab-generic">
            <div class="feature-title">汎用セット探索<span class="admin-badge">管理者版</span></div>
            <div class="feature-lead">片親側（親・祖父・祖母）を1セットに固定し、相方を子ごとに選び直す使い方で、どのセットが最も汎用的かを全通り比べます。</div>

            <!-- 育成モンスター (子) のオーラ。子は全血統で固定 -->
            <div class="input-group">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                    <label>育成モンスター (子) のオーラ</label>
                    <button onclick="gsReset()"
                        style="font-size:0.75rem; padding:4px 8px; background:#444; border:none; color:#eee; border-radius:4px; cursor:pointer;">リセット</button>
                </div>
                <div id="gs-aura-btns" class="gs-aura-row">
                    <button class="aura-btn gs-aura-btn" data-aura="赤" style="background:#8B0000;" onclick="gsSetAura('赤')">赤</button>
                    <button class="aura-btn gs-aura-btn" data-aura="青" style="background:#1a3a8B;" onclick="gsSetAura('青')">青</button>
                    <button class="aura-btn gs-aura-btn" data-aura="黄" style="background:#7a6a00;" onclick="gsSetAura('黄')">黄</button>
                    <button class="aura-btn gs-aura-btn" data-aura="緑" style="background:#0a5a0a;" onclick="gsSetAura('緑')">緑</button>
                    <button class="aura-btn gs-aura-btn" data-aura="白" style="background:#555;" onclick="gsSetAura('白')">白</button>
                    <button class="aura-btn gs-aura-btn" data-aura="黒" style="background:#222;" onclick="gsSetAura('黒')">黒</button>
                    <button class="aura-btn gs-aura-btn" data-aura="" style="background:#444;" onclick="gsSetAura('')">指定なし</button>
                </div>
                <div id="gs-aura-label" class="owned-list-label"></div>
                <div id="gs-aura-icons" class="excluded-list owned-list"></div>
                <div class="input-note">※子は全血統（33体）で比べます。相方の親と祖父母（ノーブル枠以外）は、データタブ「血統データ」でこのオーラにチェックがある血統から選びます</div>
            </div>

            <!-- 所持ノーブル (高潔探索と共通) -->
            <div class="input-group">
                <label>所持ノーブル（高潔探索と共通）</label>
                <div style="display:flex; justify-content:space-between; align-items:center;">
                    <button class="action-btn"
                        style="background:#444; font-size:0.9rem; width:auto; padding:8px 15px; margin-top:0;"
                        onclick="openOwnedModal()">設定を開く</button>
                    <div id="gs-owned-count" style="font-size:0.8rem; color:#aaa;">所持 0体 / 未所持 0体</div>
                </div>
                <label class="rental-toggle">
                    <input type="checkbox" id="gs-use-rental" checked onchange="setNobleUseRental(this.checked)">
                    <span>レンタルを使用する<small>（汎用セットの祖父母に1体まで未所持を使う）</small></span>
                </label>
                <div class="owned-list-label">所持</div>
                <div id="gs-owned-icons" class="excluded-list owned-list"></div>
                <div id="gs-unowned-label" class="owned-list-label">未所持（汎用セットの祖父母のレンタル候補）</div>
                <div id="gs-unowned-icons" class="excluded-list owned-list unowned"></div>
                <div class="input-note">※汎用セットの親は所持ノーブルのみです。全ノーブルを持っている前提で比べたいときは「設定を開く」で「すべて所持」にしてください（高潔探索にも反映されます）。ノーブルの一覧はデータタブ「血統データ」のノーブル列で設定します</div>
            </div>

            <!-- 相方の条件 -->
            <div class="input-group">
                <label>相方の条件</label>
                <label class="rental-toggle" style="margin-top:4px;">
                    <input type="checkbox" id="gs-partner-noble" checked onchange="gsSetPartnerNoble(this.checked)">
                    <span>相方の祖父母のうち1体はノーブルにする<small>（オフならノーブル枠なし）</small></span>
                </label>
                <div class="input-note">※相方のノーブル枠は、オーラ・所持状況を問いません</div>
            </div>

            <div class="input-group">
                <label>汎用セットを置く側</label>
                <div id="gs-side-tabs" class="sub-tabs" style="margin-bottom:0;">
                    <div class="sub-tab active" data-side="either" onclick="gsSetSide('either')">子ごとに良いほう</div>
                    <div class="sub-tab" data-side="father" onclick="gsSetSide('father')">父親側</div>
                    <div class="sub-tab" data-side="mother" onclick="gsSetSide('mother')">母親側</div>
                </div>
            </div>

            <div class="input-group">
                <label>並べ替え</label>
                <select id="gs-sort" onchange="gsSetSort(this.value)"
                    style="width:100%; padding:10px; background:#333; color:white; border:1px solid #555;">
                    <option value="maxLoss">最大下がり幅が小さい順（苦手な子を作らない）</option>
                    <option value="avg">平均値が高い順</option>
                    <option value="min">最低値が高い順</option>
                    <option value="avgLoss">平均下がり幅が小さい順</option>
                </select>
            </div>

            <div id="gs-search-space" class="search-space-note"></div>
            <button id="gs-run-btn" class="action-btn" onclick="runGenericSearch()">汎用セット探索</button>
            <div id="gs-results"></div>
        </section>

'''

NAV_ITEM = '''        <a class="nav-item" onclick="switchTab('tab-generic', this)">
            <span class="nav-icon">🧩</span>
            <span>汎用セット</span>
        </a>
'''

MODAL = '''    <!-- 管理者版のみ: 汎用セットの子ごとの内訳 -->
    <div id="gs-detail-modal" class="modal">
        <div class="modal-content gs-detail-modal-content">
            <div id="gs-detail-body"></div>
            <button class="modal-close" onclick="gsCloseDetail()">閉じる</button>
        </div>
    </div>

'''


def replace_once(text, old, new):
    count = text.count(old)
    if count != 1:
        raise SystemExit(f'置き換え対象が {count} 件見つかりました (1件のはず): {old[:60]!r}')
    return text.replace(old, new)


def build():
    html = SRC.read_text(encoding='utf-8')

    # サイトのトップを基準に相対パスを解決し、検索エンジンには載せない
    html = replace_once(html, '<meta charset="UTF-8">',
                        '<meta charset="UTF-8">\n    <base href="../">\n'
                        '    <meta name="robots" content="noindex, nofollow">')
    html = replace_once(html, '<link rel="manifest" href="manifest.json">',
                        '<link rel="manifest" href="admin/manifest.json">')
    html = re.sub(r'<title>(.*?)</title>', r'<title>\1（管理者版）</title>', html, count=1)
    html = re.sub(r'<h1>(.*?)</h1>', r'<h1>\1<span class="admin-badge">管理者版</span></h1>', html, count=1)

    # 管理者版のCSS・JS
    style = re.search(r'<link rel="stylesheet" href="css/style\.css\?v=[^"]*">', html).group(0)
    html = replace_once(html, style,
                        style + f'\n    <link rel="stylesheet" href="admin/admin.css?v={ADMIN_VERSION}">')
    script = re.search(r'<script src="js/script\.js\?v=[^"]*"></script>', html).group(0)
    html = replace_once(html, script,
                        script + f'\n    <script src="admin/generic-set.js?v={ADMIN_VERSION}"></script>')

    # 汎用セット探索タブ (データタブの前)、画面下のタブ、設定モーダル
    html = replace_once(html, '        <!-- Feature 5: Data Management -->', SECTION + '        <!-- Feature 5: Data Management -->')
    data_nav = re.search(r'        <a class="nav-item" onclick="switchTab\(\'tab-data\', this\)">', html).group(0)
    html = replace_once(html, data_nav, NAV_ITEM + data_nav)
    html = replace_once(html, '    <!-- 育成モンスター(子) 選択モーダル -->', MODAL + '    <!-- 育成モンスター(子) 選択モーダル -->')

    header = ('<!-- このファイルは admin/build.py が index.html から生成しています。直接編集せず、'
              'build.py を編集して実行してください。 -->\n')
    # 注記は DOCTYPE の後に入れる (前に置くと互換モードになる)
    html = replace_once(html, '<!DOCTYPE html>\n', '<!DOCTYPE html>\n' + header)
    DST.write_text(html, encoding='utf-8')
    print(f'wrote {DST.relative_to(ROOT)}')


if __name__ == '__main__':
    build()
