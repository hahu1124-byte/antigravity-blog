/* 機種データベース - ロジック */
(() => {
    'use strict';

    const SUPABASE_URL = '__SUPABASE_URL__';
    const SUPABASE_KEY = '__SUPABASE_ANON_KEY__';
    // NEWバッジは導入日ではなく、DBに機種が登録された日時（created_at）から数える
    const NEW_DAYS = 7;
    const NOW_MS = Date.now();

    // 機種ページと同じ部品（確率・突入率の内訳、タイプの色、名前の分け方）。
    // 中身は scripts/build/machine-hit.mjs の CLIENT_HELPERS で、ビルドのときに入る
    /* __MACHINE_HIT_HELPERS__ */

    // カードに敷く絵。[機種名の正規表現, 絵の名前]（ビルドのときに assets/machine-art/index.json から入る）
    const ART_SERIES = []; /* __ART_SERIES__ */
    const ART_RULES = ART_SERIES.map(([pattern, art]) => [new RegExp(pattern), art]);
    const ART_BASE = '/blog/images/machine-art/';

    function isNewMachine(createdAt) {
        if (!createdAt) return false;
        return (NOW_MS - new Date(createdAt).getTime()) < NEW_DAYS * 86400000;
    }

    // 検索用の正規化: 全角/半角の揺れを NFKC でそろえ、ひらがなをカタカナに変換して大文字小文字も無視する
    function normalizeSearch(s) {
        return String(s || '')
            .normalize('NFKC')
            .replace(/[ぁ-ゖ]/g, ch => String.fromCharCode(ch.charCodeAt(0) + 0x60))
            .toLowerCase();
    }

    let allMachines = [];
    let filteredMachines = [];
    let currentPage = 1;
    let perPage = 20;
    let sortKey = 'release';
    let sortDir = 'desc';

    // 見た目（card: バナー型のカード / table: 列を選べる表）。選んだ方を覚えておく
    const VIEW_STORAGE_KEY = 'machinedb_view';
    let view = 'card';
    try {
        if (localStorage.getItem(VIEW_STORAGE_KEY) === 'table') view = 'table';
    } catch { /* localStorage 不可 */ }

    // お気に入り管理
    let favoriteNames = new Set();

    // お気に入りに入っている名前（改名前の名前で入っていればその旧名）。無ければ null
    // お気に入りは親フレームの localStorage に機種名で残るので、改名後も旧名で引けるようにする
    function favoriteKey(machine) {
        if (!machine) return null;
        if (favoriteNames.has(machine.name)) return machine.name;
        return (machine.formerNames || []).find(n => favoriteNames.has(n)) || null;
    }

    function isFavorite(machine) {
        return favoriteKey(machine) !== null;
    }

    function toggleFavorite(machine) {
        parent.postMessage({
            type: 'favorite-toggle',
            machine: {
                // 旧名で登録済みなら旧名で送る（親フレームは名前の一致で外すため）
                name: favoriteKey(machine) || machine.name,
                type: machine.type,
                prob: machine.prob,
                baseProbability: machine.baseProbability,
                borderEquiv: machine.borderEquiv,
                rb: machine.rb,
                avgChain: machine.avgChain,
                avgAcquired: machine.avgAcquired,
                entryRate: machine.entryUnderReview ? 0 : machine.entryRate,
                realContRate: machine.realContRate,
                rushRate: machine.rushRate,
                yutimeTrigger: machine.yutimeTrigger,
                yutimeSpins: machine.yutimeSpins,
                releaseDate: machine.releaseDate,
            }
        }, '*');
    }

    // 親フレームからのお気に入り一覧を受信
    window.addEventListener('message', (e) => {
        if (e.data?.type === 'favorite-list') {
            favoriteNames = new Set(e.data.names || []);
            updateFavoriteStars();
        }
        if (e.data?.type === 'favorite-updated') {
            favoriteNames = new Set(e.data.names || []);
            updateFavoriteStars();
        }
        if (e.data?.type === 'favorite-limit') {
            alert(e.data.message || 'お気に入りの上限に達しました');
        }
    });

    function updateFavoriteStars() {
        document.querySelectorAll('.fav-btn').forEach(btn => {
            const name = btn.dataset.name;
            const active = isFavorite(allMachines.find(m => m.name === name));
            btn.textContent = active ? '★' : '☆';
            btn.classList.toggle('fav-active', active);
        });
    }

    // 列定義（デフォルト順序）
    const COLUMN_DEFS = {
        type: { label: 'タイプ', sortKey: 'type' },
        baseProb: { label: '大当り確率', sortKey: 'baseProb' },
        prob: { label: 'トータル確率', sortKey: 'prob' },
        border: { label: 'ボーダー(等価)', sortKey: 'border' },
        rb: { label: '想定1R出玉', sortKey: 'rb' },
        chain: { label: '平均連荘', sortKey: 'chain' },
        avg: { label: '平均獲得', sortKey: 'avg' },
        entry: { label: '突入率', sortKey: 'entry' },
        cont: { label: '継続率(継続)', sortKey: 'cont' },
        yutime: { label: '遊タイム', sortKey: 'yutime' },
        release: { label: '導入日', sortKey: 'release' },
    };

    // デフォルト列順序
    const defaultColumnOrder = ['type', 'baseProb', 'prob', 'border', 'rb', 'chain', 'avg', 'entry', 'cont', 'yutime', 'release'];

    // 列表示のデフォルト設定
    const defaultColumnVisibility = {
        type: true, baseProb: true, prob: true, border: true,
        rb: false, chain: false, avg: false, entry: true, cont: true,
        yutime: false, release: true,
    };

    // localStorage から列設定を読み込み
    const STORAGE_KEY = 'machinedb_col_visibility';
    const ORDER_STORAGE_KEY = 'machinedb_col_order';
    let columnVisibility = { ...defaultColumnVisibility };
    let columnOrder = [...defaultColumnOrder];
    try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved) {
            const parsed = JSON.parse(saved);
            columnVisibility = { ...defaultColumnVisibility, ...parsed };
        }
        const savedOrder = localStorage.getItem(ORDER_STORAGE_KEY);
        if (savedOrder) {
            const parsedOrder = JSON.parse(savedOrder);
            // 新しい列が追加された場合に対応
            const known = new Set(parsedOrder);
            columnOrder = [...parsedOrder];
            for (const col of defaultColumnOrder) {
                if (!known.has(col)) columnOrder.push(col);
            }
        }
    } catch { /* localStorage 不可 */ }

    const $ = id => document.getElementById(id);
    const searchInput = $('search-input');
    const typeFilter = $('type-filter');
    const yutimeFilter = $('yutime-filter');
    const yearFilter = $('year-filter');
    const makerFilter = $('maker-filter');
    const tbody = $('machine-tbody');
    const machineCount = $('machine-count');
    const filteredInfo = $('filtered-info');
    const lastUpdated = $('last-updated');
    const noResults = $('no-results');
    const loading = $('loading');
    const prevBtn = $('prev-btn');
    const nextBtn = $('next-btn');
    const pageSelect = $('page-select');
    const perPageSelect = $('per-page');
    const activeFilters = $('active-filters');
    const modal = $('detail-modal');
    const modalBody = $('modal-body');
    const modalClose = $('modal-close');
    const colToggleBtn = $('col-toggle-btn');
    const colSettings = $('col-settings');
    const colSettingsList = $('col-settings-list');
    const headerRow = $('header-row');
    const cardList = $('card-list');
    const tableContainer = $('table-container');
    const typeChips = $('type-chips');
    const filterToggle = $('filter-toggle');
    const filterPanel = $('filter-panel');
    const filterCount = $('filter-count');
    const sortSelect = $('sort-select');
    const viewCardBtn = $('view-card');
    const viewTableBtn = $('view-table');

    // 年代は、今年の 2 年前以降を基本にする（2026 年なら 2024 年以降。年が変われば自動で 1 年ずつ進む）
    const THIS_YEAR = new Date().getFullYear();
    const DEFAULT_YEAR = String(THIS_YEAR - 2);
    yearFilter.innerHTML = [0, 1, 2, 3, 5]
        .map(ago => `<option value="${THIS_YEAR - ago}">${THIS_YEAR - ago}年以降</option>`)
        .join('') + '<option value="all">すべて</option>';
    yearFilter.value = DEFAULT_YEAR;

    // 全機種の数。古い機種の控えを読み終わる前でも「全○件中」を正しく出すために、控えに書いてある数を使う
    let totalMachines = 0;
    // 古い機種の控えまで読み終わったか。それまでは「条件に合う機種がありません」と出さない
    let isAllRead = false;
    const keyOf = m => m.sourceUrl || m.name;

    // 読み込み。DB から全機種を取ると 1 秒以上待つので、ビルドで作った控えで先に描き、
    // DB には控えより新しい分だけを裏で聞く。控えが読めないときだけ、DB から全部取る。
    // 控えは 2 つ: 最初に出る年代の分（list-recent.json）で描いてから、それより前の分（list-older.json）を足す
    async function loadData() {
        const recent = await readList('list-recent.json');
        if (recent) {
            allMachines = recent.machines;
            totalMachines = recent.total;
            showLoaded(recent.updatedAt);
            const older = await readList('list-older.json');
            isAllRead = true;
            if (older) addOlder(older.machines, recent.since);
            updateNoResults();
            // 2 つの控えの作られた時がずれていたら、早い方に合わせる。古い分が読めなければ DB から全部取って補う
            refreshFromDb(older && [recent.updatedAt, older.updatedAt].sort()[0]);
            return;
        }
        try {
            const rows = await fetchRows('');
            allMachines = rows.map(toMachine);
            isAllRead = true;
            showLoaded(latestUpdate(rows));
        } catch (e) {
            loadFailed = true;
            cardList.innerHTML = '';
            loading.classList.remove('hidden');
            loading.textContent = `❌ データ読込エラー: ${e.message}`;
        }
    }

    /** ビルドで作った控えを読む（scripts/build/machine-list.mjs）。読めなければ null */
    async function readList(file) {
        try {
            const res = await fetch(file);
            if (!res.ok) return null;
            const { updatedAt, since, total, sourceBase, cols, rows } = await res.json();
            const machines = rows.map(values => {
                const row = Object.fromEntries(cols.map((col, i) => [col, values[i]]));
                if (typeof row.source_url === 'number') row.source_url = `${sourceBase}${row.source_url}/`;
                return toMachine(row);
            });
            return machines.length > 0 ? { updatedAt, since, total, machines } : null;
        } catch {
            return null;
        }
    }

    /** 最初の控えに無かった、古い機種を足す */
    function addOlder(machines, since) {
        const known = new Set(allMachines.map(keyOf));
        allMachines = allMachines.concat(machines.filter(m => !known.has(keyOf(m))));
        // いまの年代の条件では出ない機種しか増えていなければ、カードは描き直さない
        if (yearFilter.value !== 'all' && `${yearFilter.value}-01-01` >= since) {
            buildMakerOptions();
            updateStats();
            return;
        }
        redrawKeepingPage();
    }

    /** 見ているページ・条件はそのままにして描き直す */
    function redrawKeepingPage(updatedAt) {
        const page = currentPage;
        showLoaded(updatedAt);
        const last = Math.max(1, Math.ceil(filteredMachines.length / perPage));
        if (page > 1) { currentPage = Math.min(page, last); renderTable(); }
    }

    /** 控えを作ったあとに変わった機種を DB に聞き、あれば差し替える。失敗しても控えのまま使える */
    async function refreshFromDb(since) {
        try {
            const rows = await fetchRows(since ? `&updated_at=gt.${encodeURIComponent(since)}` : '');
            if (rows.length === 0) return;
            const indexes = new Map(allMachines.map((m, i) => [keyOf(m), i]));
            for (const row of rows) {
                const next = toMachine(row);
                const index = indexes.get(keyOf(next));
                if (index === undefined) allMachines.push(next);
                else allMachines[index] = { ...next, slug: allMachines[index].slug };
            }
            redrawKeepingPage(latestUpdate(rows));
        } catch { /* 控えのまま */ }
    }

    function latestUpdate(rows) {
        return rows.reduce((max, r) => (r.updated_at && (!max || r.updated_at > max) ? r.updated_at : max), null);
    }

    function showLoaded(updatedAt) {
        if (updatedAt) {
            const d = new Date(updatedAt);
            lastUpdated.textContent = `更新: ${d.toLocaleDateString('ja-JP')} ${d.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}`;
        }
        buildMakerOptions();
        applyFilters();
    }

    /** DB から機種を取る（条件は PostgREST の書き方。1 回 1000 件までなので続きも取る） */
    async function fetchRows(condition) {
        const PAGE = 1000;
        // formerNames: 改名前の名前（extra_data.formerNames）。お気に入りを旧名でも引くために読む
        // name_kana: 機種名の読み（カタカナ・空白なし）。漢字の機種名をひらがなで引くために読む
        const SELECT = 'name,type,prob,base_probability,border_equiv,rb,yutime_trigger,yutime_spins,avg_chain,avg_chain_calc,avg_acquired,entry_rate,real_cont_rate,rush_rate,aliases,name_kana,release_date,maker,source_url,updated_at,created_at,formerNames:extra_data->formerNames,hitStatus:hit_spec->>status,hitTotal:hit_spec->total,hitZugara:hit_spec->zugara,hitCharge:hit_spec->charge,hitPublished:hit_spec->>published,hitRush:hit_spec->rush,hitJitan:hit_spec->jitan,hitEntryBasis:hit_spec->>entryBasis,hitSuddenRush:hit_spec->suddenRush,hitRushText:hit_spec->rushText,hitSpecials:hit_spec->specials';
        const HEADERS = { 'apikey': SUPABASE_KEY, 'Authorization': `Bearer ${SUPABASE_KEY}` };
        const allRows = [];
        for (let offset = 0; ; offset += PAGE) {
            const url = `${SUPABASE_URL}/rest/v1/machines?select=${SELECT}${condition}&order=id&limit=${PAGE}&offset=${offset}`;
            const res = await fetch(url, { headers: HEADERS, cache: 'no-store' });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const rows = await res.json();
            if (!rows || rows.length === 0) break;
            allRows.push(...rows);
            if (rows.length < PAGE) break;
        }
        return allRows;
    }

    /** DB の 1 行（控えも同じ列の名前）を、一覧で使う形にする */
    function toMachine(row) {
        const hitSpec = toHitSpec(row);
        return {
            name: row.name,
            // 機種ページの住所。まだページの無い新しい機種には無い
            slug: row.slug || '',
            type: row.type || '',
            hitSpec,
            prob: Number(row.prob) || 0,
            // 機種ページの見出しと同じ値。内訳の無い機種は、元の値を第 2 位まで計算し直す
            baseProbability: probabilityOf(hitSpec)?.value || refineDenom(Number(row.base_probability) || 0),
            borderEquiv: Number(row.border_equiv) || 0,
            rb: Number(row.rb) || 0,
            yutimeTrigger: row.yutime_trigger || 0,
            yutimeSpins: row.yutime_spins || 0,
            // 機種ページと同じく、突入率から計算した値を先に使う。突入率を確かめている途中の機種は出さない
            avgChain: row.hitStatus === 'review' ? 0 : Number(row.avg_chain_calc) || Number(row.avg_chain) || 0,
            avgAcquired: Number(row.avg_acquired) || 0,
            entryRate: entryRate(hitSpec) ?? (Number(row.entry_rate) || 0),
            // 突入率の内訳を確かめている途中の機種（hit_spec.status が review）は「確認中」と出す
            entryUnderReview: row.hitStatus === 'review',
            // 突入率で表せない機種（CZ 経由など）の短い文
            rushText: row.hitStatus === 'review' ? '' : row.hitRushText?.value || '',
            specials: Array.isArray(row.hitSpecials) ? row.hitSpecials : [],
            realContRate: Number(row.real_cont_rate) || 0,
            rushRate: Number(row.rush_rate) || 0,
            aliases: Array.isArray(row.aliases) ? row.aliases : [],
            formerNames: Array.isArray(row.formerNames) ? row.formerNames : [],
            releaseDate: row.release_date || null,
            maker: row.maker || '',
            sourceUrl: row.source_url || '',
            createdAt: row.created_at || null,
            nameKana: row.name_kana || '',
        };
    }

    // 検索に使う文字（機種名・別名・読みを正規化して 1 本につなぐ）。重いので、最初に検索したときに 1 回だけ作る
    function searchKeyOf(m) {
        m.kanaKey ??= normalizeSearch(m.nameKana);
        m.searchKey ??= [m.name, ...m.aliases].map(normalizeSearch).concat(m.kanaKey).join('\n');
        return m.searchKey;
    }

    // DB の hit_spec のうち、一覧で使う分だけを機種ページと同じ形に戻す
    function toHitSpec(row) {
        return {
            status: row.hitStatus,
            total: Number(row.hitTotal) || 0,
            zugara: Number(row.hitZugara) || 0,
            charge: Number(row.hitCharge) || 0,
            published: row.hitPublished,
            rush: row.hitRush,
            jitan: row.hitJitan,
            entryBasis: row.hitEntryBasis,
            suddenRush: Number(row.hitSuddenRush) || 0,
        };
    }

    function buildMakerOptions() {
        const makers = new Map();
        for (const m of allMachines) {
            if (m.maker) makers.set(m.maker, (makers.get(m.maker) || 0) + 1);
        }
        const sorted = [...makers.entries()].sort((a, b) => b[1] - a[1]);
        const selected = makerFilter.value; // 裏の更新で作り直しても、選んでいたメーカーを残す
        makerFilter.innerHTML = '<option value="all">すべて</option>';
        for (const [name, count] of sorted) {
            const opt = document.createElement('option');
            opt.value = name;
            opt.textContent = `${name} (${count})`;
            makerFilter.appendChild(opt);
        }
        if (makers.has(selected)) makerFilter.value = selected;
    }

    function applyFilters() {
        const search = normalizeSearch(searchInput.value.trim());
        // 読み（name_kana）は空白を除いて持っているので、空白入りの入力（「いっき とうせん」）は空白を除いた形でも読みと比べる
        const searchNoSpace = search.replace(/\s+/g, '');
        const type = typeFilter.value;
        const yutime = yutimeFilter.value;
        filteredMachines = allMachines.filter(m => {
            if (search && !searchKeyOf(m).includes(search) && !(searchNoSpace && m.kanaKey.includes(searchNoSpace))) return false;
            if (type !== 'all') {
                if (type === 'その他') {
                    if (['ハイミドル', 'ミドル', 'ライトミドル', 'ライト(甘デジ)'].includes(m.type)) return false;
                } else if (m.type !== type) return false;
            }
            if (yutime === 'yes' && (!m.yutimeTrigger || m.yutimeTrigger <= 0)) return false;
            if (yutime === 'no' && (m.yutimeTrigger > 0)) return false;
            const year = yearFilter.value;
            if (year !== 'all' && m.releaseDate && m.releaseDate < year + '-01-01') return false;
            const maker = makerFilter.value;
            if (maker !== 'all' && m.maker !== maker) return false;
            return true;
        });
        applySorting();
        currentPage = 1;
        renderTable();
        updateStats();
        updateActiveFilterTags();
    }

    // 値が無いと 0 になる並び替えの項目。値の無い機種は、昇順でも降順でも最後に回す
    const SORT_VALUES = {
        baseProb: m => m.baseProbability,
        border: m => m.borderEquiv,
        rb: m => m.rb,
        chain: m => m.avgChain,
        avg: m => m.avgAcquired,
        entry: m => entrySortValue(m),
        cont: m => m.realContRate,
        release: m => (m.releaseDate ? 1 : 0),
    };

    function applySorting() {
        const valueOf = SORT_VALUES[sortKey];
        filteredMachines.sort((a, b) => {
            if (valueOf) {
                const gap = Number(valueOf(b) > 0) - Number(valueOf(a) > 0);
                if (gap !== 0) return gap;
            }
            let cmp = 0;
            switch (sortKey) {
                case 'fav': {
                    const aFav = isFavorite(a) ? 1 : 0;
                    const bFav = isFavorite(b) ? 1 : 0;
                    cmp = bFav - aFav;
                    break;
                }
                case 'name': cmp = a.name.localeCompare(b.name, 'ja'); break;
                case 'type': cmp = getTypeOrder(a.type) - getTypeOrder(b.type); break;
                case 'baseProb': cmp = (a.baseProbability || 9999) - (b.baseProbability || 9999); break;
                case 'prob': cmp = a.prob - b.prob; break;
                case 'border': cmp = a.borderEquiv - b.borderEquiv; break;
                case 'rb': cmp = a.rb - b.rb; break;
                case 'chain': cmp = (a.avgChain || 0) - (b.avgChain || 0); break;
                case 'avg': cmp = (a.avgAcquired || 0) - (b.avgAcquired || 0); break;
                case 'entry': cmp = entrySortValue(a) - entrySortValue(b); break;
                case 'cont': cmp = (a.realContRate || 0) - (b.realContRate || 0); break;
                case 'yutime': cmp = (a.yutimeTrigger || 0) - (b.yutimeTrigger || 0); break;
                case 'release': {
                    cmp = (a.releaseDate || '').localeCompare(b.releaseDate || '');
                    if (cmp === 0) cmp = a.name.localeCompare(b.name, 'ja');
                    break;
                }
            }
            return sortDir === 'asc' ? cmp : -cmp;
        });
    }

    // 「確認中」の機種は、間違った値で並べず、値の無い機種と同じ扱いにする
    function entrySortValue(m) {
        return m.entryUnderReview ? 0 : m.entryRate || 0;
    }

    function getTypeOrder(type) {
        const order = { 'ハイミドル': 0, 'ミドル': 1, 'ライトミドル': 2, 'ライト(甘デジ)': 3 };
        return order[type] ?? 4;
    }

    // 機種名カラム幅の永続化
    const NAME_COL_WIDTH_KEY = 'machineDB_nameColWidth';
    let nameColWidth = 0;
    try {
        nameColWidth = parseInt(localStorage.getItem(NAME_COL_WIDTH_KEY)) || 0;
    } catch { /* localStorage 不可（記憶を禁止した端末・アプリ内の表示）。ここで止まると一覧が出ない */ }

    function saveNameColWidth() {
        try {
            if (nameColWidth) localStorage.setItem(NAME_COL_WIDTH_KEY, nameColWidth);
            else localStorage.removeItem(NAME_COL_WIDTH_KEY);
        } catch { /* 無視 */ }
    }
    let isResizing = false; // リサイズ中フラグ（ソート発火防止用）

    function applyNameColWidth(w) {
        if (!w) return;
        document.querySelectorAll('thead th:nth-child(2), .machine-name').forEach(el => {
            el.style.width = w + 'px';
            el.style.minWidth = w + 'px';
            el.style.maxWidth = w + 'px';
        });
    }

    // ヘッダーを動的生成（列順序対応）
    function renderHeader() {
        const v = columnVisibility;
        const widthStyle = nameColWidth ? `style="width:${nameColWidth}px;min-width:${nameColWidth}px;max-width:${nameColWidth}px"` : '';
        let html = `<th class="fav-header sortable" data-sort="fav" title="お気に入りで並び替え">★ <span class="sort-icon">${sortKey === 'fav' ? (sortDir === 'asc' ? '▲' : '▼') : '⇅'}</span></th>`;
        html += `<th class="sortable" data-sort="name" ${widthStyle}>機種名 <span class="sort-icon">${sortKey === 'name' ? (sortDir === 'asc' ? '▲' : '▼') : '⇅'}</span><div class="resize-handle" id="name-resize-handle"></div></th>`;
        for (const col of columnOrder) {
            if (!v[col]) continue;
            const def = COLUMN_DEFS[col];
            if (!def) continue;
            const isActive = sortKey === def.sortKey;
            const icon = isActive ? (sortDir === 'asc' ? '▲' : '▼') : '⇅';
            html += `<th class="sortable col-${col}${isActive ? ' active-sort' : ''}" data-sort="${def.sortKey}">${def.label} <span class="sort-icon">${icon}</span></th>`;
        }
        headerRow.innerHTML = html;
        // ソートイベント再バインド
        headerRow.querySelectorAll('th.sortable').forEach(th => {
            th.addEventListener('click', () => {
                if (isResizing) return; // リサイズ操作直後はソートしない
                const key = th.dataset.sort;
                if (sortKey === key) sortDir = sortDir === 'asc' ? 'desc' : 'asc';
                else { sortKey = key; sortDir = 'asc'; }
                syncSortSelect();
                applySorting();
                renderHeader();
                renderTable();
            });
        });

        // リサイズハンドルのドラッグ処理
        const handle = $('name-resize-handle');
        if (handle) {
            handle.addEventListener('mousedown', (e) => {
                e.preventDefault();
                e.stopPropagation();
                const th = handle.closest('th');
                const startX = e.clientX;
                const startW = th.offsetWidth;
                handle.classList.add('active');
                isResizing = true;
                document.body.style.cursor = 'col-resize';
                document.body.style.userSelect = 'none';

                function onMove(ev) {
                    const diff = ev.clientX - startX;
                    const newW = Math.max(80, Math.min(500, startW + diff));
                    nameColWidth = newW;
                    applyNameColWidth(newW);
                }
                function onUp() {
                    document.removeEventListener('mousemove', onMove);
                    document.removeEventListener('mouseup', onUp);
                    handle.classList.remove('active');
                    document.body.style.cursor = '';
                    document.body.style.userSelect = '';
                    saveNameColWidth();
                    // clickイベントが発火するのを防ぐため遅延リセット
                    requestAnimationFrame(() => { isResizing = false; });
                }
                document.addEventListener('mousemove', onMove);
                document.addEventListener('mouseup', onUp);
            });

            // タッチデバイス対応
            handle.addEventListener('touchstart', (e) => {
                e.preventDefault();
                e.stopPropagation();
                const th = handle.closest('th');
                const startX = e.touches[0].clientX;
                const startW = th.offsetWidth;
                handle.classList.add('active');
                isResizing = true;

                function onTouchMove(ev) {
                    const diff = ev.touches[0].clientX - startX;
                    const newW = Math.max(80, Math.min(500, startW + diff));
                    nameColWidth = newW;
                    applyNameColWidth(newW);
                }
                function onTouchEnd() {
                    document.removeEventListener('touchmove', onTouchMove);
                    document.removeEventListener('touchend', onTouchEnd);
                    handle.classList.remove('active');
                    saveNameColWidth();
                    requestAnimationFrame(() => { isResizing = false; });
                }
                document.addEventListener('touchmove', onTouchMove, { passive: false });
                document.addEventListener('touchend', onTouchEnd);
            });
        }

        // 保存済み幅を適用
        if (nameColWidth) applyNameColWidth(nameColWidth);
    }

    // カード 1 枚（機種ページのバナーと同じ見た目を、文字と絵で組み立てる）
    function cardHtml(m, index) {
        const colors = TYPE_COLORS[m.type] ?? TYPE_COLORS['その他'];
        const { kind, title } = splitKind(m.name);
        const art = ART_RULES.find(([re]) => re.test(m.name))?.[1];
        const [year, month] = (m.releaseDate || '').split('-');
        const info = [m.maker, year && month ? `${year}年${Number(month)}月` : ''].filter(Boolean).join('　');
        const typeLabel = m.type === 'ライト(甘デジ)' ? '甘デジ' : m.type;
        const fav = isFavorite(m);
        const attrs = index === null ? '' : ` data-index="${index}" role="button" tabindex="0" aria-label="${esc(m.name)}の詳細を開く"`;
        return `<article class="mcard${art ? ' has-art' : ''}"${attrs} style="--bg1:${colors.bg1};--bg2:${colors.bg2};--ac:${colors.ac}">
            ${art ? `<img class="mcard-art" src="${ART_BASE}${art}.webp" alt="" loading="lazy" decoding="async">` : ''}
            <div class="mcard-top">
                ${kind ? `<span class="mcard-kind">${esc(kind)}</span>` : ''}
                ${typeLabel ? `<span class="mcard-type">${esc(typeLabel)}</span>` : ''}
                <span class="mcard-info">${esc(info)}</span>
                ${isNewMachine(m.createdAt) ? '<span class="new-badge">NEW</span>' : ''}
                <button type="button" class="fav-btn${fav ? ' fav-active' : ''}" data-name="${esc(m.name)}" title="お気に入り" aria-label="お気に入り">${fav ? '★' : '☆'}</button>
            </div>
            <h2 class="mcard-title${title.length > 24 ? ' is-long' : ''}">${esc(title)}</h2>
            <div class="mcard-stats">${probabilityBox(m)}${rushBox(m)}</div>
            <div class="mcard-chips">${cardChips(m)}</div>
        </article>`;
    }

    function statBox(label, value, rows, cls = '') {
        return `<div class="mcard-stat"><span class="mcard-label">${label}</span><b class="${cls}">${value}</b>${rows.map(([k, v]) => `<span class="mcard-row"><span>${k}</span><span>${v}</span></span>`).join('')}</div>`;
    }

    function probabilityBox(m) {
        const rows = probabilityOf(m.hitSpec)?.rows ?? [];
        return statBox('大当り確率', m.baseProbability > 0 ? denomText(m.baseProbability) : '—', rows.map(([k, v]) => [k, denomText(v)]));
    }

    function rushBox(m) {
        if (m.entryUnderReview) return statBox('RUSH突入率', '確認中', [], 'is-wait');
        if (m.rushText) return statBox('RUSHへの入り方', esc(m.rushText), [], 'is-text');
        const rate = entryRate(m.hitSpec);
        if (rate === null) return statBox('RUSH突入率', m.entryRate > 0 ? rateText(m.entryRate) : '—', []);
        return statBox('RUSH突入率', rateText(rate), rushRows(m.hitSpec).slice(0, 2).map(([k, v]) => [k, rateText(v)]));
    }

    // カードの下に並べる短い札（値のあるものだけ）
    function cardChips(m) {
        const chips = [];
        if (m.borderEquiv > 0) chips.push(`<span class="${getBorderClass(m.borderEquiv)}">ボーダー <b>${m.borderEquiv.toFixed(2)}</b></span>`);
        if (m.avgAcquired > 0) chips.push(`<span>平均 <b>${Math.round(m.avgAcquired).toLocaleString('ja-JP')}玉</b></span>`);
        if (m.yutimeTrigger > 0) chips.push(`<span>遊タイム <b>${m.yutimeTrigger}</b></span>`);
        const special = m.specials.find(s => s.spins > 0 && s.denom > 1);
        if (special) chips.push(`<span class="chip-special">⚡ ${esc(special.name)} <b>${special.spins}回転</b></span>`);
        return chips.join('');
    }

    // 読み込み中に出す、カードの形の下敷き
    let loadFailed = false;
    function showSkeleton() {
        if (loadFailed) return; // 失敗の知らせを消さない
        cardList.innerHTML = '<div class="mcard is-loading" aria-hidden="true"></div>'.repeat(6);
        loading.classList.toggle('hidden', view === 'card');
        loading.textContent = '⏳ 機種データを読み込み中...';
    }

    function updateNoResults() {
        noResults.classList.toggle('hidden', filteredMachines.length > 0 || !isAllRead);
    }

    function renderTable() {
        const start = (currentPage - 1) * perPage;
        const end = Math.min(start + perPage, filteredMachines.length);
        const pageData = filteredMachines.slice(start, end);
        if (allMachines.length === 0) { showSkeleton(); return; }
        loading.classList.add('hidden');
        updateNoResults();
        cardList.innerHTML = view === 'card' ? pageData.map((m, i) => cardHtml(m, start + i)).join('') : '';
        if (pageData.length === 0 || view === 'card') { tbody.innerHTML = ''; updatePaging(); return; }

        const v = columnVisibility;
        const html = pageData.map((m, i) => {
            const globalIdx = start + i;
            const favClass = isFavorite(m) ? 'fav-active' : '';
            const favStar = isFavorite(m) ? '★' : '☆';
            let cells = `<td class="fav-cell"><button class="fav-btn ${favClass}" data-name="${esc(m.name)}" title="お気に入り">${favStar}</button></td>`;
            const newBadge = isNewMachine(m.createdAt) ? '<span class="new-badge">NEW</span>' : '';
            cells += `<td class="machine-name" title="${esc(m.name)}">${newBadge}${esc(m.name)}</td>`;
            for (const col of columnOrder) {
                if (!v[col]) continue;
                cells += renderCell(col, m);
            }
            return `<tr data-index="${globalIdx}">${cells}</tr>`;
        }).join('');
        tbody.innerHTML = html;
        updatePaging();
    }

    function renderCell(col, m) {
        switch (col) {
            case 'type': return `<td><span class="type-badge ${getTypeClass(m.type)}">${esc(m.type || '—')}</span></td>`;
            case 'baseProb': return `<td class="prob-value">${m.baseProbability > 0 ? denomText(m.baseProbability) : '—'}</td>`;
            case 'prob': return `<td class="prob-value">1/${m.prob}</td>`;
            case 'border': return `<td class="border-value ${getBorderClass(m.borderEquiv)}">${m.borderEquiv > 0 ? m.borderEquiv.toFixed(2) : '—'}</td>`;
            case 'rb': return `<td class="rb-value">${m.rb > 0 ? m.rb.toFixed(0) + '玉' : '—'}</td>`;
            case 'chain': return `<td class="chain-value">${m.avgChain > 0 ? m.avgChain.toFixed(2) + '連' : '—'}</td>`;
            case 'avg': return `<td class="avg-value">${m.avgAcquired > 0 ? m.avgAcquired.toFixed(0) + '玉' : '—'}</td>`;
            case 'entry': return `<td class="entry-value">${formatEntryRate(m)}</td>`;
            case 'cont': return `<td class="cont-value">${formatContRate(m)}</td>`;
            case 'yutime': return `<td class="yutime-cell">${formatYutime(m)}</td>`;
            case 'release': return `<td class="release-value">${m.releaseDate || '—'}</td>`;
            default: return '';
        }
    }

    function formatYutime(m) {
        const trigger = m.yutimeTrigger || 0;
        const spins = m.yutimeSpins || 0;
        const desc = m.yutimeDesc || '';
        if (trigger > 0 && desc) return `<span class="yutime-badge yutime-yes">${trigger}/${desc}</span>`;
        if (trigger > 0 && spins > 0 && spins < 9999) return `<span class="yutime-badge yutime-yes">${trigger}/${spins}</span>`;
        if (trigger > 0 && spins >= 9999) return `<span class="yutime-badge yutime-yes">${trigger}/次回</span>`;
        if (trigger > 0) return `<span class="yutime-badge yutime-yes">${trigger}</span>`;
        return `<span class="yutime-badge yutime-no">—</span>`;
    }

    function formatEntryRate(m) {
        if (m.entryUnderReview) return '<span class="entry-badge">確認中</span>';
        if (m.rushText) return `<span class="entry-badge">${esc(m.rushText)}</span>`;
        const entry = m.entryRate || 0;
        const cont = m.realContRate || 0;
        if (entry <= 0 && cont <= 0) return '—';
        if (entry <= 0 || entry >= 100) {
            // 100%突入の場合は継続率も併記
            if (cont > 0) return `<span class="entry-badge entry-full">100% / ${cont}%</span>`;
            return `<span class="entry-badge entry-full">100%</span>`;
        }
        return `<span class="entry-badge">${rateText(entry)}</span>`;
    }

    function formatContRate(m) {
        const rate = m.realContRate || 0;
        if (rate <= 0) return '—';
        return `<span class="cont-badge">${rate}%</span>`;
    }

    function getTypeClass(type) {
        if (type === 'ハイミドル') return 'type-highmid';
        if (type === 'ミドル') return 'type-mid';
        if (type === 'ライトミドル') return 'type-lightmid';
        if (type?.includes('甘') || type?.includes('ライト(')) return 'type-ama';
        return 'type-other';
    }

    function getBorderClass(border) {
        if (border <= 0) return '';
        return border <= 17.5 ? 'border-easy' : border <= 20 ? 'border-normal' : 'border-hard';
    }

    function esc(str) { const d = document.createElement('div'); d.textContent = str || ''; return d.innerHTML.replace(/"/g, '&quot;'); }

    function updateStats() {
        const total = Math.max(totalMachines, allMachines.length);
        machineCount.textContent = `${filteredMachines.length} 機種`;
        filteredInfo.textContent = filteredMachines.length < total ? `(全${total}件中)` : '';
    }

    function updatePaging() {
        const totalPages = Math.max(1, Math.ceil(filteredMachines.length / perPage));
        const opts = [];
        for (let i = 1; i <= totalPages; i++) {
            opts.push(`<option value="${i}"${i === currentPage ? ' selected' : ''}>${i} / ${totalPages}</option>`);
        }
        pageSelect.innerHTML = opts.join('');
        prevBtn.disabled = currentPage <= 1;
        nextBtn.disabled = currentPage >= totalPages;
    }

    function updateActiveFilterTags() {
        // タイプの札と、検索ボタンに付ける条件の数も合わせる（年代は、基本のままなら数えない）
        typeChips.querySelectorAll('button').forEach(b => {
            b.classList.toggle('on', b.dataset.type === typeFilter.value);
            b.setAttribute('aria-pressed', String(b.dataset.type === typeFilter.value));
        });
        const used = [searchInput.value.trim() !== '', typeFilter.value !== 'all', yearFilter.value !== DEFAULT_YEAR, makerFilter.value !== 'all', yutimeFilter.value !== 'all'].filter(Boolean).length;
        filterCount.textContent = used || '';
        filterCount.classList.toggle('hidden', used === 0);

        const tags = [];
        const search = searchInput.value.trim();
        if (search) tags.push({ label: `検索: "${search}"`, action: () => { searchInput.value = ''; applyFilters(); } });
        if (typeFilter.value !== 'all') tags.push({ label: typeFilter.options[typeFilter.selectedIndex].text, action: () => { typeFilter.value = 'all'; applyFilters(); } });
        if (yutimeFilter.value !== 'all') tags.push({ label: yutimeFilter.value === 'yes' ? '遊タイム搭載' : '遊タイム非搭載', action: () => { yutimeFilter.value = 'all'; applyFilters(); } });
        if (yearFilter.value !== 'all') tags.push({ label: yearFilter.value + '年以降', action: () => { yearFilter.value = 'all'; applyFilters(); } });
        if (makerFilter.value !== 'all') tags.push({ label: 'メーカー: ' + makerFilter.value, action: () => { makerFilter.value = 'all'; applyFilters(); } });
        if (tags.length === 0) { activeFilters.classList.add('hidden'); return; }
        activeFilters.classList.remove('hidden');
        activeFilters.innerHTML = tags.map((t, i) => `<button type="button" class="filter-tag" data-idx="${i}">${esc(t.label)} <span class="tag-close">✕</span></button>`).join('');
        activeFilters.querySelectorAll('.filter-tag').forEach(el => el.addEventListener('click', () => tags[parseInt(el.dataset.idx)]?.action()));
    }

    function applyColumnVisibility() {
        colSettingsList.querySelectorAll('input[data-col]').forEach(cb => {
            cb.checked = columnVisibility[cb.dataset.col] ?? true;
        });
        renderHeader();
        renderTable();
    }

    // 列設定を localStorage に保存
    function saveColumnSettings() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(columnVisibility));
            localStorage.setItem(ORDER_STORAGE_KEY, JSON.stringify(columnOrder));
        } catch { /* 無視 */ }
    }

    // 列設定パネルの順序を反映
    function syncOrderFromPanel() {
        const labels = colSettingsList.querySelectorAll('label[data-col-order]');
        columnOrder = Array.from(labels).map(l => l.dataset.colOrder);
        saveColumnSettings();
        renderHeader();
        renderTable();
    }

    colToggleBtn.addEventListener('click', () => colSettings.classList.toggle('hidden'));
    colSettingsList.querySelectorAll('input[data-col]').forEach(cb => {
        cb.addEventListener('change', () => {
            columnVisibility[cb.dataset.col] = cb.checked;
            saveColumnSettings();
            applyColumnVisibility();
        });
    });

    // ドラッグ&ドロップで列順序変更
    let dragEl = null;
    colSettingsList.addEventListener('dragstart', (e) => {
        const label = e.target.closest('label[data-col-order]');
        if (!label) return;
        dragEl = label;
        label.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
    });
    colSettingsList.addEventListener('dragend', () => {
        if (dragEl) dragEl.classList.remove('dragging');
        dragEl = null;
        colSettingsList.querySelectorAll('label').forEach(l => l.classList.remove('drag-over'));
    });
    colSettingsList.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const target = e.target.closest('label[data-col-order]');
        if (!target || target === dragEl) return;
        colSettingsList.querySelectorAll('label').forEach(l => l.classList.remove('drag-over'));
        target.classList.add('drag-over');
    });
    colSettingsList.addEventListener('drop', (e) => {
        e.preventDefault();
        const target = e.target.closest('label[data-col-order]');
        if (!target || !dragEl || target === dragEl) return;
        // ドロップ位置に挿入
        const allLabels = Array.from(colSettingsList.querySelectorAll('label[data-col-order]'));
        const fromIdx = allLabels.indexOf(dragEl);
        const toIdx = allLabels.indexOf(target);
        if (fromIdx < toIdx) {
            target.after(dragEl);
        } else {
            target.before(dragEl);
        }
        colSettingsList.querySelectorAll('label').forEach(l => l.classList.remove('drag-over'));
        syncOrderFromPanel();
    });

    // モバイル: タッチドラッグで列順序変更
    let touchDragEl = null;
    colSettingsList.addEventListener('touchstart', (e) => {
        const handle = e.target.closest('.drag-handle');
        if (!handle) return;
        const label = handle.closest('label[data-col-order]');
        if (!label) return;
        e.preventDefault();
        touchDragEl = label;
        label.classList.add('touch-dragging');
    }, { passive: false });

    colSettingsList.addEventListener('touchmove', (e) => {
        if (!touchDragEl) return;
        e.preventDefault();
        const touch = e.touches[0];
        const target = document.elementFromPoint(touch.clientX, touch.clientY);
        if (!target) return;
        const overLabel = target.closest('label[data-col-order]');
        colSettingsList.querySelectorAll('label').forEach(l => l.classList.remove('touch-drag-over'));
        if (overLabel && overLabel !== touchDragEl) {
            overLabel.classList.add('touch-drag-over');
        }
    }, { passive: false });

    colSettingsList.addEventListener('touchend', (e) => {
        if (!touchDragEl) return;
        const touch = e.changedTouches[0];
        const target = document.elementFromPoint(touch.clientX, touch.clientY);
        const overLabel = target ? target.closest('label[data-col-order]') : null;
        if (overLabel && overLabel !== touchDragEl) {
            const allLabels = Array.from(colSettingsList.querySelectorAll('label[data-col-order]'));
            const fromIdx = allLabels.indexOf(touchDragEl);
            const toIdx = allLabels.indexOf(overLabel);
            if (fromIdx < toIdx) {
                overLabel.after(touchDragEl);
            } else {
                overLabel.before(touchDragEl);
            }
            syncOrderFromPanel();
        }
        touchDragEl.classList.remove('touch-dragging');
        colSettingsList.querySelectorAll('label').forEach(l => l.classList.remove('touch-drag-over'));
        touchDragEl = null;
    });

    // リセットボタン
    const colResetBtn = $('col-reset-btn');
    if (colResetBtn) {
        colResetBtn.addEventListener('click', () => {
            // 列設定リセット
            Object.assign(columnVisibility, defaultColumnVisibility);
            columnOrder = [...defaultColumnOrder];
            saveColumnSettings();
            // パネルの順序もリセット
            const container = colSettingsList;
            for (const col of defaultColumnOrder) {
                const label = container.querySelector(`label[data-col-order="${col}"]`);
                if (label) container.appendChild(label);
            }
            applyColumnVisibility();
            // フィルター・検索・ソート・ページもリセット
            searchInput.value = '';
            typeFilter.value = 'all';
            yutimeFilter.value = 'all';
            yearFilter.value = DEFAULT_YEAR;
            makerFilter.value = 'all';
            sortKey = 'release';
            sortDir = 'desc';
            syncSortSelect();
            currentPage = 1;
            // 機種名カラム幅もリセット
            nameColWidth = 0;
            saveNameColWidth();
            document.querySelectorAll('thead th:nth-child(2), .machine-name').forEach(el => {
                el.style.width = '';
                el.style.minWidth = '';
                el.style.maxWidth = '';
            });
            applyFilters();
        });
    }

    function showDetail(machine) {
        const m = machine;
        const seoLink = m.slug ? `<a href="https://antigravity-portal.com/machine-db/${encodeURIComponent(m.slug)}/" class="modal-link modal-link-seo" target="_blank" rel="noopener">機種ページを見る（内訳・特殊な状態・公式PV）→</a>` : '';
        modalBody.innerHTML = `
            ${cardHtml(m, null)}
            ${seoLink}
            <div class="modal-specs">
                <div class="spec-card"><div class="spec-label">トータル確率</div><div class="spec-value">1/${m.prob}</div></div>
                <div class="spec-card"><div class="spec-label">等価ボーダー（4円・250玉あたり）</div><div class="spec-value ${getBorderClass(m.borderEquiv)}">${m.borderEquiv > 0 ? m.borderEquiv.toFixed(2) + ' 回転' : '—'}</div></div>
                <div class="spec-card"><div class="spec-label">想定1R出玉</div><div class="spec-value">${m.rb > 0 ? m.rb.toFixed(0) + ' 玉' : '—'}</div></div>
                <div class="spec-card"><div class="spec-label">平均連荘（目安）</div><div class="spec-value">${m.avgChain > 0 ? m.avgChain.toFixed(2) + ' 連' : '—'}</div></div>
                <div class="spec-card"><div class="spec-label">平均獲得</div><div class="spec-value">${m.avgAcquired > 0 ? m.avgAcquired.toFixed(0) + ' 玉' : '—'}</div></div>
                <div class="spec-card"><div class="spec-label">実質継続率</div><div class="spec-value">${formatContRate(m) || '—'}</div></div>
                <div class="spec-card"><div class="spec-label">遊タイム</div><div class="spec-value">${m.yutimeTrigger > 0 ? m.yutimeTrigger + (m.yutimeSpins > 0 && m.yutimeSpins < 9999 ? ' / ' + m.yutimeSpins : m.yutimeSpins >= 9999 ? ' / 実質次回' : '') : '非搭載'}</div></div>
                <div class="spec-card"><div class="spec-label">導入日</div><div class="spec-value">${m.releaseDate || '未定'}</div></div>
                ${m.specials.map(s => `<div class="spec-card"><div class="spec-label">⚡ ${esc(s.name)}</div><div class="spec-value">${[s.denom > 1 ? '1/' + Number(s.denom).toFixed(2) : '', s.spins ? s.spins + '回転' : ''].filter(Boolean).join('・') || '詳細ページへ'}</div></div>`).join('\n                ')}
            </div>
            ${m.sourceUrl ? `<a href="${m.sourceUrl}" target="_blank" rel="noopener" class="modal-link">🔗 データ元を見る →</a>` : ''}
        `;
        modal.classList.remove('hidden');
    }

    function hideDetail() {
        modal.classList.add('hidden');
        modalBody.innerHTML = '';
    }

    searchInput.addEventListener('input', debounce(applyFilters, 200));
    typeFilter.addEventListener('change', applyFilters);
    yutimeFilter.addEventListener('change', applyFilters);
    yearFilter.addEventListener('change', applyFilters);
    makerFilter.addEventListener('change', applyFilters);

    // タイプの札
    typeChips.addEventListener('click', (e) => {
        const chip = e.target.closest('button[data-type]');
        if (!chip) return;
        typeFilter.value = chip.dataset.type;
        applyFilters();
    });

    // 検索と絞り込みの開け閉め。最初は閉じておく
    function setFilterOpen(isOpen) {
        filterPanel.classList.toggle('hidden', !isOpen);
        filterToggle.setAttribute('aria-expanded', String(isOpen));
        // マウスの端末ではすぐ打てるようにする（スマホは、開いただけでキーボードが出ると邪魔なのでしない）
        if (isOpen && window.matchMedia?.('(hover: hover)').matches) searchInput.focus();
    }
    filterToggle.addEventListener('click', () => setFilterOpen(filterPanel.classList.contains('hidden')));
    $('filter-done').addEventListener('click', () => { setFilterOpen(false); window.scrollTo({ top: 0 }); });
    searchInput.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.isComposing) return; // 変換の確定では閉じない
        applyFilters();
        searchInput.blur();
        setFilterOpen(false);
    });

    // 並び替え。表の見出しで選んだ並びが一覧に無いときは「表の見出しで並び替え中」にする
    function syncSortSelect() {
        const value = `${sortKey}:${sortDir}`;
        sortSelect.value = [...sortSelect.options].some(o => o.value === value) ? value : 'custom';
    }
    sortSelect.addEventListener('change', () => {
        if (sortSelect.value === 'custom') return;
        [sortKey, sortDir] = sortSelect.value.split(':');
        currentPage = 1;
        applySorting();
        renderHeader();
        renderTable();
    });

    // カードと表の切り替え
    function applyView() {
        const isCard = view === 'card';
        cardList.classList.toggle('hidden', !isCard);
        tableContainer.classList.toggle('hidden', isCard);
        colToggleBtn.classList.toggle('hidden', isCard);
        if (isCard) colSettings.classList.add('hidden');
        viewCardBtn.setAttribute('aria-pressed', String(isCard));
        viewTableBtn.setAttribute('aria-pressed', String(!isCard));
    }
    function setView(next) {
        view = next;
        try { localStorage.setItem(VIEW_STORAGE_KEY, next); } catch { /* 無視 */ }
        applyView();
        renderTable();
    }
    viewCardBtn.addEventListener('click', () => setView('card'));
    viewTableBtn.addEventListener('click', () => setView('table'));

    // ページを替えたら、一覧の先頭から見せる
    function goToPage(page) {
        currentPage = page;
        renderTable();
        window.scrollTo({ top: 0 });
    }
    prevBtn.addEventListener('click', () => { if (currentPage > 1) goToPage(currentPage - 1); });
    nextBtn.addEventListener('click', () => { if (currentPage < Math.ceil(filteredMachines.length / perPage)) goToPage(currentPage + 1); });
    pageSelect.addEventListener('change', () => goToPage(parseInt(pageSelect.value)));
    perPageSelect.addEventListener('change', () => { perPage = parseInt(perPageSelect.value); goToPage(1); });

    // 行・カードを押すと詳細を開く（★は別の動き）
    function openFrom(target) {
        if (target.closest('.fav-btn, .fav-cell')) return;
        const index = target.closest('[data-index]')?.dataset.index;
        if (index !== undefined) showDetail(filteredMachines[parseInt(index)]);
    }
    tbody.addEventListener('click', (e) => openFrom(e.target));
    cardList.addEventListener('click', (e) => openFrom(e.target));
    cardList.addEventListener('keydown', (e) => {
        if ((e.key !== 'Enter' && e.key !== ' ') || !e.target.matches('.mcard')) return;
        e.preventDefault();
        openFrom(e.target);
    });
    modalClose.addEventListener('click', hideDetail);
    modal.querySelector('.modal-backdrop').addEventListener('click', hideDetail);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideDetail(); });

    function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

    applyView();
    applyColumnVisibility();
    loadData();

    // ★ボタンクリックイベント（イベント委譲。表・カード・詳細のどれでも効く）
    document.addEventListener('click', (e) => {
        const btn = e.target.closest('.fav-btn');
        if (!btn) return;
        const machine = allMachines.find(m => m.name === btn.dataset.name);
        if (machine) toggleFavorite(machine);
    });

    // 親フレームにお気に入り一覧を要求
    parent.postMessage({ type: 'get-favorites' }, '*');

    // お気に入り一括削除ボタン
    const favClearBtn = $('fav-clear-btn');
    if (favClearBtn) {
        favClearBtn.addEventListener('click', () => {
            if (favoriteNames.size === 0) {
                alert('お気に入りが登録されていません');
                return;
            }
            if (confirm('お気に入りを全て削除しますか？')) {
                parent.postMessage({ type: 'clear-favorites' }, '*');
            }
        });
    }

    // スクロールインジケーター制御
    const tableScroll = $('table-scroll');
    const scrollIndicator = $('scroll-indicator');
    if (tableScroll && scrollIndicator) {
        function updateScrollIndicator() {
            const { scrollLeft, scrollWidth, clientWidth } = tableScroll;
            const atEnd = scrollLeft + clientWidth >= scrollWidth - 10;
            const canScroll = scrollWidth > clientWidth + 20;
            scrollIndicator.classList.toggle('hidden-fade', atEnd || !canScroll);
        }
        tableScroll.addEventListener('scroll', updateScrollIndicator);
        window.addEventListener('resize', updateScrollIndicator);
        // 初期表示・テーブル更新後にも呼ぶ
        const origRenderTable = renderTable;
        renderTable = function () { origRenderTable(); requestAnimationFrame(updateScrollIndicator); };
    }
})();
