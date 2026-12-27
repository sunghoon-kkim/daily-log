        // ===== 재고 관리 (약품·소모품·부품) =====
        // 현재 재고는 따로 저장하지 않고 품목마다 쌓인 입출고 기록(logs)을 날짜순으로 합산해서 계산함.
        // 그래야 기록을 지우거나 고쳐도 숫자가 어긋나지 않음. 실사(adjust)는 "그날 세어 본 실제 수량"이라
        // 그 시점의 재고를 그 값으로 맞추고, 이후 기록을 이어서 더하고 뺌
        // 소진 예측은 AI가 아니라 최근 사용 기록의 하루 평균으로 계산함(근거가 분명하고 지어낼 여지가 없음)
        // 분류는 사용자가 직접 만듦(inventoryCategories). 품목에 쓰였지만 목록에 없는 분류(예전 기본 분류 등)도 함께 보여줌
        const INVENTORY_UNCATEGORIZED = '__none__'; // "미분류" 상자를 뜻하는 값 (분류 이름과 겹치지 않게)
        const INVENTORY_NEW_CATEGORY = '__new__'; // 품목 창 분류 선택의 "직접 입력"
        const INVENTORY_CATEGORY_MAX_LENGTH = 20;
        const INVENTORY_LOG_LABELS = { in: '입고', use: '출고', adjust: '재고 조정' }; // 'use'는 저장 값이라 그대로 두고 화면에만 "출고"로 표시
        const INVENTORY_FORECAST_WINDOW_DAYS = 60; // 하루 평균 사용량을 계산할 최근 기간
        const INVENTORY_FORECAST_MIN_SPAN_DAYS = 7; // 사용 기록이 이 기간보다 짧으면 예측하지 않음(너무 들쭉날쭉)
        const INVENTORY_SOON_DAYS = 14; // 이 일수 안에 바닥날 것 같으면 "소진 임박"
        const INVENTORY_DETAIL_LOG_COUNT = 3; // 상세 창에 보여줄 최근 기록 수
        let inventoryAlertOnly = false; // '확인할 품목'만 보기
        let inventoryDetailItemId = null; // 상세 창에 띄운 품목
        const inventoryFoldState = {}; // 휴대폰에서 분류를 직접 접고 편 상태 { 분류: 펼침 여부 }
        let editingInventoryItemId = null;
        let inventoryLogTarget = null; // { itemId, type }
        let editingInventoryCategory = null; // 분류 창: null이면 새 분류 추가, 문자열이면 그 분류 이름 변경
        let inventoryHistoryItemId = null; // 입출고 기록 창에 띄운 품목
        let inventoryHistoryFilter = 'all'; // 'all' | 'in' | 'use' | 'adjust'

        function roundInventoryQty(n) {
            return Math.round(n * 100) / 100;
        }

        function formatInventoryQty(n) {
            return roundInventoryQty(n).toLocaleString('ko-KR');
        }

        function getSortedInventoryLogs(item) {
            const logs = Array.isArray(item.logs) ? item.logs.filter(l => l && typeof l === 'object') : [];
            return logs.slice().sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.loggedAt || '').localeCompare(b.loggedAt || ''));
        }

        function getInventoryCurrentQty(item) {
            let qty = 0;
            for (const log of getSortedInventoryLogs(item)) {
                const n = Number(log.qty) || 0;
                if (log.type === 'in') qty += n;
                else if (log.type === 'use') qty -= n;
                else if (log.type === 'adjust') qty = n;
            }
            return roundInventoryQty(qty);
        }

        // 날짜순으로 이어 계산했을 때 재고가 처음으로 0 아래로 내려가는 기록을 찾음(없으면 null).
        // 과거 날짜로 사용을 넣거나 입고 기록을 지우면 지금 재고는 괜찮아도 중간에 마이너스가 될 수 있어서 전체를 확인함
        function findInventoryNegativePoint(logs) {
            let qty = 0;
            for (const log of getSortedInventoryLogs({ logs })) {
                const n = Number(log.qty) || 0;
                if (log.type === 'in') qty += n;
                else if (log.type === 'use') qty -= n;
                else if (log.type === 'adjust') qty = n;
                qty = roundInventoryQty(qty);
                if (qty < 0) return { date: log.date, qty };
            }
            return null;
        }

        // ----- 분류 -----
        // 사용자가 만든 분류 + 품목에 쓰였지만 목록에 없는 분류(만든 순서 뒤에 이름순)
        function getInventoryCategoryList() {
            const list = inventoryCategories.filter(c => typeof c === 'string' && c);
            const extra = new Set();
            inventoryItems.forEach(item => {
                if (item.category && !list.includes(item.category)) extra.add(item.category);
            });
            return list.concat(Array.from(extra).sort((a, b) => a.localeCompare(b, 'ko')));
        }

        function validateInventoryCategoryName(name, exceptName) {
            if (!name) return '분류 이름을 입력해주세요';
            if (name.length > INVENTORY_CATEGORY_MAX_LENGTH) return `분류 이름은 ${INVENTORY_CATEGORY_MAX_LENGTH}자 이내로 입력해주세요`;
            if (name === '전체' || name === '미분류' || name.startsWith('__')) return `'${name}'은(는) 분류 이름으로 쓸 수 없어요`;
            if (name !== exceptName && getInventoryCategoryList().includes(name)) return '이미 있는 분류입니다';
            return '';
        }

        function addInventoryCategory(name) {
            if (!inventoryCategories.includes(name)) inventoryCategories.push(name);
            safeSetItem('inventoryCategories', JSON.stringify(inventoryCategories));
        }

        function openInventoryCategoryModal(name) {
            if (!checkEditPermission()) return;
            editingInventoryCategory = name;
            document.getElementById('inventoryCategoryModalTitle').textContent = name ? '분류 수정' : '분류 추가';
            document.getElementById('inventoryCategoryNameInput').value = name || '';
            document.getElementById('deleteInventoryCategoryBtn').style.display = name ? 'inline-block' : 'none';
            const count = name ? inventoryItems.filter(i => i.category === name).length : 0;
            document.getElementById('inventoryCategoryHint').textContent = name
                ? (count ? `이 분류의 품목 ${count}개도 새 이름으로 바뀌어요. 삭제하면 품목은 미분류로 옮겨져요.` : '이 분류에 들어 있는 품목이 없어요.')
                : '';
            document.getElementById('inventoryCategoryModal').classList.add('active');
            setTimeout(() => document.getElementById('inventoryCategoryNameInput').focus(), 50);
        }

        function closeInventoryCategoryModal() {
            document.getElementById('inventoryCategoryModal').classList.remove('active');
            editingInventoryCategory = null;
        }

        function saveInventoryCategory() {
            if (!checkEditPermission()) return;
            const name = document.getElementById('inventoryCategoryNameInput').value.trim();
            const oldName = editingInventoryCategory;
            if (oldName && name === oldName) { closeInventoryCategoryModal(); return; }
            const error = validateInventoryCategoryName(name, oldName);
            if (error) { showAppToast(error); return; }
            if (oldName) {
                const idx = inventoryCategories.indexOf(oldName);
                if (idx !== -1) inventoryCategories[idx] = name;
                else inventoryCategories.push(name); // 품목에만 쓰이던 분류(목록에 없던 것)를 이름 바꾸면 목록에 올림
                inventoryItems.forEach(item => { if (item.category === oldName) item.category = name; });
            } else {
                inventoryCategories.push(name);
            }
            safeSetItem('inventoryCategories', JSON.stringify(inventoryCategories));
            closeInventoryCategoryModal();
            saveInventory();
        }

        function deleteInventoryCategory() {
            if (!checkEditPermission()) return;
            const name = editingInventoryCategory;
            if (!name) return;
            const count = inventoryItems.filter(i => i.category === name).length;
            const message = count
                ? `'${name}' 분류를 삭제할까요? 품목 ${count}개와 입출고 기록은 그대로 두고 미분류로 옮겨요.`
                : `'${name}' 분류를 삭제할까요?`;
            confirmModal(message, () => {
                inventoryCategories = inventoryCategories.filter(c => c !== name);
                inventoryItems.forEach(item => { if (item.category === name) item.category = ''; });
                safeSetItem('inventoryCategories', JSON.stringify(inventoryCategories));
                closeInventoryCategoryModal();
                saveInventory();
            });
        }

        // 품목 창의 분류 선택: 미분류 + 분류 목록 + 직접 입력
        function renderInventoryCategorySelect(selected) {
            const select = document.getElementById('inventoryCategoryInput');
            const list = getInventoryCategoryList();
            select.innerHTML = `<option value="">미분류</option>`
                + list.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('')
                + `<option value="${INVENTORY_NEW_CATEGORY}">직접 입력</option>`;
            select.value = list.includes(selected) ? selected : '';
            onInventoryCategorySelectChange();
        }

        function onInventoryCategorySelectChange() {
            const isNew = document.getElementById('inventoryCategoryInput').value === INVENTORY_NEW_CATEGORY;
            const input = document.getElementById('inventoryNewCategoryInput');
            input.style.display = isNew ? '' : 'none';
            if (isNew) { input.value = ''; input.focus(); }
        }

        // 최근 사용 기록으로 하루 평균 사용량을 구함. 기록 기간이 짧으면 null(예측 안 함)
        function getInventoryDailyUse(item, todayStr) {
            const today = parseLocalDate(todayStr);
            const windowStart = new Date(today);
            windowStart.setDate(windowStart.getDate() - INVENTORY_FORECAST_WINDOW_DAYS);
            const windowStartStr = formatDate(windowStart);
            const logs = getSortedInventoryLogs(item);
            if (logs.length === 0) return null;
            // 첫 기록이 최근이면 그날부터만 나눔(쓴 지 10일 된 품목을 60일로 나누면 사용량이 낮게 잡힘)
            const firstStr = logs[0].date > windowStartStr ? logs[0].date : windowStartStr;
            const spanDays = Math.round((today - parseLocalDate(firstStr)) / 86400000);
            if (spanDays < INVENTORY_FORECAST_MIN_SPAN_DAYS) return null;
            const used = logs
                .filter(log => log.type === 'use' && log.date >= windowStartStr && log.date <= todayStr)
                .reduce((sum, log) => sum + (Number(log.qty) || 0), 0);
            if (used <= 0) return null;
            return used / spanDays;
        }

        // 카드·오늘 요약에 쓰는 상태: out(바닥) > low(최소 재고 이하) > need(예정된 정비에 쓸 재고 모자람)
        // > soon(2주 안 소진 예상) > ok
        function getInventoryStatus(item, todayStr) {
            const current = getInventoryCurrentQty(item);
            const minQty = Number(item.minQty) || 0;
            const dailyUse = getInventoryDailyUse(item, todayStr);
            const daysLeft = dailyUse ? Math.floor(Math.max(current, 0) / dailyUse) : null;
            const plan = getInventoryMaintPlan(item, current);
            let level = 'ok';
            if (current <= 0 && (item.logs || []).length > 0) level = 'out';
            else if (minQty > 0 && current <= minQty) level = 'low';
            else if (plan.some(p => p.short)) level = 'need';
            else if (daysLeft !== null && daysLeft <= INVENTORY_SOON_DAYS) level = 'soon';
            return { current, minQty, dailyUse, daysLeft, plan, level };
        }

        const INVENTORY_LEVEL_BADGES = { out: '재고 없음', low: '부족', need: '확보 필요', soon: '소진 임박', ok: '' };

        // 배열 자체가 표시 순서이므로 기존 로컬 저장·동기화·백업에서도 순서가 유지됨.
        function reorderInventoryItems(fromId, toId) {
            if (!checkEditPermission()) return;
            if (!isSameInventoryCategory(fromId, toId)) return;
            const moving = inventoryItems.find(item => item.id === fromId);
            const visible = inventoryItems.filter(item => (item.category || '') === (moving.category || ''));
            const fromIndex = visible.findIndex(item => item.id === fromId);
            const toIndex = visible.findIndex(item => item.id === toId);
            if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;
            const visibleIds = new Set(visible.map(item => item.id));
            const [moved] = visible.splice(fromIndex, 1);
            visible.splice(toIndex, 0, moved);
            // 다른 분류의 품목은 원래 위치에 두고 같은 분류끼리만 자리를 바꿈
            let index = 0;
            inventoryItems = inventoryItems.map(item => visibleIds.has(item.id) ? visible[index++] : item);
            saveInventory();
        }

        function isSameInventoryCategory(idA, idB) {
            const a = inventoryItems.find(item => item.id === idA);
            const b = inventoryItems.find(item => item.id === idB);
            return !!a && !!b && (a.category || '') === (b.category || '');
        }

        const inventoryDragReorder = createDragReorder({
            itemClass: 'inv-row',
            ghostClass: 'inv-row-ghost',
            canDrop: isSameInventoryCategory,
            checkPermission: checkEditPermission,
            getId: el => el.dataset.inventoryId,
            handleSelector: '.inv-drag-handle',
            onReorder: reorderInventoryItems
        });

        function inventoryPointerDown(event, id) {
            inventoryDragReorder.pointerDown(event, id);
        }

        function inventoryKeyDown(event, id) {
            inventoryDragReorder.keyDown(event, id);
            // 목록을 다시 그려도 손잡이에 초점을 남겨 화살표 키를 이어서 누를 수 있게 함
            if (event.currentTarget.isConnected) return;
            const row = Array.from(document.querySelectorAll('#inventoryList .inv-row')).find(el => el.dataset.inventoryId === id);
            if (row) row.querySelector('.inv-drag-handle').focus();
        }

        function toggleInventoryAlertOnly() {
            inventoryAlertOnly = !inventoryAlertOnly;
            renderInventory();
        }

        function toggleInventoryFold(btn) {
            const key = btn.dataset.category;
            inventoryFoldState[key] = btn.getAttribute('aria-expanded') !== 'true';
            renderInventory();
            const again = Array.from(document.querySelectorAll('#inventoryList .inv-box-fold')).find(el => el.dataset.category === key);
            if (again) again.focus();
        }

        function saveInventory() {
            safeSetItem('inventoryItems', JSON.stringify(inventoryItems));
            queueSync();
            renderInventory();
            if (typeof renderTodaySummary === 'function') renderTodaySummary();
            if (typeof renderMaintenanceSchedule === 'function') renderMaintenanceSchedule(); // 정비 카드의 필요 재고 표시
        }

        // 분류마다 상자 하나. 줄에는 이름과 수량만 두고, 자세한 내용과 입출고는 상세 창에서 봄
        function renderInventory() {
            updateTabBadges();
            const container = document.getElementById('inventoryList');
            if (!container) return;
            if (inventoryDetailItemId) renderInventoryDetail();

            const todayStr = formatDate(new Date());
            const withStatus = inventoryItems.map(item => ({ item, st: getInventoryStatus(item, todayStr) }));
            const isAlert = x => x.st.level !== 'ok';
            const alertCount = withStatus.filter(isAlert).length;
            if (alertCount === 0) inventoryAlertOnly = false;

            const alertBtn = document.getElementById('inventoryAlertBtn');
            alertBtn.hidden = alertCount === 0;
            alertBtn.textContent = `확인할 품목 ${alertCount}`;
            alertBtn.classList.toggle('selected', inventoryAlertOnly);
            alertBtn.setAttribute('aria-pressed', String(inventoryAlertOnly));
            document.getElementById('inventoryToolbar').hidden = inventoryItems.length === 0;
            document.getElementById('inventoryTotal').textContent = `전체 ${inventoryItems.length}품목`;

            const categories = getInventoryCategoryList();
            if (inventoryItems.length === 0 && categories.length === 0) {
                container.innerHTML = '<div class="no-projects">' + emptyStateHtml('package', '아직 등록된 품목이 없습니다', '품목과 최소 재고를 등록하면 부족해질 때 오늘 요약에서 알려 줍니다.', { label: '품목 추가', icon: 'plus', onclick: 'openInventoryItemModal(null)' }) + '</div>';
                return;
            }

            const query = inventoryItems.length ? document.getElementById('inventorySearchInput').value.trim().toLowerCase() : '';
            const filtering = !!query || inventoryAlertOnly;
            const shown = withStatus.filter(x => (!inventoryAlertOnly || isAlert(x))
                && (!query || [x.item.name, x.item.location, x.item.category, x.item.note].some(v => String(v || '').toLowerCase().includes(query))));

            const boxes = categories.map(c => ({ key: c, label: c, list: shown.filter(x => x.item.category === c) }))
                .filter(box => box.list.length > 0 || !filtering); // 빈 분류는 찾는 중이 아닐 때만 보여줌
            const uncategorized = shown.filter(x => !x.item.category);
            if (uncategorized.length > 0) boxes.push({ key: INVENTORY_UNCATEGORIZED, label: '미분류', list: uncategorized });

            if (boxes.length === 0) {
                container.innerHTML = '<div class="no-projects">' + emptyStateHtml('search', '찾는 품목이 없습니다', '품목 이름, 보관 위치, 분류, 메모로 찾을 수 있습니다.') + '</div>';
                return;
            }

            container.innerHTML = '<div class="inv-boxes">' + boxes.map(({ key, label, list }) => {
                const alerts = list.filter(isAlert).length;
                // 접기는 휴대폰에서만 적용됨(style.css). 직접 접고 편 적이 없으면 확인할 품목이 있는 분류만 펼침
                const open = filtering || (key in inventoryFoldState ? inventoryFoldState[key] : alerts > 0);
                const labelHtml = escapeHtml(label);
                const keyArg = escapeForOnclickArg(key);
                const isRealCategory = key !== INVENTORY_UNCATEGORIZED;
                return `
                <section class="inv-box${open ? '' : ' is-folded'}" aria-label="${labelHtml}">
                    <div class="inv-box-head">
                        <h4 class="inv-box-title">${labelHtml}</h4>
                        <button type="button" class="inv-box-fold" data-category="${escapeHtml(key)}" aria-expanded="${open}" onclick="toggleInventoryFold(this)"><span class="inv-box-fold-name">${labelHtml}</span>${alerts ? `<span class="inv-box-alert">확인 ${alerts}</span>` : ''}${icon('chevron-right', 'ui-icon-em')}</button>
                        <span class="inv-box-count">${list.length}품목</span>
                        ${isRealCategory ? `<button type="button" class="inv-category-edit-btn" onclick="openInventoryCategoryModal('${keyArg}')" aria-label="${labelHtml} 분류 이름 변경 또는 삭제">수정</button>` : ''}
                    </div>
                    <div class="inv-box-rows">
                        ${list.map(renderInventoryRow).join('') || `<div class="inv-box-empty">아직 품목이 없습니다 <button type="button" class="inv-history-btn" onclick="openInventoryItemModal(null, '${keyArg}')">품목 추가</button></div>`}
                    </div>
                </section>`;
            }).join('') + '</div>';
        }

        function renderInventoryRow({ item, st }) {
            const idArg = escapeForOnclickArg(item.id);
            const name = escapeHtml(item.name);
            const unit = escapeHtml(item.unit || '');
            const badge = INVENTORY_LEVEL_BADGES[st.level];
            const current = formatInventoryQty(st.current);
            const min = st.minQty > 0 ? formatInventoryQty(st.minQty) : '';
            return `
                <div class="inv-row inv-level-${st.level}" data-inventory-id="${escapeHtml(item.id)}">
                    <button type="button" class="inv-drag-handle" title="드래그하거나 화살표 키로 순서 변경" aria-label="${name} 순서 변경 (화살표 키 사용 가능)" onpointerdown="inventoryPointerDown(event, '${idArg}')" onkeydown="inventoryKeyDown(event, '${idArg}')">⠿</button>
                    <button type="button" class="inv-row-main" onclick="openInventoryDetailModal('${idArg}')" title="${name}${badge ? ` (${badge})` : ''}" aria-label="${name}, 현재 ${current}${unit}${min ? `, 최소 ${min}${unit}` : ''}${badge ? `, ${badge}` : ''}">
                        <span class="inv-row-name">${name}</span>
                        <span class="inv-row-qty"><b>${current}</b>${min ? ` / ${min}` : ''}${unit}</span>
                    </button>
                </div>`;
        }

        // ----- 품목 상세 창 -----
        // 입출고·수정·기록 창은 이 창 위에 겹쳐 뜨고, 닫으면 바뀐 수량이 반영된 이 창으로 돌아옴
        function openInventoryDetailModal(itemId) {
            if (!checkEditPermission()) return;
            if (!inventoryItems.some(x => x.id === itemId)) return;
            inventoryDetailItemId = itemId;
            renderInventoryDetail();
            document.getElementById('inventoryDetailModal').classList.add('active');
            document.getElementById('inventoryDetailCloseBtn').focus({ preventScroll: true });
        }

        function closeInventoryDetailModal() {
            const itemId = inventoryDetailItemId;
            document.getElementById('inventoryDetailModal').classList.remove('active');
            inventoryDetailItemId = null;
            const row = Array.from(document.querySelectorAll('#inventoryList .inv-row')).find(el => el.dataset.inventoryId === itemId);
            if (row) row.querySelector('.inv-row-main').focus({ preventScroll: true });
        }

        function renderInventoryDetail() {
            const item = inventoryItems.find(x => x.id === inventoryDetailItemId);
            if (!item) { closeInventoryDetailModal(); return; } // 수정 창에서 삭제했거나 다른 기기에서 지워진 품목
            const st = getInventoryStatus(item, formatDate(new Date()));
            const idArg = escapeForOnclickArg(item.id);
            const unit = escapeHtml(item.unit || '');
            const current = formatInventoryQty(st.current);
            const min = st.minQty > 0 ? formatInventoryQty(st.minQty) : '';
            const badge = INVENTORY_LEVEL_BADGES[st.level];
            // 막대 눈금: 최소 재고의 3배(또는 현재 재고) 기준. 최소 재고 위치에 세로 눈금을 그림
            const scale = Math.max(st.current, st.minQty * 3, 1);
            const fillPct = Math.max(0, Math.min(100, st.current / scale * 100));
            const forecast = [
                st.plan.length > 0 ? renderInventoryMaintPlanLines(st.plan, unit) : '',
                st.dailyUse ? (st.current > 0 ? `<div>약 ${st.daysLeft}일 뒤 소진 예상</div>` : '')
                    : (st.plan.length > 0 ? '' : '<div>출고 기록이 1주일 이상 쌓이면 소진 예상일을 알려드려요</div>')
            ].join('');
            const logs = getSortedInventoryLogs(item).slice().reverse().slice(0, INVENTORY_DETAIL_LOG_COUNT);

            document.getElementById('inventoryDetailBody').innerHTML = `
                <div class="inv-detail-head">
                    <div>
                        <h3 id="inventoryDetailTitle">${escapeHtml(item.name)}</h3>
                        <div class="inv-detail-meta">${[item.category || '미분류', item.location].filter(Boolean).map(escapeHtml).join(' · ')}</div>
                        ${item.note ? `<div class="inv-detail-meta">${escapeHtml(item.note)}</div>` : ''}
                    </div>
                    <button type="button" class="inv-action-btn" onclick="openInventoryItemModal('${idArg}')">품목 수정</button>
                </div>
                <div class="inv-level-${st.level}">
                    <div class="inv-qty-line">
                        <span class="inv-qty-now">${current}<span class="inv-qty-unit">${unit}</span></span>
                        ${min ? `<span class="inv-qty-min">최소 ${min}${unit}</span>` : ''}
                        ${badge ? `<span class="project-badge inv-badge-${st.level}">${badge}</span>` : ''}
                    </div>
                    <div class="inv-gauge" role="img" aria-label="현재 ${current}${unit}${min ? `, 최소 ${min}${unit}` : ''}">
                        <div class="inv-gauge-fill" style="width:${fillPct}%"></div>
                        ${min ? `<div class="inv-gauge-min" style="left:${Math.min(100, st.minQty / scale * 100)}%"></div>` : ''}
                    </div>
                </div>
                ${forecast ? `<div class="inv-forecast">${forecast}</div>` : ''}
                <div class="inv-actions">
                    <button type="button" class="inv-action-btn is-primary" onclick="openInventoryLogModal('${idArg}', 'in')">입고</button>
                    <button type="button" class="inv-action-btn is-primary" onclick="openInventoryLogModal('${idArg}', 'use')">출고</button>
                    <button type="button" class="inv-action-btn" onclick="openInventoryLogModal('${idArg}', 'adjust')">재고 조정</button>
                </div>
                <div class="inv-detail-log-head">
                    <h4>최근 기록</h4>
                    ${logs.length ? `<button type="button" class="inv-history-btn" onclick="openInventoryHistoryModal('${idArg}')">기록 모두 보기</button>` : ''}
                </div>
                ${logs.map(log => `
                <div class="inv-detail-log">
                    <span>${escapeHtml((log.date || '').slice(5).replace('-', '.'))}</span>
                    <span>${INVENTORY_LOG_LABELS[log.type] || INVENTORY_LOG_LABELS.adjust}</span>
                    <b>${formatInventoryQty(Number(log.qty) || 0)}${unit}</b>
                    <span class="inv-detail-log-note">${escapeHtml(log.note || '')}</span>
                </div>`).join('') || '<div class="inv-detail-meta">아직 입출고 기록이 없습니다.</div>'}`;
        }

        // ----- 품목 추가/수정 -----
        function openInventoryItemModal(itemId, newItemCategory) {
            if (!checkEditPermission()) return;
            editingInventoryItemId = itemId;
            const item = itemId ? inventoryItems.find(x => x.id === itemId) : null;
            if (itemId && !item) return;
            document.getElementById('inventoryItemModalTitle').textContent = item ? '품목 수정' : '품목 추가';
            document.getElementById('inventoryNameInput').value = item ? item.name : '';
            renderInventoryCategorySelect(item ? (item.category || '') : (newItemCategory || ''));
            document.getElementById('inventoryUnitInput').value = item ? (item.unit || '') : '';
            document.getElementById('inventoryMinInput').value = item && item.minQty ? item.minQty : '';
            document.getElementById('inventoryLocationInput').value = item ? (item.location || '') : '';
            document.getElementById('inventoryNoteInput').value = item ? (item.note || '') : '';
            document.getElementById('inventoryStartQtyInput').value = '';
            // 시작 재고는 처음 등록할 때만 받음(이후에는 재고 조정으로 맞춤)
            document.getElementById('inventoryStartQtyField').style.display = item ? 'none' : '';
            document.getElementById('deleteInventoryItemBtn').style.display = item ? 'inline-block' : 'none';
            renderInventoryMaintLinkEditor(item);
            document.getElementById('inventoryItemModal').classList.add('active');
            document.getElementById('inventoryNameInput').focus();
        }

        function closeInventoryItemModal() {
            document.getElementById('inventoryItemModal').classList.remove('active');
            editingInventoryItemId = null;
        }

        function parseInventoryQtyInput(raw) {
            const s = String(raw).trim();
            if (s === '') return null;
            const n = Number(s);
            return Number.isFinite(n) ? roundInventoryQty(n) : NaN;
        }

        function saveInventoryItem() {
            if (!checkEditPermission()) return;
            const name = document.getElementById('inventoryNameInput').value.trim();
            if (!name) { showAppToast('품목명을 입력해주세요'); return; }
            const minQty = parseInventoryQtyInput(document.getElementById('inventoryMinInput').value);
            if (Number.isNaN(minQty) || (minQty !== null && minQty < 0)) { showAppToast('최소 재고는 0 이상의 숫자로 입력해주세요'); return; }
            let category = document.getElementById('inventoryCategoryInput').value;
            if (category === INVENTORY_NEW_CATEGORY) {
                category = document.getElementById('inventoryNewCategoryInput').value.trim();
                const existing = getInventoryCategoryList().includes(category);
                const error = existing ? '' : validateInventoryCategoryName(category, null);
                if (error) { showAppToast(error); return; }
                if (!existing) addInventoryCategory(category);
            }
            const linkResult = isMaintenanceFeatureOn() ? readInventoryMaintLinkRows() : null;
            if (linkResult && linkResult.error) { showAppToast(linkResult.error); return; }
            const fields = {
                name,
                category,
                unit: document.getElementById('inventoryUnitInput').value.trim(),
                minQty: minQty || 0,
                location: document.getElementById('inventoryLocationInput').value.trim(),
                note: document.getElementById('inventoryNoteInput').value.trim(),
                updatedAt: new Date().toISOString()
            };
            if (linkResult) fields.maintLinks = linkResult.links; // 정비 탭을 안 쓰는 계정은 기존 연동을 건드리지 않음

            if (editingInventoryItemId) {
                const item = inventoryItems.find(x => x.id === editingInventoryItemId);
                if (item) Object.assign(item, fields);
            } else {
                const startQty = parseInventoryQtyInput(document.getElementById('inventoryStartQtyInput').value);
                if (Number.isNaN(startQty) || (startQty !== null && startQty < 0)) { showAppToast('현재 재고는 0 이상의 숫자로 입력해주세요'); return; }
                const now = new Date();
                const item = Object.assign({ id: 'inv_' + now.getTime() + '_' + Math.random().toString(36).slice(2, 7), logs: [], createdAt: now.toISOString() }, fields);
                if (startQty !== null) {
                    item.logs.push({ id: 'invlog_' + now.getTime(), type: 'adjust', qty: startQty, date: formatDate(now), note: '처음 등록', loggedAt: now.toISOString() });
                }
                inventoryItems.push(item);
            }
            closeInventoryItemModal();
            saveInventory();
        }

        function deleteInventoryItem() {
            if (!checkEditPermission()) return;
            const itemId = editingInventoryItemId;
            if (!itemId) return;
            confirmModal('이 품목과 입출고 기록을 모두 삭제하시겠습니까?', () => {
                inventoryItems = inventoryItems.filter(x => x.id !== itemId);
                closeInventoryItemModal();
                saveInventory();
            });
        }

        // ----- 입출고 기록 창 -----
        function openInventoryHistoryModal(itemId) {
            if (!checkEditPermission()) return;
            const item = inventoryItems.find(x => x.id === itemId);
            if (!item) return;
            inventoryHistoryItemId = itemId;
            inventoryHistoryFilter = 'all';
            renderInventoryHistory();
            document.getElementById('inventoryHistoryModal').classList.add('active');
        }

        function closeInventoryHistoryModal() {
            document.getElementById('inventoryHistoryModal').classList.remove('active');
            inventoryHistoryItemId = null;
        }

        function setInventoryHistoryFilter(type) {
            inventoryHistoryFilter = type;
            renderInventoryHistory();
        }

        // 최신순, 달마다 구분선. 각 줄 끝에는 그 기록을 반영한 직후의 총 재고. 수량은 바로 고칠 수 있음
        function renderInventoryHistory() {
            const item = inventoryItems.find(x => x.id === inventoryHistoryItemId);
            const listEl = document.getElementById('inventoryHistoryList');
            if (!item || !listEl) return;
            const unit = escapeHtml(item.unit || '');
            document.getElementById('inventoryHistoryTitle').textContent = `${item.name} 입출고 기록`;
            document.getElementById('inventoryHistoryCurrent').textContent = `현재 재고 ${formatInventoryQty(getInventoryCurrentQty(item))}${item.unit || ''}`;
            document.querySelectorAll('#inventoryHistoryFilterRow .quick-preset-btn').forEach(btn => {
                btn.classList.toggle('selected', btn.dataset.type === inventoryHistoryFilter);
            });

            const sorted = getSortedInventoryLogs(item);
            const balanceById = {};
            let balance = 0;
            for (const log of sorted) {
                const n = Number(log.qty) || 0;
                if (log.type === 'in') balance += n;
                else if (log.type === 'use') balance -= n;
                else balance = n;
                balance = roundInventoryQty(balance);
                balanceById[log.id] = balance;
            }
            const logs = sorted.reverse().filter(log => {
                const type = INVENTORY_LOG_LABELS[log.type] ? log.type : 'adjust';
                return inventoryHistoryFilter === 'all' || type === inventoryHistoryFilter;
            });
            if (logs.length === 0) {
                listEl.innerHTML = `<div class="inv-log-empty">${emptyStateHtml('history', inventoryHistoryFilter === 'all' ? '아직 입출고 기록이 없습니다' : `${INVENTORY_LOG_LABELS[inventoryHistoryFilter]} 기록이 없습니다`, '입고·사용·실사를 기록하면 여기에 날짜순으로 쌓입니다.')}</div>`;
                return;
            }
            const itemArg = escapeForOnclickArg(item.id);
            let lastMonth = '';
            // 종류(입고/출고/재고 조정)가 이미 앞에 있으니 수량에는 +/− 부호를 붙이지 않음
            listEl.innerHTML = logs.map(log => {
                const type = INVENTORY_LOG_LABELS[log.type] ? log.type : 'adjust';
                const month = (log.date || '').slice(0, 7);
                let monthHeader = '';
                if (month !== lastMonth) {
                    lastMonth = month;
                    monthHeader = /^\d{4}-\d{2}$/.test(month)
                        ? `<div class="inv-log-month">${month.slice(0, 4)}년 ${Number(month.slice(5, 7))}월</div>`
                        : '<div class="inv-log-month">날짜 없음</div>';
                }
                const logArg = escapeForOnclickArg(log.id);
                return `${monthHeader}
                <div class="inv-log-item">
                    <span class="inv-log-date">${escapeHtml((log.date || '').slice(5))}</span>
                    <span class="inv-log-type inv-log-${type}">${INVENTORY_LOG_LABELS[type]}</span>
                    <span class="inv-log-qty">
                        <input type="number" class="inv-log-qty-input" min="0" step="any" inputmode="decimal" value="${escapeHtml(String(Number(log.qty) || 0))}"
                            aria-label="${escapeHtml(log.date || '')} ${INVENTORY_LOG_LABELS[type]} 수량 수정" onchange="updateInventoryLogQty('${itemArg}', '${logArg}', this)"
                            onkeydown="if (event.key === 'Enter') this.blur()"><span class="inv-log-qty-unit">${unit}</span>
                    </span>
                    <span class="inv-log-balance">(총 재고 : ${formatInventoryQty(balanceById[log.id] || 0)}${unit})</span>
                    <button type="button" class="inv-log-delete" aria-label="이 기록 삭제" onclick="deleteInventoryLog('${itemArg}', '${logArg}')">${icon('trash-2', 'ui-icon-em')}</button>
                    ${log.note ? `<span class="inv-log-note">${escapeHtml(log.note)}</span>` : ''}
                </div>`;
            }).join('');
        }

        // 기록 창에서 수량을 바로 고침. 고친 뒤 어느 날짜든 재고가 마이너스가 되면 되돌림
        function updateInventoryLogQty(itemId, logId, input) {
            if (!checkEditPermission()) { renderInventoryHistory(); return; }
            const item = inventoryItems.find(x => x.id === itemId);
            const log = item && (item.logs || []).find(l => l.id === logId);
            if (!log) return;
            const qty = parseInventoryQtyInput(input.value);
            const minOk = log.type === 'adjust' ? qty >= 0 : qty > 0;
            if (qty === null || Number.isNaN(qty) || !minOk) {
                showAppToast(log.type === 'adjust' ? '수량을 0 이상의 숫자로 입력해주세요' : '수량을 0보다 큰 숫자로 입력해주세요', 'error');
                renderInventoryHistory();
                return;
            }
            if (qty === Number(log.qty)) return;
            const negative = findInventoryNegativePoint(item.logs.map(l => l.id === logId ? Object.assign({}, l, { qty }) : l));
            if (negative) {
                showAppToast(`이렇게 고치면 ${negative.date}에 재고가 ${formatInventoryQty(negative.qty)}${item.unit || ''}(으)로 내려가서 고칠 수 없어요`, 'error');
                renderInventoryHistory();
                return;
            }
            log.qty = qty;
            log.editedAt = new Date().toISOString();
            item.updatedAt = log.editedAt;
            saveInventory();
            renderInventoryHistory();
            showAppToast(`수량을 ${formatInventoryQty(qty)}${item.unit || ''}(으)로 고쳤어요 · 현재 재고 ${formatInventoryQty(getInventoryCurrentQty(item))}${item.unit || ''}`, 'success');
        }

        function deleteInventoryLog(itemId, logId) {
            if (!checkEditPermission()) return;
            const item = inventoryItems.find(x => x.id === itemId);
            if (!item) return;
            const negative = findInventoryNegativePoint((item.logs || []).filter(l => l.id !== logId));
            if (negative) {
                showAppToast(`이 기록을 지우면 ${negative.date}에 재고가 ${formatInventoryQty(negative.qty)}${item.unit || ''}(으)로 내려가서 지울 수 없어요. 출고 기록을 먼저 고쳐주세요`, 'error');
                return;
            }
            confirmModal('이 입출고 기록을 삭제하시겠습니까? 현재 재고가 다시 계산됩니다.', () => {
                item.logs = (item.logs || []).filter(l => l.id !== logId);
                item.updatedAt = new Date().toISOString();
                saveInventory();
                renderInventoryHistory();
            });
        }

        // ----- 입고/출고/재고 조정 기록 -----
        function openInventoryLogModal(itemId, type) {
            if (!checkEditPermission()) return;
            const item = inventoryItems.find(x => x.id === itemId);
            if (!item) return;
            inventoryLogTarget = { itemId, type };
            document.getElementById('inventoryLogQtyInput').value = '';
            document.getElementById('inventoryLogDateInput').value = formatDate(new Date());
            document.getElementById('inventoryLogNoteInput').value = '';
            document.getElementById('inventoryLogUnit').textContent = item.unit || '';
            setInventoryLogType(type);
            document.getElementById('inventoryLogModal').classList.add('active');
            document.getElementById('inventoryLogQtyInput').focus();
        }

        function setInventoryLogType(type) {
            if (!inventoryLogTarget) return;
            inventoryLogTarget.type = type;
            const item = inventoryItems.find(x => x.id === inventoryLogTarget.itemId);
            document.querySelectorAll('#inventoryLogTypeRow .quick-preset-btn').forEach(btn => {
                btn.classList.toggle('selected', btn.dataset.type === type);
            });
            document.getElementById('inventoryLogModalTitle').textContent = `${item ? item.name : ''} ${INVENTORY_LOG_LABELS[type]}`;
            document.getElementById('inventoryLogQtyLabel').textContent = type === 'adjust' ? '실제로 센 수량' : type === 'in' ? '입고 수량' : '출고 수량';
            const current = item ? getInventoryCurrentQty(item) : 0;
            document.getElementById('inventoryLogHint').textContent = type === 'adjust'
                ? `기록상 현재 재고는 ${formatInventoryQty(current)}${item && item.unit ? item.unit : ''}입니다. 실제로 센 수량으로 맞춥니다.`
                : `현재 재고 ${formatInventoryQty(current)}${item && item.unit ? item.unit : ''}`;
            document.getElementById('inventoryLogSaveBtn').textContent = INVENTORY_LOG_LABELS[type];
        }

        function closeInventoryLogModal() {
            document.getElementById('inventoryLogModal').classList.remove('active');
            inventoryLogTarget = null;
        }

        function saveInventoryLog() {
            if (!checkEditPermission()) return;
            if (!inventoryLogTarget) return;
            const item = inventoryItems.find(x => x.id === inventoryLogTarget.itemId);
            if (!item) return;
            const type = inventoryLogTarget.type;
            const qty = parseInventoryQtyInput(document.getElementById('inventoryLogQtyInput').value);
            if (qty === null || Number.isNaN(qty) || qty < 0 || (type !== 'adjust' && qty === 0)) {
                showAppToast(type === 'adjust' ? '실제로 센 수량을 0 이상의 숫자로 입력해주세요' : '수량을 0보다 큰 숫자로 입력해주세요');
                return;
            }
            const date = document.getElementById('inventoryLogDateInput').value;
            if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { showAppToast('날짜를 선택해주세요'); return; }
            const now = new Date();
            const newLog = {
                id: 'invlog_' + now.getTime() + '_' + Math.random().toString(36).slice(2, 7),
                type, qty, date,
                note: document.getElementById('inventoryLogNoteInput').value.trim(),
                loggedAt: now.toISOString()
            };
            const existingLogs = Array.isArray(item.logs) ? item.logs : [];
            const negative = findInventoryNegativePoint(existingLogs.concat(newLog));
            if (negative) {
                const unit = item.unit || '';
                const isLatest = existingLogs.every(l => (l.date || '') <= date);
                showAppToast(isLatest
                    ? `현재 재고 ${formatInventoryQty(getInventoryCurrentQty(item))}${unit}보다 많이 출고할 수 없어요`
                    : `${negative.date} 기준 재고가 ${formatInventoryQty(negative.qty)}${unit}(으)로 내려가서 저장할 수 없어요. 날짜나 수량을 확인해주세요`, 'error');
                return;
            }
            if (!Array.isArray(item.logs)) item.logs = [];
            item.logs.push(newLog);
            item.updatedAt = now.toISOString();
            closeInventoryLogModal();
            saveInventory();
            if (inventoryHistoryItemId === item.id) renderInventoryHistory();
            showAppToast(`${item.name} ${INVENTORY_LOG_LABELS[type]} 완료 · 현재 재고 ${formatInventoryQty(getInventoryCurrentQty(item))}${item.unit || ''}`, 'success');
        }

        // 오늘 요약 카드용: 부족(바닥 포함)·소진 임박 품목 수
        function getInventoryAlertCounts() {
            const todayStr = formatDate(new Date());
            let shortage = 0, need = 0, soon = 0;
            inventoryItems.forEach(item => {
                const lv = getInventoryStatus(item, todayStr).level;
                if (lv === 'out' || lv === 'low') shortage++;
                else if (lv === 'need') need++;
                else if (lv === 'soon') soon++;
            });
            return { shortage, need, soon };
        }

        // ===== 정비계획 연동 =====
        // 품목마다 maintLinks: [{ maintId, qty }]로 "이 정비 항목을 한 번 할 때 몇 개 쓰는지"를 저장함(연동은 선택).
        // 정비 완료 처리 때 그 수량만큼 사용 기록을 남기고, 정비 카드에는 필요 재고가 충분한지 보여줌
        function isInventoryFeatureOn() {
            return !disabledTabIds.includes('inventory') && !isFeatureDisabled('inventoryManage');
        }

        function isMaintenanceFeatureOn() {
            return !disabledTabIds.includes('maintenance') && !isFeatureDisabled('maintenanceSchedule');
        }

        function getMaintenanceLabel(m) {
            return `${m.equipment || '(설비 미지정)'} - ${m.item || '점검'}`;
        }

        // 지워진 정비 항목을 가리키는 연결은 빼고 돌려줌
        function getInventoryMaintLinks(item) {
            return (Array.isArray(item.maintLinks) ? item.maintLinks : [])
                .filter(l => l && maintenanceSchedule.some(m => m.id === l.maintId) && Number(l.qty) > 0);
        }

        // 연동된 정비 항목의 사용 예정. 차기 점검일 순서로 현재 재고에서 차례로 빼 보고, 모자라는 회차부터 short
        function getInventoryMaintPlan(item, current) {
            if (!isMaintenanceFeatureOn()) return [];
            const plan = getInventoryMaintLinks(item).map(l => {
                const m = maintenanceSchedule.find(x => x.id === l.maintId);
                const due = (m.status !== '보류' && isValidNextDue(m.nextDue)) ? m.nextDue : '';
                return { m, qty: Number(l.qty), due };
            });
            plan.sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
            let left = current;
            plan.forEach(p => {
                if (!p.due) { p.short = false; return; }
                left = roundInventoryQty(left - p.qty);
                p.short = left < 0;
            });
            return plan;
        }

        // "26년 11월 15일" (월만 정한 일정은 "26년 11월 중")
        function formatInventoryPlanDate(due) {
            const yy = due.slice(2, 4);
            const mo = Number(due.slice(5, 7));
            return due.length === 10 ? `${yy}년 ${mo}월 ${Number(due.slice(8, 10))}일` : `${yy}년 ${mo}월 중`;
        }

        function renderInventoryMaintPlanLines(plan, unit) {
            return plan.map(p => {
                const label = escapeHtml(getMaintenanceLabel(p.m));
                const qty = `${formatInventoryQty(p.qty)}${unit}`;
                const when = p.due ? `${formatInventoryPlanDate(p.due)}${p.due.length === 10 ? '에' : ''}` : '';
                const text = p.due ? `${when} ${qty} 사용 예정` : `1회 ${qty} 사용 (차기 일정 미정)`;
                return `<div class="inv-plan-line${p.short ? ' is-short' : ''}">
                    <span class="inv-plan-label">${icon('wrench', 'ui-icon-em label-icon')}${label}</span>
                    <span class="inv-plan-when">${text}${p.short ? ' <span class="inv-plan-warn">' + icon('triangle-alert', 'ui-icon-em label-icon') + '재고 확보 필요</span>' : ''}</span>
                </div>`;
            }).join('');
        }

        // ----- 품목 창의 연동 행 -----
        function buildInventoryMaintLinkRow(link, unit) {
            const options = maintenanceSchedule.slice()
                .sort((a, b) => getMaintenanceLabel(a).localeCompare(getMaintenanceLabel(b), 'ko'))
                .map(m => `<option value="${escapeHtml(m.id)}"${link && link.maintId === m.id ? ' selected' : ''}>${escapeHtml(getMaintenanceLabel(m))}</option>`)
                .join('');
            return `
                <div class="inv-link-row">
                    <select class="inv-link-select" aria-label="연동할 정비 항목"><option value="">정비 항목 선택</option>${options}</select>
                    <span class="inv-link-qty-label">1회</span>
                    <input type="number" class="inv-link-qty" min="0" step="any" inputmode="decimal" aria-label="1회 사용량" value="${link ? escapeHtml(String(link.qty)) : ''}">
                    <span class="inv-link-unit">${escapeHtml(unit || '')}</span>
                    <button type="button" class="inv-link-remove" aria-label="이 연동 빼기" onclick="this.closest('.inv-link-row').remove()">${icon('x', 'ui-icon-em')}</button>
                </div>`;
        }

        function renderInventoryMaintLinkEditor(item) {
            const section = document.getElementById('inventoryMaintLinkSection');
            if (!section) return;
            section.style.display = isMaintenanceFeatureOn() ? '' : 'none';
            const list = document.getElementById('inventoryMaintLinkList');
            const addBtn = document.getElementById('inventoryMaintLinkAddBtn');
            const hint = document.getElementById('inventoryMaintLinkHint');
            const links = item ? getInventoryMaintLinks(item) : [];
            const unit = item ? item.unit : document.getElementById('inventoryUnitInput').value.trim();
            list.innerHTML = links.map(l => buildInventoryMaintLinkRow(l, unit)).join('');
            const hasMaint = maintenanceSchedule.length > 0;
            addBtn.style.display = hasMaint ? '' : 'none';
            hint.textContent = hasMaint
                ? '연동하면 정비 완료 처리할 때 1회 사용량만큼 출고돼요. 연동하지 않는 재고는 비워두세요.'
                : '정비계획 탭에 등록된 항목이 없어요. 정비 항목을 먼저 만들면 연동할 수 있어요.';
        }

        function addInventoryMaintLinkRow() {
            const unit = document.getElementById('inventoryUnitInput').value.trim();
            document.getElementById('inventoryMaintLinkList').insertAdjacentHTML('beforeend', buildInventoryMaintLinkRow(null, unit));
            const rows = document.querySelectorAll('#inventoryMaintLinkList .inv-link-row');
            rows[rows.length - 1].querySelector('select').focus();
        }

        // 단위를 바꾸면 연동 행의 단위 글자도 같이 바꿈
        function syncInventoryMaintLinkUnit() {
            const unit = document.getElementById('inventoryUnitInput').value.trim();
            document.querySelectorAll('#inventoryMaintLinkList .inv-link-unit').forEach(el => { el.textContent = unit; });
        }

        // 품목 창의 연동 행을 읽어서 검증함. 오류면 { error }, 아니면 { links }
        function readInventoryMaintLinkRows() {
            const links = [];
            for (const row of document.querySelectorAll('#inventoryMaintLinkList .inv-link-row')) {
                const maintId = row.querySelector('.inv-link-select').value;
                const qtyRaw = row.querySelector('.inv-link-qty').value;
                if (!maintId && String(qtyRaw).trim() === '') continue; // 비워둔 행은 무시
                if (!maintId) return { error: '연동할 정비 항목을 선택해주세요' };
                const qty = parseInventoryQtyInput(qtyRaw);
                if (qty === null || Number.isNaN(qty) || qty <= 0) return { error: '정비 1회 사용량을 0보다 큰 숫자로 입력해주세요' };
                if (links.some(l => l.maintId === maintId)) return { error: '같은 정비 항목이 두 번 연결돼 있어요' };
                links.push({ maintId, qty });
            }
            return { links };
        }

        // ----- 정비 카드: 필요 재고 -----
        function getInventoryNeedsForMaintenance(maintId) {
            const needs = [];
            inventoryItems.forEach(item => {
                const link = getInventoryMaintLinks(item).find(l => l.maintId === maintId);
                if (!link) return;
                const current = getInventoryCurrentQty(item);
                const qty = Number(link.qty);
                needs.push({ item, qty, current, enough: current >= qty });
            });
            return needs;
        }

        function renderMaintenanceInventoryRow(m) {
            if (!isInventoryFeatureOn()) return '';
            const needs = getInventoryNeedsForMaintenance(m.id);
            if (needs.length === 0) return '';
            const parts = needs.map(n => {
                const unit = escapeHtml(n.item.unit || '');
                return `${escapeHtml(n.item.name)} ${formatInventoryQty(n.qty)}${unit} · ${n.enough
                    ? `<span class="maint-inv-ok">현재 ${formatInventoryQty(n.current)}${unit}${icon('circle-check', 'ui-icon-em label-icon-after')}</span>`
                    : `<span class="maint-inv-short">${icon('triangle-alert', 'ui-icon-em label-icon')}부족 (현재 ${formatInventoryQty(n.current)}${unit})</span>`}`;
            });
            return `<div class="project-card-row maint-inv-row"><b>${icon('package', 'ui-icon-em label-icon')}필요 재고:</b> ${parts.join(' / ')}</div>`;
        }

        // ----- 정비 완료 처리 창: 재고 차감 -----
        function renderMaintCompleteInventory(m) {
            const field = document.getElementById('maintCompleteInventoryField');
            const list = document.getElementById('maintCompleteInventoryList');
            if (!field || !list) return;
            const needs = isInventoryFeatureOn() ? getInventoryNeedsForMaintenance(m.id) : [];
            field.style.display = needs.length ? '' : 'none';
            list.innerHTML = needs.map(n => `
                <div class="maint-inv-deduct-row" data-item-id="${escapeHtml(n.item.id)}">
                    <label class="maint-inv-deduct-check">
                        <input type="checkbox" class="maint-inv-deduct-checkbox"${n.enough ? ' checked' : ''}>
                        <span>${escapeHtml(n.item.name)}</span>
                    </label>
                    <input type="number" class="maint-inv-deduct-qty" min="0" step="any" inputmode="decimal" value="${escapeHtml(String(n.qty))}" aria-label="${escapeHtml(n.item.name)} 차감 수량" oninput="refreshMaintCompleteInventoryRow(this)">
                    <span class="inv-link-unit">${escapeHtml(n.item.unit || '')}</span>
                    <span class="maint-inv-deduct-preview"></span>
                </div>`).join('');
            list.querySelectorAll('.maint-inv-deduct-qty').forEach(input => refreshMaintCompleteInventoryRow(input));
        }

        function refreshMaintCompleteInventoryRow(input) {
            const row = input.closest('.maint-inv-deduct-row');
            const item = inventoryItems.find(x => x.id === row.dataset.itemId);
            if (!item) return;
            const current = getInventoryCurrentQty(item);
            const qty = parseInventoryQtyInput(input.value);
            const preview = row.querySelector('.maint-inv-deduct-preview');
            const unit = item.unit || '';
            const short = qty !== null && !Number.isNaN(qty) && qty > current;
            preview.classList.toggle('is-short', short);
            preview.textContent = short
                ? `재고 부족 (현재 ${formatInventoryQty(current)}${unit})`
                : `현재 ${formatInventoryQty(current)}${unit} → ${formatInventoryQty(current - (qty > 0 ? qty : 0))}${unit}`;
            const checkbox = row.querySelector('.maint-inv-deduct-checkbox');
            if (short) checkbox.checked = false;
        }

        // 정비 완료를 저장할 때 호출: 체크된 품목마다 사용 기록을 남김. 재고가 모자라면 그 품목만 건너뜀.
        // 돌려주는 값은 토스트에 붙일 안내 문구
        function applyMaintCompleteInventory(m, date, completionId) {
            const rows = document.querySelectorAll('#maintCompleteInventoryList .maint-inv-deduct-row');
            if (!isInventoryFeatureOn() || rows.length === 0) return '';
            const done = [], skipped = [];
            const now = new Date();
            rows.forEach((row, i) => {
                if (!row.querySelector('.maint-inv-deduct-checkbox').checked) return;
                const item = inventoryItems.find(x => x.id === row.dataset.itemId);
                if (!item) return;
                const qty = parseInventoryQtyInput(row.querySelector('.maint-inv-deduct-qty').value);
                if (qty === null || Number.isNaN(qty) || qty <= 0) { skipped.push(item.name); return; }
                const log = {
                    id: 'invlog_' + now.getTime() + '_' + i + '_' + Math.random().toString(36).slice(2, 7),
                    type: 'use', qty, date,
                    note: `[정비완료] ${getMaintenanceLabel(m)}`,
                    maintCompletionId: completionId,
                    loggedAt: now.toISOString()
                };
                const logs = Array.isArray(item.logs) ? item.logs : [];
                if (findInventoryNegativePoint(logs.concat(log))) { skipped.push(item.name); return; }
                item.logs = logs.concat(log);
                item.updatedAt = now.toISOString();
                done.push(`${item.name} ${formatInventoryQty(qty)}${item.unit || ''}`);
            });
            if (done.length) saveInventory();
            return [done.length ? `재고 출고: ${done.join(', ')}` : '', skipped.length ? `재고 부족으로 출고 안 함: ${skipped.join(', ')}` : ''].filter(Boolean).join(' · ');
        }

        // 정비 항목을 지우면 그 항목을 가리키던 연동만 풂(품목과 기록은 그대로)
        function removeInventoryMaintLinks(maintId) {
            let changed = false;
            inventoryItems.forEach(item => {
                if (Array.isArray(item.maintLinks) && item.maintLinks.some(l => l.maintId === maintId)) {
                    item.maintLinks = item.maintLinks.filter(l => l.maintId !== maintId);
                    changed = true;
                }
            });
            if (changed) saveInventory();
        }
