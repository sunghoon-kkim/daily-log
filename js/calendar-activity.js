        // ===== 캘린더 렌더링 =====
        function renderCalendar() {
            const year = currentDate.getFullYear();
            const month = currentDate.getMonth();
            
            const monthNames = ['1월', '2월', '3월', '4월', '5월', '6월', '7월', '8월', '9월', '10월', '11월', '12월'];
            document.getElementById('monthYear').textContent = `${year}년 ${monthNames[month]}`;
            const restoreCalendarFocus = captureCalendarFocus(); // 다시 그려도 키보드 위치가 사라지지 않게 함
            
            const firstDay = new Date(year, month, 1);
            const lastDay = new Date(year, month + 1, 0);
            const firstWeekday = firstDay.getDay();
            const lastDate = lastDay.getDate();
            
            let html = '';
            // 분류 칩에서 꺼둔 분류의 일정은 달력 칸에서 빼고 그림 (선택한 날짜의 상세에는 그대로 보임)
            const calendarVisibleEvents = events.filter(isEventGroupVisible);
            renderEventGroupFilter();
            const rotationPairs = isRotationStatusEnabled() ? collectRotationPairs() : [];
            
            for (let i = 0; i < firstWeekday; i++) {
                html += '<div class="day other-month"></div>';
            }
            
            const today = new Date();
            const todayStr = formatDate(today);
            const tabStopDate = getCalendarTabStop(year, month, todayStr);
            // 작성 누락 표시: 처음 기록을 시작한 날 이후의 지난 근무일 중 아무 카테고리에도 내용이 없는 날
            const showMissing = !isFeatureDisabled('missingRecordIndicator');
            const firstRecordDate = showMissing ? getFirstRecordDate() : null;
            let workdayCount = 0;
            let writtenCount = 0;
            for (let d = 1; d <= lastDate; d++) {
                const dateObj = new Date(year, month, d);
                const dateStr = formatDate(dateObj);
                const isToday = dateObj.toDateString() === today.toDateString();
                const isSelected = dateStr === selectedDate;
                const isInHighlightedRange = highlightedEventRange &&
                    dateStr >= highlightedEventRange.start && dateStr <= highlightedEventRange.end;
                const dayOfWeek = dateObj.getDay(); // 0=일, 6=토
                const holidayName = KR_HOLIDAYS[dateStr];
                
                let classes = 'day';
                if (isToday) classes += ' today';
                if (isSelected) classes += ' selected';
                if (isInHighlightedRange) classes += ' range-highlight';
                let dayTitleAttr = '';
                if (firstRecordDate && dateStr >= firstRecordDate && dateStr <= todayStr && !isNonWorkingDay(dateStr, dateObj)) {
                    const written = hasAnyRecordContent(dateStr);
                    // 오늘은 아직 하루가 끝나지 않았으므로, 이미 작성했을 때만 작성률 계산에 포함
                    if (dateStr < todayStr || written) {
                        workdayCount++;
                        if (written) writtenCount++;
                    }
                    if (!written && dateStr < todayStr) {
                        classes += ' record-missing';
                        dayTitleAttr = ' title="활동기록 작성 누락 (근무일)"';
                    }
                }
                
                // 날짜 숫자 색상 클래스 결정 (공휴일 > 일요일 > 토요일 순 우선)
                let numClass = '';
                if (holidayName || dayOfWeek === 0) {
                    numClass = holidayName ? 'holiday-num' : 'sunday-num';
                } else if (dayOfWeek === 6) {
                    numClass = 'saturday-num';
                }
                
                // 이 날짜에 해당하는 이벤트 찾기
                const dayEvents = calendarVisibleEvents.filter(ev => dateStr >= ev.start && dateStr <= ev.end)
                    .sort(compareEventsInDay(dateStr));
                
                let planHtml = '<div class="day-plan-list">';
                
                if (holidayName) {
                    planHtml += `<div class="day-holiday-name" title="${holidayName}">${holidayName}</div>`;
                }
                
                // Tab으로는 날짜 하나와 그 날의 일정만 거치고, 다른 날짜는 방향키로 이동함
                const tabIndex = dateStr === tabStopDate ? 0 : -1;
                const isMissing = classes.includes(' record-missing');
                const dayLabel = `${month + 1}월 ${d}일 ${'일월화수목금토'[dayOfWeek]}요일`
                    + (isToday ? ', 오늘' : '') + (holidayName ? `, ${holidayName}` : '')
                    + (dayEvents.length ? `, 일정 ${dayEvents.length}건` : '') + (isMissing ? ', 기록 누락' : '');

                const visibleEvents = dayEvents.slice(0, 5);
                for (const [i, ev] of visibleEvents.entries()) {
                    planHtml += `<div class="day-plan-item${i >= 3 ? ' day-plan-item-extra' : ''}" role="button" tabindex="${tabIndex}" data-key-click data-event-id="${escapeHtml(ev.id)}" style="--ev:${ev.color}" title="${escapeHtml(ev.title)}" onpointerdown="event.stopPropagation(); eventPillPointerDown(event, '${ev.id}')" onclick="event.stopPropagation(); openEventModal('${ev.id}')">${escapeHtml(ev.title)}</div>`;
                }
                
                if (dayEvents.length > 5) {
                    planHtml += `<div class="day-plan-more" role="button" tabindex="${tabIndex}" data-key-click onclick="event.stopPropagation(); selectDate('${dateStr}')">+${dayEvents.length - 5}개</div>`;
                }

                // 휴대폰에서는 색 점 3개까지만 보이므로 나머지 개수를 따로 표시 (style.css에서 768px 이하만 보임)
                if (dayEvents.length > 3) {
                    planHtml += `<span class="day-plan-count" aria-hidden="true">+${dayEvents.length - 3}</span>`;
                }
                
                planHtml += '</div>';
                
                html += `
                    <div class="${classes}" data-date="${dateStr}"${dayTitleAttr} onclick="selectDate('${dateStr}')">
                        <button class="day-plus-btn" tabindex="${tabIndex}" onclick="event.stopPropagation(); openEventModal(null, '${dateStr}')" aria-label="${dateStr} 일정 추가">+</button>
                        <div class="day-top">
                            <div class="day-number ${numClass}" role="button" tabindex="${tabIndex}" data-key-click aria-label="${dayLabel}"${isSelected ? ' aria-current="date"' : ''}>${d}</div>
                            <div class="day-record-dots">${isMissing ? '<span class="missing-mark" aria-hidden="true"></span>' : buildRecordDots(dateStr)}</div>
                        </div>
                        ${planHtml}
                        ${buildRotationStatusChips(getRotationStatusesForDate(rotationPairs, dateStr))}
                    </div>
                `;
            }
            
            const remainingDays = 42 - (firstWeekday + lastDate);
            for (let i = 0; i < remainingDays; i++) {
                html += '<div class="day other-month"></div>';
            }
            
            document.getElementById('daysContainer').innerHTML = html;
            restoreCalendarFocus();

            const rateEl = document.getElementById('monthRecordRate');
            if (rateEl) {
                if (showMissing && workdayCount > 0) {
                    const missing = workdayCount - writtenCount;
                    // 누락 앞의 빈 원은 날짜 칸의 누락 표시와 같은 모양(범례 역할)
                    rateEl.innerHTML = `작성률 ${writtenCount}/${workdayCount}일<span class="rate-percent"> (${Math.round(writtenCount / workdayCount * 100)}%)</span>${missing > 0 ? ` · <span class="missing-mark" aria-hidden="true"></span>누락 ${missing}일` : ''}`;
                    rateEl.classList.toggle('has-missing', missing > 0);
                } else {
                    rateEl.textContent = '';
                }
            }

            renderUpcomingWidget();
            if (typeof renderTodaySummary === 'function') renderTodaySummary();
            setupCalendarSwipe();
        }

        // ===== 달력 키보드 조작 =====
        // Tab이 멈출 날짜: 키보드로 옮겨 간 날짜 > 선택한 날짜 > 오늘 > 1일 (보고 있는 달 안에서)
        let calendarKeyDate = null;

        function getCalendarTabStop(year, month, todayStr) {
            const prefix = formatDate(new Date(year, month, 1)).slice(0, 8);
            return [calendarKeyDate, selectedDate, todayStr].find(d => d && d.startsWith(prefix)) || prefix + '01';
        }

        function focusCalendarDate(dateStr) {
            const el = document.querySelector(`#daysContainer .day[data-date="${dateStr}"] .day-number`);
            if (el) el.focus();
        }

        // 달력 칸 안에 포커스가 있을 때만, 다시 그린 뒤 같은 일정(없어졌으면 같은 날짜)으로 되돌리는 함수를 돌려줌
        function captureCalendarFocus() {
            const active = document.activeElement;
            const day = active && active.closest('#daysContainer .day[data-date]');
            if (!day) return () => {};
            const dateStr = day.dataset.date;
            const eventId = active.dataset.eventId;
            return () => {
                const newDay = document.querySelector(`#daysContainer .day[data-date="${dateStr}"]`);
                if (!newDay) return;
                const pill = eventId && [...newDay.querySelectorAll('.day-plan-item')].find(el => el.dataset.eventId === eventId);
                (pill || newDay.querySelector('.day-number')).focus({ preventScroll: true });
            };
        }

        document.addEventListener('keydown', (e) => {
            if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !(e.target instanceof Element)) return;

            // 버튼 역할을 하는 요소: Enter·Space를 클릭과 똑같이 처리 (로그인 잠금 검사도 클릭과 같이 거침)
            if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-key-click]')) {
                e.preventDefault();
                if (!e.repeat) e.target.click();
                return;
            }

            const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
            if (!step || !editUnlocked || !e.target.matches('.day-number')) return;
            e.preventDefault();
            const [y, m, d] = e.target.closest('.day').dataset.date.split('-').map(Number);
            const next = new Date(y, m - 1, d + step);
            calendarKeyDate = formatDate(next);
            if (next.getMonth() !== m - 1) currentDate = new Date(next.getFullYear(), next.getMonth(), 1);
            renderCalendar();
            focusCalendarDate(calendarKeyDate);
        });

        // ===== 일정 분류 (구글 캘린더처럼 분류별로 달력에서 보이기/숨기기) =====
        // 분류는 일정마다 eventGroup 필드로 저장. 예전 일정처럼 분류가 없으면 제목으로 추정해서,
        // 따로 옮기는 작업 없이 기존 당직/연차·백워시 일정도 바로 분류별로 끄고 켤 수 있게 함
        const DEFAULT_EVENT_GROUP = '일반';
        const ROTATION_EVENT_GROUP = '교대 운전';
        const BUILTIN_EVENT_GROUPS = [DEFAULT_EVENT_GROUP, '근무', ROTATION_EVENT_GROUP];
        const HIDDEN_EVENT_GROUPS_STORAGE_KEY = 'hiddenEventGroups';
        const WORK_EVENT_TITLE_PATTERN = /당직|연차|반차|휴가|휴무|병가|경조|공가|대휴|출장|교육/;

        function getEventGroup(ev) {
            if (ev.eventGroup) return ev.eventGroup;
            if (/백워시/.test(ev.title || '')) return ROTATION_EVENT_GROUP;
            if (WORK_EVENT_TITLE_PATTERN.test(ev.title || '')) return '근무';
            return DEFAULT_EVENT_GROUP;
        }

        // 기본 분류 + 일정에 실제로 쓰인 사용자 분류 (분류 목록을 따로 저장하지 않아도 되게 일정에서 모음)
        function getAllEventGroups() {
            const groups = BUILTIN_EVENT_GROUPS.slice();
            events.forEach(ev => {
                const g = getEventGroup(ev);
                if (!groups.includes(g)) groups.push(g);
            });
            return groups;
        }

        // 켜고 끈 상태는 이 기기에서 보기 편하려는 설정이라 서버 동기화 없이 브라우저에만 기억함
        let hiddenEventGroups = (() => {
            try {
                const saved = JSON.parse(localStorage.getItem(HIDDEN_EVENT_GROUPS_STORAGE_KEY));
                return Array.isArray(saved) ? saved : [];
            } catch (e) { return []; }
        })();

        function isEventGroupVisible(ev) {
            if (isFeatureDisabled('eventGroupFilter')) return true;
            return !hiddenEventGroups.includes(getEventGroup(ev));
        }

        function toggleEventGroupVisibility(group) {
            hiddenEventGroups = hiddenEventGroups.includes(group)
                ? hiddenEventGroups.filter(g => g !== group)
                : hiddenEventGroups.concat(group);
            try {
                localStorage.setItem(HIDDEN_EVENT_GROUPS_STORAGE_KEY, JSON.stringify(hiddenEventGroups));
            } catch (e) { /* 저장 실패해도 이번 화면에서는 적용 */ }
            renderCalendar();
        }

        function renderEventGroupFilter() {
            const el = document.getElementById('eventGroupFilter');
            if (!el) return;
            // 일정이 실제로 있는 분류만 칩으로 보여줌 (빈 분류까지 늘어놓으면 오히려 복잡해짐)
            const counts = {};
            events.forEach(ev => {
                const g = getEventGroup(ev);
                counts[g] = (counts[g] || 0) + 1;
            });
            const groups = getAllEventGroups().filter(g => counts[g]);
            if (groups.length === 0) { el.innerHTML = ''; return; }
            let html = '<span class="event-group-filter-label">일정 분류</span>' + groups.map(g => {
                const hidden = hiddenEventGroups.includes(g);
                return `<button type="button" class="event-group-chip${hidden ? ' off' : ''}" aria-pressed="${!hidden}" title="${hidden ? '달력에 보이기' : '달력에서 숨기기'} (${counts[g]}건)" onclick="toggleEventGroupVisibility('${escapeForOnclickArg(g)}')">${hidden ? '' : icon('check')}${escapeHtml(g)}</button>`;
            }).join('');
            // 짝 설비(소프트너 A/B 등) 백워시 일정이 있을 때만 가동/대기 표시 스위치를 보여줌
            if (!isFeatureDisabled('rotationStatusChips') && collectRotationPairs().length > 0) {
                const on = isRotationStatusEnabled();
                html += `<button type="button" class="event-group-chip rot-toggle${on ? '' : ' off'}" aria-pressed="${on}" title="교대 설비의 가동/대기 상태를 날짜 칸에 작게 표시 (이 기기·이 계정에만 적용)" onclick="toggleRotationStatusChips()">${on ? icon('check') : ''}가동/대기</button>`;
                if (on) html += '<span class="rot-legend" aria-hidden="true"><span class="rot-chip rot-run">A</span>가동<span class="rot-chip rot-idle">A</span>대기<span class="rot-chip rot-bw">A</span>백워시</span>';
            }
            el.innerHTML = html;
        }

        // ===== 교대 설비 가동/대기 미니 칩 =====
        // "소프트너 A/B 백워시"처럼 끝 글자만 다른 두 설비를 한 쌍으로 보고, 등록된 백워시 일정만으로 매일 상태를 계산함.
        // 규칙: 한 설비가 백워시하는 날 상대 설비가 가동으로 넘어가고, 백워시를 마친 설비는 상대가 백워시할 때까지 대기.
        // 그래서 공휴일로 당겨진 날이나 손으로 옮긴 일정도 그대로 따라감. 카본처럼 짝이 없는 설비는 칩을 만들지 않음
        const ROTATION_STATUS_TRAIL_DAYS = 6; // 마지막 백워시 이후 며칠까지 상태를 보여줄지 (그 뒤는 등록 안 된 기간)

        // 켜고 끄는 건 개인 화면 설정이라 서버로 보내지 않고, 같은 브라우저의 다른 사번과도 섞이지 않게 사번별로 기억함.
        // 기본은 꺼짐이라 직접 켠 사람에게만 보임
        function rotationStatusStorageKey() {
            return 'rotationStatusChips:' + (currentEmployeeId || 'guest');
        }

        function isRotationStatusEnabled() {
            if (isFeatureDisabled('rotationStatusChips') || isFeatureDisabled('eventGroupFilter')) return false;
            try { return localStorage.getItem(rotationStatusStorageKey()) === '1'; } catch (e) { return false; }
        }

        function toggleRotationStatusChips() {
            const next = !isRotationStatusEnabled();
            try {
                if (next) localStorage.setItem(rotationStatusStorageKey(), '1');
                else localStorage.removeItem(rotationStatusStorageKey());
            } catch (e) { /* 저장 실패 시 다음 그리기에서 원래대로 보임 */ }
            renderCalendar();
            if (selectedDate) renderRecordForm();
        }

        // [{ name: '소프트너', units: ['A', 'B'], bwByDate: { '2026-10-05': ['A'] }, dates: [...정렬] }]
        function collectRotationPairs() {
            const groups = {};
            events.forEach(ev => {
                if (getEventGroup(ev) !== ROTATION_EVENT_GROUP) return;
                const tokens = (ev.title || '').trim().split(/\s+/);
                if (tokens.length < 3) return; // "카본 백워시"처럼 짝 표시가 없는 설비
                const unit = tokens[tokens.length - 2];
                if (unit.length !== 1) return;
                const name = tokens.slice(0, -2).join(' ');
                const key = name + '|' + tokens[tokens.length - 1];
                const g = groups[key] || (groups[key] = { name, units: [], bwByDate: {} });
                if (!g.units.includes(unit)) g.units.push(unit);
                const list = g.bwByDate[ev.start] || (g.bwByDate[ev.start] = []);
                if (!list.includes(unit)) list.push(unit);
            });
            return Object.values(groups)
                .filter(g => g.units.length === 2)
                .map(g => {
                    g.units.sort();
                    g.dates = Object.keys(g.bwByDate).sort();
                    return g;
                });
        }

        // 그 날짜의 상태: { name, states: { A: 'bw'|'run'|'idle' }, conflict } 또는 등록 기간 밖이면 null
        function getRotationPairStatus(pair, dateStr) {
            const { dates, bwByDate, units } = pair;
            if (dates.length === 0 || dateStr < dates[0]) return null;
            if (daysBetweenDateStrs(dates[dates.length - 1], dateStr) > ROTATION_STATUS_TRAIL_DAYS) return null;
            const [u1, u2] = units;
            const other = u => (u === u1 ? u2 : u1);
            const today = bwByDate[dateStr] || [];
            if (today.length === 2) return { name: pair.name, states: { [u1]: 'bw', [u2]: 'bw' }, conflict: true };
            if (today.length === 1) return { name: pair.name, states: { [today[0]]: 'bw', [other(today[0])]: 'run' }, conflict: false };
            // 백워시가 없는 날: 가장 최근에 혼자 백워시한 설비가 대기, 상대가 가동
            for (let i = dates.length - 1; i >= 0; i--) {
                if (dates[i] >= dateStr) continue;
                const list = bwByDate[dates[i]];
                if (list.length === 1) return { name: pair.name, states: { [list[0]]: 'idle', [other(list[0])]: 'run' }, conflict: false };
            }
            return null;
        }

        function getRotationStatusesForDate(pairs, dateStr) {
            return pairs.map(p => getRotationPairStatus(p, dateStr)).filter(Boolean);
        }

        const ROTATION_STATE_LABELS = { run: '가동', idle: '대기', bw: '백워시' };

        function describeRotationStatus(st) {
            const text = Object.keys(st.states).sort().map(u => `${st.name} ${u} ${ROTATION_STATE_LABELS[st.states[u]]}`).join(' · ');
            return st.conflict ? `${text} (같은 날 겹침)` : text;
        }

        function buildRotationStatusChips(statuses) {
            if (statuses.length === 0) return '';
            const title = statuses.map(describeRotationStatus).join('\n');
            const conflict = statuses.some(st => st.conflict);
            const chips = statuses.map(st => Object.keys(st.states).sort().map(u =>
                `<span class="rot-chip rot-${st.states[u]}">${escapeHtml(u)}</span>`).join('')).join('<span class="rot-chip-sep"></span>');
            return `<div class="rot-chips${conflict ? ' rot-conflict' : ''}" title="${escapeHtml(title)}">${conflict ? '<span class="rot-warn" aria-hidden="true">!</span>' : ''}${chips}</div>`;
        }

        function renderEventGroupOptions() {
            const list = document.getElementById('eventGroupOptions');
            if (list) list.innerHTML = getAllEventGroups().map(g => `<option value="${escapeHtml(g)}"></option>`).join('');
        }

        // 연차/휴가 등 개인 휴무 일정이 걸린 날은 근무일이 아니므로 작성 누락으로 보지 않음 (반차는 근무일)
        const LEAVE_EVENT_PATTERN = /연차|휴가|휴무|병가|경조|공가|대휴|출산|육아휴직/;

        function isNonWorkingDay(dateStr, dateObj) {
            const dayOfWeek = dateObj.getDay();
            if (dayOfWeek === 0 || dayOfWeek === 6) return true;
            if (KR_HOLIDAYS[dateStr]) return true;
            return events.some(ev => ev.title && dateStr >= ev.start && dateStr <= ev.end &&
                LEAVE_EVENT_PATTERN.test(ev.title) && !/반차/.test(ev.title));
        }

        // 처음으로 무언가 기록한 날짜 (그 이전 날짜는 앱을 쓰기 전이라 누락으로 보지 않음)
        function getFirstRecordDate() {
            let first = null;
            for (const dateStr in records) {
                if ((!first || dateStr < first) && hasAnyRecordContent(dateStr)) first = dateStr;
            }
            return first;
        }

        // 캘린더 영역을 좌우로 드래그(마우스)/스와이프(터치)하면 이전달·다음달로 이동
        function setupCalendarSwipe() {
            const calendarEl = document.querySelector('#calendar .calendar');
            if (!calendarEl || calendarEl.dataset.swipeBound) return;
            calendarEl.dataset.swipeBound = 'true';
            
            let startX = 0;
            let startY = 0;
            let dragging = false;
            
            calendarEl.addEventListener('pointerdown', (e) => {
                // 로그인 모달/회원가입 모달 등이 떠 있는 동안에는 그 위에서의 드래그가
                // 뒤에 깔린 달력의 월 이동으로 이어지면 안 되므로 무시함
                if (!editUnlocked || document.querySelector('.modal-overlay.active')) return;
                startX = e.clientX;
                startY = e.clientY;
                dragging = true;
            });

            calendarEl.addEventListener('pointerup', (e) => {
                if (!dragging) return;
                dragging = false;
                if (!editUnlocked || document.querySelector('.modal-overlay.active')) return;
                
                const dx = e.clientX - startX;
                const dy = e.clientY - startY;
                
                // 가로로 충분히 움직였고, 세로 움직임보다 가로 움직임이 뚜렷할 때만 스와이프로 인식
                if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
                    // 스와이프 직후 이어지는 클릭이 날짜 선택으로 잘못 이어지지 않도록 한 번만 차단
                    suppressDragClick(calendarEl);
                    
                    if (dx > 0) {
                        previousMonth();
                    } else {
                        nextMonth();
                    }
                }
            });
            
            calendarEl.addEventListener('pointercancel', () => {
                dragging = false;
            });
        }

        // ===== 캘린더 일정 드래그앤드롭으로 날짜 옮기기 =====
        // 네이티브 HTML5 드래그앤드롭은 터치 기기에서 동작하지 않아서, 조직도 카드 배정과 같은 방식으로
        // Pointer Events(마우스/터치 공용)로 직접 구현함 - 일정 칩을 따라다니는 고스트를 그려서 옮기고,
        // 손을 뗀 지점 아래에 있는 날짜 칸을 elementFromPoint로 찾아 그 날짜로 이동시킴
        let eventDragState = null; // { eventId, originEl, originDate, pointerId, startX, startY, moved, ghostEl }

        // 같은 날짜 칸 안의 일정 순서: 사용자가 드래그로 정한 순서(ev.dayOrder[날짜])가 있는 일정이 먼저,
        // 나머지(순서를 정한 적 없는 일정·새로 추가한 일정)는 그 뒤에 예전처럼 시작일 순으로 놓음.
        // dayOrder가 없거나 형식이 이상한 예전 데이터는 시작일 순으로 동작함
        function getEventDayOrder(ev, dateStr) {
            const map = ev.dayOrder;
            if (!map || typeof map !== 'object') return null;
            const v = map[dateStr];
            return Number.isFinite(v) ? v : null;
        }

        function compareEventsInDay(dateStr) {
            return (a, b) => {
                const oa = getEventDayOrder(a, dateStr), ob = getEventDayOrder(b, dateStr);
                if (oa !== null && ob !== null) return oa - ob;
                if (oa !== null) return -1;
                if (ob !== null) return 1;
                return a.start.localeCompare(b.start);
            };
        }

        function clearEventReorderMarks() {
            document.querySelectorAll('.day-plan-item.drop-before, .day-plan-item.drop-after')
                .forEach(el => el.classList.remove('drop-before', 'drop-after'));
        }

        // 드래그 중인 일정이 원래 칸 안에서 몇 번째 자리(보이는 일정들 사이, 끌고 있는 일정 제외)에 들어갈지 계산.
        // 표시용으로 그 자리 앞/뒤 일정에 줄 표시 클래스를 붙이고, 들어갈 위치(0부터)를 돌려줌
        function getEventReorderIndex(dayEl, clientY, draggedId) {
            const pills = Array.from(dayEl.querySelectorAll('.day-plan-item[data-event-id]'))
                .filter(el => el.dataset.eventId !== draggedId);
            let index = pills.length;
            for (let i = 0; i < pills.length; i++) {
                const r = pills[i].getBoundingClientRect();
                if (clientY < r.top + r.height / 2) { index = i; break; }
            }
            return { index, pills };
        }
        const EVENT_DRAG_MOVE_THRESHOLD = 6; // 이보다 적게 움직이면 그냥 클릭(일정 수정)으로 취급

        function eventPillPointerDown(e, eventId) {
            if (e.button !== undefined && e.button !== 0) return; // 마우스면 왼쪽 버튼만
            if (!editUnlocked || document.querySelector('.modal-overlay.active')) return;
            eventDragState = {
                eventId,
                originEl: e.currentTarget,
                originDate: e.currentTarget.closest('.day[data-date]')?.dataset.date || null,
                pointerId: e.pointerId,
                startX: e.clientX,
                startY: e.clientY,
                moved: false,
                ghostEl: null
            };
            document.addEventListener('pointermove', eventPillPointerMove);
            document.addEventListener('pointerup', eventPillPointerUp);
            document.addEventListener('pointercancel', eventPillPointerUp);
        }

        function eventPillPointerMove(e) {
            if (!eventDragState) return;
            const dx = e.clientX - eventDragState.startX;
            const dy = e.clientY - eventDragState.startY;

            if (!eventDragState.moved) {
                if (Math.hypot(dx, dy) < EVENT_DRAG_MOVE_THRESHOLD) return;
                eventDragState.moved = true;
                eventDragState.originEl.classList.add('dragging');

                const rect = eventDragState.originEl.getBoundingClientRect();
                const ghost = eventDragState.originEl.cloneNode(true);
                ghost.className = 'day-plan-item day-plan-item-ghost';
                ghost.style.setProperty('--ev', eventDragState.originEl.style.getPropertyValue('--ev'));
                ghost.style.width = rect.width + 'px';
                document.body.appendChild(ghost);
                eventDragState.ghostEl = ghost;
            }

            e.preventDefault(); // 드래그 중 터치 스크롤/텍스트 선택 방지
            eventDragState.ghostEl.style.left = e.clientX + 'px';
            eventDragState.ghostEl.style.top = e.clientY + 'px';

            document.querySelectorAll('.day.drag-over').forEach(el => el.classList.remove('drag-over'));
            clearEventReorderMarks();
            eventDragState.ghostEl.style.display = 'none'; // elementFromPoint가 고스트 자신을 집지 않도록 잠깐 숨김
            const under = document.elementFromPoint(e.clientX, e.clientY);
            eventDragState.ghostEl.style.display = '';
            const dayEl = under && under.closest('.day[data-date]');
            if (!dayEl) return;
            if (dayEl.dataset.date === eventDragState.originDate) {
                // 같은 칸: 날짜 이동 대신 순서 변경이므로 칸 강조 없이 들어갈 자리에 줄만 표시
                const { index, pills } = getEventReorderIndex(dayEl, e.clientY, eventDragState.eventId);
                if (index < pills.length) pills[index].classList.add('drop-before');
                else if (pills.length) pills[pills.length - 1].classList.add('drop-after');
            } else {
                dayEl.classList.add('drag-over');
            }
        }

        function eventPillPointerUp(e) {
            if (!eventDragState) return;
            document.removeEventListener('pointermove', eventPillPointerMove);
            document.removeEventListener('pointerup', eventPillPointerUp);
            document.removeEventListener('pointercancel', eventPillPointerUp);

            const state = eventDragState;
            eventDragState = null;

            state.originEl.classList.remove('dragging');
            if (state.ghostEl) state.ghostEl.remove();
            document.querySelectorAll('.day.drag-over').forEach(el => el.classList.remove('drag-over'));
            clearEventReorderMarks();

            if (!state.moved) return; // 움직임 없이 눌렀다 뗀 경우(클릭)는 기존 onclick이 일정 수정 모달을 열도록 둠

            // 전화 수신·시스템 제스처 등으로 터치가 취소된 경우는 '놓기'가 아니므로 옮기지 않음(뒤따르는 click도 없음)
            if (e.type === 'pointercancel') return;

            // 실제로 드래그한 경우엔 뒤이어 발생하는 click이 일정 수정 모달을 열지 않도록 한 번 막음.
            // moveEventToDate가 캘린더를 다시 그려서 원래 눌렀던 요소(state.originEl)가 사라져버릴 수
            // 있으므로, 재렌더링에도 그대로 남아있는 document에 걸어둠
            suppressDragClick(document);

            const under = document.elementFromPoint(e.clientX, e.clientY);
            const dayEl = under && under.closest('.day[data-date]');
            if (!dayEl) return;

            if (dayEl.dataset.date === state.originDate) {
                const { index } = getEventReorderIndex(dayEl, e.clientY, state.eventId);
                reorderEventInDay(state.eventId, state.originDate, index);
                return;
            }
            moveEventToDate(state.eventId, dayEl.dataset.date);
        }

        // 같은 날짜 칸 안에서 일정 순서를 바꿈. index는 끌고 있는 일정을 뺀 나머지 일정들 사이의 자리(0부터).
        // 칸에 보이는 일정(앞 5개)은 정렬 목록의 맨 앞이므로, 숨겨진(+N개) 일정은 그대로 뒤에 남음.
        // 그 날짜의 모든 일정에 dayOrder[날짜]를 다시 매겨서 정렬이 항상 일관되게 함
        function reorderEventInDay(eventId, dateStr, index) {
            const dayList = events.filter(isEventGroupVisible)
                .filter(ev => dateStr >= ev.start && dateStr <= ev.end)
                .sort(compareEventsInDay(dateStr));
            const moving = dayList.find(ev => ev.id === eventId);
            if (!moving) return;
            const rest = dayList.filter(ev => ev !== moving);
            rest.splice(Math.max(0, Math.min(index, rest.length)), 0, moving);
            if (rest.every((ev, i) => ev === dayList[i])) return; // 제자리에 놓음

            rest.forEach((ev, i) => {
                if (!ev.dayOrder || typeof ev.dayOrder !== 'object' || Array.isArray(ev.dayOrder)) ev.dayOrder = {};
                ev.dayOrder[dateStr] = i;
            });

            saveEventsToStorage();
            renderCalendar();
            if (selectedDate) renderRecordForm();
            showStatus('일정 순서를 바꿨습니다', 'success');
        }

        // 일정을 다른 날짜로 옮김. 여러 날짜에 걸친 일정은 그 기간(며칠짜리인지)을 그대로 유지함
        function moveEventToDate(eventId, newStartDateStr) {
            const ev = events.find(e => e.id === eventId);
            if (!ev || ev.start === newStartDateStr) return;

            const durationDays = daysBetweenDateStrs(ev.start, ev.end);
            ev.start = newStartDateStr;
            ev.end = addDaysToDateStr(newStartDateStr, durationDays);
            delete ev.dayOrder; // 날짜가 바뀌었으니 예전 날짜들에서 정한 순서는 더 이상 의미 없음(새 칸에선 맨 아래에 붙음)

            saveEventsToStorage();
            renderCalendar();
            if (selectedDate) renderRecordForm();
            showStatus('일정 날짜를 옮겼습니다', 'success');
        }

        // 오늘 기준으로 아직 끝나지 않은 예정 작업들을 D-day와 함께 가로 스크롤 카드로 표시.
        // 기본값은 자동 규칙(30일 이내는 펼침/이후는 접힘)을 따르고, 사용자가 카드를 눌러
        // 그 규칙을 뒤집으면(이하 "flip") 그 뒤집힌 상태가 저장되어 창을 닫았다 열어도 유지됨
        const UPCOMING_AUTO_EXPAND_DAYS = 30;
        let collapsedUpcomingCardIds = new Set(); // 자동 규칙의 기본값을 사용자가 뒤집어둔(flip) 예정작업 id 목록
        let highlightedEventRange = null; // { start, end } - 다가오는 일정 카드 클릭 시 캘린더에서 강조할 기간

        // 오늘로부터 30일 이내(이미 시작해 진행 중인 경우 포함)면 기본적으로 펼쳐서 보여줌
        function isUpcomingCardNearByDefault(ev, todayStr) {
            if (ev.start <= todayStr) return true;
            return daysBetweenDateStrs(todayStr, ev.start) <= UPCOMING_AUTO_EXPAND_DAYS;
        }

        function isUpcomingCardCollapsed(ev, todayStr) {
            const defaultCollapsed = !isUpcomingCardNearByDefault(ev, todayStr);
            const flipped = collapsedUpcomingCardIds.has(ev.id);
            return flipped ? !defaultCollapsed : defaultCollapsed;
        }

        function renderUpcomingWidget() {
            const widget = document.getElementById('upcomingWidget');
            const toggleBtn = document.getElementById('upcomingToggleBtn');
            if (!widget) return;

            const isVisible = localStorage.getItem('upcomingWidgetVisible') !== 'false';

            if (toggleBtn) toggleBtn.textContent = isVisible ? '숨기기' : '보이기';

            if (!isVisible) {
                widget.style.display = 'none';
                updateUpcomingOverflow();
                return;
            }
            widget.style.display = 'flex';
            requestAnimationFrame(updateUpcomingOverflow);

            const todayStr = formatDate(new Date());

            const upcomingAll = events
                .filter(ev => ev.end >= todayStr && isEventGroupVisible(ev))
                .sort((a, b) => a.start.localeCompare(b.start));

            // 반복 등록된 일정(같은 repeatGroupId)은 여러 회차가 한꺼번에 다가올 수 있는데,
            // 그걸 전부 카드로 나열하면 목록이 반복분으로 도배되므로 가장 가까운 회차 하나만 대표로 표시함
            const seenRepeatGroups = new Set();
            const upcoming = [];
            for (const ev of upcomingAll) {
                if (ev.repeatGroupId) {
                    if (seenRepeatGroups.has(ev.repeatGroupId)) continue;
                    seenRepeatGroups.add(ev.repeatGroupId);
                }
                upcoming.push(ev);
                if (upcoming.length >= 10) break;
            }

            if (upcoming.length === 0) {
                widget.innerHTML = '<div class="upcoming-empty">' + emptyStateHtml('calendar-days', '다가오는 일정이 없습니다', '정비·당직·연차 같은 일정을 등록하면 여기에 남은 날짜와 함께 보입니다.', { label: '일정 추가', icon: 'plus', onclick: 'openEventModal(null, formatDate(new Date()))' }) + '</div>';
                return;
            }

            widget.innerHTML = upcoming.map(ev => {
                const ddayInfo = calcDDay(todayStr, ev.start, ev.end);
                const repeatLabel = ev.repeatGroupId ? ' (반복)' : '';

                // 접힌 카드는 색상 막대만 표시, 클릭하면 다시 펼쳐짐 (툴팁으로 제목/D-day 확인 가능)
                if (isUpcomingCardCollapsed(ev, todayStr)) {
                    return `
                        <div class="upcoming-card-mini" data-ev-id="${escapeHtml(String(ev.id))}" style="--ev:${ev.color}" onclick="toggleUpcomingCardCollapse('${ev.id}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();toggleUpcomingCardCollapse('${ev.id}')}" role="button" tabindex="0" title="${escapeHtml(ev.title)}${repeatLabel} (${ddayInfo})" aria-label="${escapeHtml(ev.title)}${repeatLabel} (${ddayInfo}) 펼치기"></div>
                    `;
                }

                const dateLabel = ev.start === ev.end
                    ? formatDateLabelShort(ev.start)
                    : `${formatDateLabelShort(ev.start)} ~ ${formatDateLabelShort(ev.end)}`;

                return `
                    <div class="upcoming-card" data-ev-id="${escapeHtml(String(ev.id))}" style="--ev:${ev.color}" onclick="jumpToUpcomingDate('${ev.start}','${ev.end}')">
                        <button class="upcoming-card-collapse-btn" onclick="event.stopPropagation(); toggleUpcomingCardCollapse('${ev.id}')" title="작게 접기" aria-label="작게 접기">−</button>
                        ${ev.repeatGroupId ? '<div class="upcoming-card-repeat-badge">(반복)</div>' : ''}
                        <span class="upcoming-card-dday">${ddayInfo}</span>
                        <div class="upcoming-card-title" role="button" tabindex="0" data-key-click title="${escapeHtml(ev.title)}${repeatLabel} · ${dateLabel}"><span class="upcoming-card-title-text">${escapeHtml(ev.title)}</span></div>
                        <div class="upcoming-card-date">${dateLabel}</div>
                    </div>
                `;
            }).join('');
        }

        // PC(1101px 이상)에서는 다가오는 일정을 한 줄만 보여주고, 넘친 개수를 '+N' 버튼에 표시함
        const upcomingOneLineQuery = window.matchMedia('(min-width: 1101px)');

        function updateUpcomingOverflow() {
            const widget = document.getElementById('upcomingWidget');
            const btn = document.getElementById('upcomingMoreBtn');
            if (!widget || !btn) return;
            const expanded = widget.classList.contains('is-expanded');
            const countHidden = () => {
                const items = Array.from(widget.querySelectorAll('[data-ev-id]'));
                return items.filter(el => el.offsetTop >= items[0].offsetTop + items[0].offsetHeight).length;
            };
            btn.hidden = true;
            if (!upcomingOneLineQuery.matches || widget.offsetWidth === 0 || countHidden() === 0) return;
            btn.hidden = false; // 버튼 자리만큼 줄이 좁아지므로 보이게 한 뒤 다시 셈
            btn.textContent = expanded ? '접기' : `+${countHidden()}`;
            btn.setAttribute('aria-expanded', String(expanded));
            btn.setAttribute('aria-label', expanded ? '다가오는 일정 한 줄로 접기' : `다가오는 일정 ${countHidden()}건 더 보기`);
        }

        function toggleUpcomingExpanded() {
            document.getElementById('upcomingWidget').classList.toggle('is-expanded');
            updateUpcomingOverflow();
        }

        new ResizeObserver(updateUpcomingOverflow).observe(document.getElementById('upcomingBar'));

        // 다가오는 일정 카드를 클릭하면 예정 작업 수정창을 열지 않고, 그 날짜로 이동하면서
        // 예정 작업이 걸쳐 있는 전체 기간을 캘린더에서 강조 표시함
        function jumpToUpcomingDate(startStr, endStr) {
            highlightedEventRange = { start: startStr, end: endStr || startStr };

            const d = new Date(startStr);
            currentDate = new Date(d.getFullYear(), d.getMonth(), 1);
            renderCalendar();
            selectDate(startStr, true); // true = 지금 설정한 기간 강조를 유지한 채로 날짜만 선택
        }

        function toggleUpcomingCardCollapse(eventId) {
            if (!checkEditPermission()) return;
            if (collapsedUpcomingCardIds.has(eventId)) collapsedUpcomingCardIds.delete(eventId);
            else collapsedUpcomingCardIds.add(eventId);
            saveCollapsedUpcomingCardsToStorage();
            renderUpcomingWidget();
            // 접고 펼친 그 카드만 살짝 나타나게 해서 무엇이 바뀌었는지 보여줌
            const changed = Array.from(document.querySelectorAll('#upcomingWidget [data-ev-id]')).find(el => el.dataset.evId === String(eventId));
            playMotion(changed, 'motion-pop-in');
        }
        
        function toggleUpcomingWidget() {
            if (!checkEditPermission()) return;
            const isVisible = localStorage.getItem('upcomingWidgetVisible') !== 'false';
            safeSetItem('upcomingWidgetVisible', (!isVisible).toString());
            renderUpcomingWidget();
        }
        
        // D-Day 문자열 계산: 시작 전이면 D-n, 기간 중이면 D-DAY(진행중이면 남은 종료일 기준 D-n도 함께)
        function calcDDay(todayStr, startStr, endStr) {
            const oneDay = 24 * 60 * 60 * 1000;
            const today = new Date(todayStr);
            const start = new Date(startStr);
            const end = new Date(endStr);
            
            if (todayStr < startStr) {
                const diff = Math.round((start - today) / oneDay);
                return `D-${diff}`;
            }
            if (todayStr > endStr) {
                return '종료';
            }
            // 오늘이 기간 안에 포함된 경우
            if (startStr === endStr || todayStr === startStr) {
                return 'D-DAY';
            }
            // 여러 날짜에 걸친 일정이 이미 시작된 경우: 종료일까지 며칠 남았는지 표시
            const diffToEnd = Math.round((end - today) / oneDay);
            return diffToEnd === 0 ? 'D-DAY' : `종료 D-${diffToEnd}`;
        }
        
        function formatDateLabelShort(dateStr) {
            const d = new Date(dateStr);
            return `${d.getMonth() + 1}/${d.getDate()}`;
        }
        
        // 그 날짜에 어떤 카테고리를 기록했는지 캘린더 칸에 작은 색상 점으로 표시.
        // 체크(✓) 하나만 있을 때는 "뭔가 썼다"만 알 수 있었는데, 이제 어느 카테고리가 비었는지도 한눈에 보임
        function buildRecordDots(dateStr) {
            const rec = records[dateStr];
            if (!rec) return '';
            
            return categories
                .filter(c => rec[c] && rec[c].trim() !== '')
                .map(c => `<span class="record-dot" style="background:${categoryColors[c] || '#667eea'}" title="${escapeHtml(c)}"></span>`)
                .join('');
        }
        
        
        // ===== 날짜 선택 & 활동기록 =====
        function selectDate(dateStr, keepRangeHighlight) {
            // 다른 날짜로 넘어가기 전에 지금까지 입력한 내용 자동 저장
            if (selectedDate && selectedDate !== dateStr) {
                captureCurrentFormToRecords();
            }
            
            // 일반적인 날짜 클릭(다가오는 일정 카드를 통한 이동이 아닌 경우)에는
            // 이전에 남아있을 수 있는 기간 강조 표시를 지움
            if (!keepRangeHighlight) highlightedEventRange = null;
            
            // PC에서는 기록칸 안에서 스크롤되므로, 다른 날짜를 열면 맨 위부터 보이게 함
            if (selectedDate !== dateStr) document.getElementById('recordContent').scrollTop = 0;
            selectedDate = dateStr;
            calendarKeyDate = null;
            const date = new Date(dateStr);
            const options = { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' };
            document.getElementById('selectedDate').textContent = date.toLocaleDateString('ko-KR', options);
            
            renderCalendar();
            renderRecordForm();
        }
        
        // 워드의 자동 번호 매기기처럼, 텍스트 안의 "숫자. " 로 시작하는 줄들을 등장 순서대로 1부터 다시 매김.
        // 앞의 줄이 지워지면 뒤의 줄들이 자동으로 번호가 당겨지고, 커서 위치는 최대한 그대로 유지함
        function renumberListLines(textarea) {
            const value = textarea.value;
            const cursorPos = textarea.selectionStart;
            const lines = value.split('\n');

            // 커서가 몇 번째 줄의 몇 번째 칸에 있는지 계산
            let pos = 0;
            let cursorLine = lines.length - 1;
            let cursorCol = lines[lines.length - 1].length;
            for (let i = 0; i < lines.length; i++) {
                const lineLen = lines[i].length;
                if (cursorPos <= pos + lineLen) {
                    cursorLine = i;
                    cursorCol = cursorPos - pos;
                    break;
                }
                pos += lineLen + 1;
            }

            let expected = 1;
            let changed = false;
            let newCursorCol = cursorCol;

            const newLines = lines.map((line, i) => {
                const m = line.match(/^(\d+)(\.\s?)(.*)$/);
                if (!m) return line;

                const oldPrefixLen = m[1].length + m[2].length;
                const newPrefix = expected + '. ';
                expected++;

                if (i === cursorLine) {
                    newCursorCol = cursorCol <= oldPrefixLen
                        ? newPrefix.length
                        : cursorCol - oldPrefixLen + newPrefix.length;
                }

                if (newPrefix === m[1] + m[2]) return line;
                changed = true;
                return newPrefix + m[3];
            });

            if (!changed) return;

            textarea.value = newLines.join('\n');

            let newPos = 0;
            for (let i = 0; i < cursorLine; i++) newPos += newLines[i].length + 1;
            newPos += newCursorCol;
            textarea.selectionStart = textarea.selectionEnd = newPos;
        }

        // 현재 화면에 입력된 내용을 records에 반영 (날짜 이동/저장 공용)
        function captureCurrentFormToRecords() {
            if (!selectedDate) return false;
            if (!records[selectedDate]) records[selectedDate] = {};
            
            let changed = false;
            for (const category of categories) {
                const textarea = document.getElementById(`category-${category}`);
                // textarea가 없는 경우(그 날짜에서 숨겨둔 카테고리)는 건드리지 않음.
                // 예전에는 이때 값이 빈 문자열로 덮어써져서, 카테고리를 숨기면 그 안에 적어둔 내용이
                // 영구적으로 사라지는 버그가 있었음
                if (!textarea) continue;
                
                delete textarea.dataset.dirty;
                const val = normalizeRecordInput(textarea.value);
                // 한 번도 안 쓴 빈 칸(값 없음)과 빈 문자열은 같은 것으로 봄
                if ((records[selectedDate][category] || '') !== val) {
                    pushRecordRevision(selectedDate, category, records[selectedDate][category]); // 덮어쓰기 전 내용 보관 (편집 세션당 1회)
                    records[selectedDate][category] = val;
                    changed = true;
                }
            }
            
            if (changed) saveRecordsToStorage();
            updateRecordSaveBadge();
            return changed;
        }

        // 빈 칸을 누를 때 자동으로 들어가는 "1. "만 있는 값은 쓴 내용으로 보지 않음
        function normalizeRecordInput(value) {
            const val = value.trim();
            return /^\d+\.$/.test(val) ? '' : val;
        }

        function discardRecordInputDrafts() {
            document.querySelectorAll('.category-record textarea[data-dirty]').forEach(ta => { delete ta.dataset.dirty; });
        }

        // 폼을 다시 그리기 직전: 자동저장(0.8초)을 기다리던 칸만, 그 칸이 그려졌던 날짜로 확정함.
        // 모든 칸을 확정하면 방금 다른 화면에서 고친 기록(검색 결과 수정·이력 되돌리기 등)을 옛 화면 값으로 덮게 됨
        function commitDirtyRecordInputs() {
            let changed = false;
            document.querySelectorAll('.category-record textarea[data-dirty]').forEach(ta => {
                delete ta.dataset.dirty;
                const { date, category } = ta.dataset;
                if (!date || !(categories.includes(category) || archivedCategories.includes(category))) return; // 삭제된 카테고리
                if (!records[date]) records[date] = {};
                const val = normalizeRecordInput(ta.value);
                if ((records[date][category] || '') === val) return;
                pushRecordRevision(date, category, records[date][category]);
                records[date][category] = val;
                changed = true;
            });
            if (changed) saveRecordsToStorage();
        }

        // ---- 저장 버튼 옆 상태 배지 ----
        let recordEditedInSession = false;
        function hasUnsyncedRecords() {
            if (!lastSyncedSnapshot) return recordEditedInSession;
            return diffSyncStates({ records: lastSyncedSnapshot.records }, { records }).count > 0;
        }
        function updateRecordSaveBadge() {
            const badge = document.getElementById('recordSaveBadge');
            if (!badge) return;
            let state = '';
            if (currentEmployeeId && editUnlocked) {
                const typing = Array.from(document.querySelectorAll('.category-record textarea[data-dirty]')).some(ta =>
                    normalizeRecordInput(ta.value) !== (((records[ta.dataset.date] || {})[ta.dataset.category]) || '').trim());
                const syncEl = document.getElementById('syncStatus');
                if (recordsHeld) state = 'held';
                else if (typing) state = 'dirty';
                else if (hasUnsyncedRecords()) {
                    if (syncEl.classList.contains('syncing')) state = 'saving';
                    else state = lastSyncFailed ? 'error' : 'dirty';
                } else if (recordEditedInSession) state = 'saved';
            }
            const text = { dirty: '미저장', saving: '저장 중', saved: '저장됨', error: '저장 실패', held: '저장 보류' }[state] || '';
            if (badge.textContent !== text) badge.textContent = text;
            badge.dataset.state = state;
        }
        
        // 활동기록 카테고리 박스 하단에 표시할 이미지 썸네일 하나를 만듦 (클릭하면 확대, 모서리
        // 드래그로 크기조절, ✕로 삭제). imageObj는 categoryImages[date][category] 배열의 원소 참조를
        // 그대로 들고 있다가 크기조절/삭제 시 그 배열을 직접 찾아 갱신함
        function createCategoryImageThumb(date, category, imageObj) {
            const wrap = document.createElement('div');
            wrap.className = 'category-image-thumb';

            const img = document.createElement('img');
            img.src = imageObj.url;
            img.alt = '첨부 이미지';
            img.style.width = (imageObj.width || 160) + 'px';
            img.style.height = (imageObj.height || 120) + 'px';
            img.addEventListener('click', () => openImageLightbox(imageObj.url));
            observeImageResize(img, () => {
                imageObj.width = img.offsetWidth;
                imageObj.height = img.offsetHeight;
                saveCategoryImagesToStorage();
            });

            const removeBtn = document.createElement('button');
            removeBtn.type = 'button';
            removeBtn.className = 'category-image-remove';
            removeBtn.title = '이미지 삭제';
            removeBtn.setAttribute('aria-label', '이미지 삭제');
            removeBtn.innerHTML = icon('x', 'ui-icon-em');
            removeBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (!checkEditPermission()) return;
                const list = categoryImages[date] && categoryImages[date][category];
                if (list) {
                    const i = list.indexOf(imageObj);
                    if (i !== -1) list.splice(i, 1);
                    saveCategoryImagesToStorage();
                }
                wrap.remove();
            });

            wrap.appendChild(img);
            wrap.appendChild(removeBtn);
            return wrap;
        }

        // 활동기록 카테고리 박스(textarea)에 이미지를 붙여넣으면 텍스트로 넣지 않고 그 박스의
        // 이미지 갤러리에 첨부함
        async function handleCategoryImagePaste(e, textarea) {
            const file = extractPastedImageFile(e);
            if (!file) return;
            e.preventDefault();
            if (!checkEditPermission()) return;

            const date = selectedDate;
            const category = textarea.dataset.category;
            if (!date || !category) return;

            const box = textarea.closest('.category-record');
            const gallery = box ? box.querySelector('.category-images') : null;

            const placeholder = document.createElement('div');
            placeholder.className = 'category-image-thumb category-image-uploading';
            placeholder.textContent = '업로드 중...';
            if (gallery) gallery.appendChild(placeholder);

            try {
                const { dataUrl, width, height } = await resizeImageFileToDataUrl(file, 1600, 0.82);
                const result = await uploadImageToDrive(dataUrl);
                const initialWidth = Math.min(width || 160, 200);
                const ratio = (width && height) ? height / width : 0.75;
                const imageObj = { url: result.url, fileId: result.fileId, width: initialWidth, height: Math.round(initialWidth * ratio) };

                if (!categoryImages[date]) categoryImages[date] = {};
                if (!categoryImages[date][category]) categoryImages[date][category] = [];
                categoryImages[date][category].push(imageObj);
                saveCategoryImagesToStorage();

                placeholder.remove();
                if (gallery) gallery.appendChild(createCategoryImageThumb(date, category, imageObj));
            } catch (err) {
                console.error('활동기록 이미지 업로드 실패:', err);
                placeholder.textContent = '업로드 실패';
                setTimeout(() => placeholder.remove(), 2500);
            }
        }

        function renderRecordForm() {
            const container = document.getElementById('recordContent');
            commitDirtyRecordInputs();
            
            if (!selectedDate) {
                container.innerHTML = '<div style="text-align: center; color: var(--color-text-tertiary); padding: 20px;">날짜를 선택해주세요</div>';
                return;
            }
            
            if (!records[selectedDate]) records[selectedDate] = {};
            
            let html = '';
            
            // 해당 날짜의 예정 작업 미리보기
            const dayEvents = events.filter(ev => selectedDate >= ev.start && selectedDate <= ev.end);
            const dayRotation = isRotationStatusEnabled() ? getRotationStatusesForDate(collectRotationPairs(), selectedDate) : [];
            if (dayRotation.length > 0) {
                html += `<div class="rot-day-status${dayRotation.some(st => st.conflict) ? ' rot-conflict' : ''}">${icon('repeat', 'ui-icon-em label-icon')}${dayRotation.map(st => escapeHtml(describeRotationStatus(st))).join('<br>')}</div>`;
            }
            if (dayEvents.length > 0) {
                html += '<div class="day-events-preview"><h4>이 날의 일정</h4>';
                for (const ev of dayEvents) {
                    html += `
                        <div class="preview-event-item" role="button" tabindex="0" data-key-click style="--ev:${ev.color}" onclick="openEventModal('${ev.id}')">
                            <span class="preview-event-title">${escapeHtml(ev.title)}</span>
                            <span class="edit-hint" aria-hidden="true">${typeof icon === 'function' ? icon('pencil') : '수정'}</span>
                        </div>
                    `;
                }
                html += '</div>';
            }
            
            // 카테고리별 활동 기록 (이 날짜만의 순서 적용).
            // 접힌 카테고리는 세로 카드로 그리지 않고, 펼쳐진 카테고리들과 분리해서 하단에 배지 그리드로 모아 보여줌.
            // 예전 "이 날짜에서 숨기기" 기능은 접기/펼치기와 겹쳐서 없앴음. 그때 저장된 hiddenCategoriesByDate
            // 데이터는 지우지 않고 남겨두지만, 화면에는 더 이상 적용하지 않음
            const visibleCategories = getCategoryOrderForDate(selectedDate);

            let expandedHtml = '';
            let collapsedChipsHtml = '';

            for (const category of visibleCategories) {
                const content = records[selectedDate][category] || '';
                const color = categoryColors[category] || '#667eea';
                const isCollapsed = isCategoryCollapsed(selectedDate, category);
                const categoryHtml = escapeHtml(category);
                const categoryArg = escapeForOnclickArg(category);

                if (isCollapsed) {
                    collapsedChipsHtml += `
                        <button type="button" class="collapsed-category-chip" data-category="${categoryHtml}" style="--chip-color:${color}" onclick="toggleCategoryCollapse('${categoryArg}')" title="클릭해서 펼치기">
                            <span class="collapsed-category-chip-dot" style="background:${color}"></span>
                            <span class="collapsed-category-chip-name">${categoryHtml}</span>
                        </button>
                    `;
                    continue;
                }

                // 이 날짜에 개별 지정된 높이가 있으면 우선, 없으면 카테고리 기본값 사용
                const dateHeight = dateCategoryBoxHeights[selectedDate] && dateCategoryBoxHeights[selectedDate][category];
                const savedHeight = dateHeight || categoryBoxHeights[category];
                const heightStyle = savedHeight ? `height:${savedHeight}px;` : '';
                expandedHtml += `
                    <div class="category-record" data-category="${categoryHtml}" style="--cat:${color};${heightStyle}">
                        <div class="category-record-header" draggable="true">
                            <span class="category-drag-handle" title="드래그해서 순서 변경">⠿</span>
                            <div class="category-name">${categoryHtml}</div>
                            <div class="category-header-actions">
                                <button class="category-collapse-btn" draggable="false" onclick="toggleCategoryCollapse('${categoryArg}')" title="접기/펼치기">▾</button>
                                ${typeof buildRecordToolButtons === 'function' ? buildRecordToolButtons(selectedDate, category, categoryArg) : ''}
                            </div>
                        </div>
                        <textarea id="category-${categoryHtml}" aria-label="${categoryHtml} 활동 내용" data-category="${categoryHtml}" data-date="${escapeHtml(selectedDate)}" placeholder="활동 내용을 입력하세요...">${escapeHtml(content)}</textarea>
                        <div class="category-images" data-category="${categoryHtml}"></div>
                    </div>
                `;
            }

            html += `<div class="expanded-categories-area">${expandedHtml}</div>`;

            // 접힌 카테고리가 하나도 없으면 영역 자체를 그리지 않아 불필요한 여백이 남지 않게 함
            if (collapsedChipsHtml) {
                html += `
                    <div class="collapsed-categories-area">
                        <div class="collapsed-categories-label">${icon('folder', 'ui-icon-em label-icon')}접어둔 카테고리</div>
                        <div class="collapsed-categories-grid">${collapsedChipsHtml}</div>
                    </div>
                `;
            }

            container.innerHTML = html;
            
            // 박스 크기 조절 시 이 날짜에 한해서만 자동 저장 (카테고리 기본값은 건드리지 않음)
            const dateForResize = selectedDate;
            container.querySelectorAll('.category-record').forEach(box => {
                const category = box.dataset.category;
                const observer = new ResizeObserver(() => {
                    if (box.classList.contains('collapsed')) return;
                    // 다른 날짜로 넘어가며 박스가 화면에서 빠질 때도 높이 0으로 한 번 호출되므로 무시함
                    if (!box.isConnected) return;
                    // offsetHeight(테두리 포함 전체 높이)를 사용해야
                    // 저장/복원 시 적용하는 style height와 기준이 일치함
                    const h = Math.round(box.offsetHeight);
                    // 사용자가 모서리를 직접 끌어 크기를 바꾼 경우(브라우저가 style.height를 넣어줌)에만 저장함.
                    // 예전에는 날짜를 열기만 해도 자동 높이가 저장돼, 열어본 날짜 수만큼 값이 끝없이 쌓이고
                    // 날짜를 누를 때마다 서버 저장까지 일어났음
                    if (h > 0 && box.style.height) {
                        if (!dateCategoryBoxHeights[dateForResize]) dateCategoryBoxHeights[dateForResize] = {};
                        if (dateCategoryBoxHeights[dateForResize][category] !== h) {
                            dateCategoryBoxHeights[dateForResize][category] = h;
                            queueCategoryHeightSave();
                        }
                    }

                    // 박스 크기가 어떤 이유로든 바뀔 때마다(수동 드래그 포함) textarea가 그 공간을 채우도록 함.
                    // mouseup 이벤트만으로는 브라우저에 따라 놓치는 경우가 있어 ResizeObserver로 이중 보강
                    fillTextareaToFitBox(box, category);
                });
                observer.observe(box);

                // 이 날짜/카테고리에 이미 붙여넣어둔 이미지가 있으면 갤러리에 그려줌
                const galleryContainer = box.querySelector('.category-images');
                if (galleryContainer) {
                    const existingImages = (categoryImages[dateForResize] && categoryImages[dateForResize][category]) || [];
                    existingImages.forEach(imageObj => {
                        galleryContainer.appendChild(createCategoryImageThumb(dateForResize, category, imageObj));
                    });
                }

                // 날짜를 열었을 때 내용에 딱 맞게 박스 크기를 맞춤 (접힌 카테고리는 건너뜀)
                autoGrowCategoryBox(category);
                
                // 우측 하단을 드래그해서 박스를 손으로 크게 늘렸을 때, 그 남는 공간만큼 textarea도 같이 채워줌
                box.addEventListener('mouseup', () => {
                    fillTextareaToFitBox(box, category);
                });
                
                setupCategoryDragAndDrop(box);
            });
            
            // 활동 내용 입력 중에도 자동으로 임시 저장 + 박스 높이 자동 조절 (다른 날짜/새로고침 대비).
            // 예전엔 로컬 저장까지만 하고 서버 동기화는 "저장하기" 버튼을 눌러야만 나갔는데, 메모장 탭처럼
            // 서버로도 자동 동기화되게 해서 저장하기를 깜빡 잊고 나가도 내용이 남게 함
            container.querySelectorAll('.category-record textarea').forEach(textarea => {
                textarea.addEventListener('input', () => {
                    // 워드 자동 번호 매기기처럼, 줄이 추가/삭제될 때마다 번호를 항상 1부터 순서대로 다시 매김
                    renumberListLines(textarea);
                    textarea.dataset.dirty = '1';
                    if (normalizeRecordInput(textarea.value)) recordEditedInSession = true;
                    updateRecordSaveBadge();

                    clearTimeout(recordAutosaveTimeout);
                    recordAutosaveTimeout = setTimeout(() => {
                        if (captureCurrentFormToRecords()) queueSync();
                    }, 800);

                    autoGrowCategoryBox(textarea.dataset.category || textarea.id.replace('category-', ''));
                });

                // 활동 내용에 이미지를 붙여넣으면(스크린샷 등) 텍스트로는 들어가지 않고,
                // 박스 하단의 이미지 갤러리에 첨부됨
                textarea.addEventListener('paste', (e) => handleCategoryImagePaste(e, textarea));

                // 빈 박스를 처음 클릭했을 때 "1. " 자동 생성
                textarea.addEventListener('focus', () => {
                    if (textarea.value === '') {
                        textarea.value = '1. ';
                        textarea.selectionStart = textarea.selectionEnd = textarea.value.length;
                        textarea.dispatchEvent(new Event('input', { bubbles: true }));
                    }
                });

                // 포커스 때 자동 생성됐던 "1. "에 아무 내용도 입력하지 않고 다른 곳을 클릭하면,
                // 빈 박스였던 것처럼 다시 비워줌 (내용 없이 번호만 저장되는 것을 방지)
                textarea.addEventListener('blur', () => {
                    if (/^\d+\.\s?$/.test(textarea.value)) {
                        textarea.value = '';
                        textarea.dispatchEvent(new Event('input', { bubbles: true }));
                    }
                });

                textarea.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') {
                        // Enter 입력 시 다음 번호를 이어서 자동 생성 (번호만 있는 빈 줄에서 Enter를 누르면 번호 매기기 종료)
                        const value = textarea.value;
                        const cursorPos = textarea.selectionStart;
                        const beforeCursor = value.substring(0, cursorPos);
                        const lineStart = beforeCursor.lastIndexOf('\n') + 1;
                        const currentLine = beforeCursor.substring(lineStart);

                        const match = currentLine.match(/^(\d+)\.\s?(.*)$/);
                        if (!match) return; // 번호로 시작하는 줄이 아니면 기본 동작(그냥 줄바꿈) 그대로 둠

                        e.preventDefault();

                        const num = parseInt(match[1], 10);
                        const restOfLine = match[2];

                        if (restOfLine.trim() === '') {
                            // 번호만 있고 내용이 없는 줄에서 Enter → 번호 매기기를 멈추고 그냥 줄바꿈
                            textarea.value = value.substring(0, lineStart) + value.substring(cursorPos);
                            textarea.selectionStart = textarea.selectionEnd = lineStart;
                        } else {
                            const insertText = '\n' + (num + 1) + '. ';
                            textarea.value = value.substring(0, cursorPos) + insertText + value.substring(cursorPos);
                            textarea.selectionStart = textarea.selectionEnd = cursorPos + insertText.length;
                        }

                        textarea.dispatchEvent(new Event('input', { bubbles: true }));
                    } else if (e.key === 'Backspace' && textarea.selectionStart === textarea.selectionEnd) {
                        // 커서가 "숫자. " 번호 바로 뒤에 있을 때 Backspace를 누르면, 번호 전체를 한 번에 지움
                        // (워드에서 자동 번호 매기기를 지울 때와 동일한 동작)
                        const value = textarea.value;
                        const cursorPos = textarea.selectionStart;
                        const beforeCursor = value.substring(0, cursorPos);
                        const lineStart = beforeCursor.lastIndexOf('\n') + 1;
                        const prefix = value.substring(lineStart, cursorPos);

                        if (!/^\d+\.\s?$/.test(prefix)) return;

                        e.preventDefault();
                        textarea.value = value.substring(0, lineStart) + value.substring(cursorPos);
                        textarea.selectionStart = textarea.selectionEnd = lineStart;
                        textarea.dispatchEvent(new Event('input', { bubbles: true }));
                    }
                });
            });
            
            // 새로 그려진 카테고리 textarea들에도 현재 편집 잠금 상태를 반영
            document.querySelectorAll('.category-record textarea').forEach(ta => {
                ta.readOnly = !editUnlocked;
            });

            updateRecordSaveBadge();
        }

        // 다른 기기 내용과 합치는 동안 폼이 두 번 다시 그려지므로, 그 전체의 앞뒤에서 커서를 기억·복원함
        function getRecordCaret() {
            const el = document.activeElement;
            if (!el || !el.matches('.category-record textarea')) return null;
            return { date: el.dataset.date, category: el.dataset.category, start: el.selectionStart, end: el.selectionEnd };
        }
        function restoreRecordCaret(caret) {
            if (!caret || caret.date !== selectedDate) return;
            const ta = document.getElementById(`category-${caret.category}`);
            if (!ta || document.activeElement === ta) return;
            ta.focus({ preventScroll: true });
            ta.setSelectionRange(caret.start, caret.end);
        }
        
        // 이 날짜에 저장된 순서가 있으면 그걸 쓰고, 없으면 기본 카테고리 순서를 씀.
        // 새로 추가된 카테고리가 저장된 순서에 없으면 맨 뒤에 자동으로 붙여줌
        function getCategoryOrderForDate(dateStr) {
            // 사용자가 직접 드래그로 순서를 바꾼 적이 있으면 그게 항상 우선
            const savedOrder = dateCategoryOrder[dateStr];
            if (savedOrder && savedOrder.length > 0) {
                const valid = savedOrder.filter(c => categories.includes(c));
                for (const c of categories) {
                    if (!valid.includes(c)) valid.push(c);
                }
                return valid;
            }
            
            // 지난 날짜(오늘 이전)는 작성된 카테고리를 위로, 안 쓴 카테고리를 아래로 자동 정렬
            const todayStr = formatDate(new Date());
            if (dateStr < todayStr) {
                const rec = records[dateStr] || {};
                const written = categories.filter(c => rec[c] && rec[c].trim() !== '');
                const empty = categories.filter(c => !(rec[c] && rec[c].trim() !== ''));
                return written.concat(empty);
            }
            
            return categories.slice();
        }
        
        // 이 카테고리가 지금 접혀야 하는지 판단 (우선순위 순서)
        // 1. 사용자가 이 날짜에서 직접 접기/펼치기 버튼을 클릭한 적이 있으면 그 선택이 항상 최우선
        // 2. (최우선 규칙) 지난 날짜인데 그 카테고리에 작성된 내용이 없으면 무조건 자동 접힘
        // 3. 그 외(오늘/미래 날짜이거나, 지난 날짜라도 내용이 있는 경우)는 카테고리 관리 탭에서
        //    지정해둔 기본 상태(펼쳐서/접어서 시작)를 따름
        function isCategoryCollapsed(dateStr, category) {
            const key = dateStr + '::' + category;
            if (Object.prototype.hasOwnProperty.call(categoryCollapseOverride, key)) {
                return categoryCollapseOverride[key];
            }

            const todayStr = formatDate(new Date());
            if (dateStr < todayStr) {
                const content = (records[dateStr] && records[dateStr][category]) || '';
                if (content.trim() === '') return true;
            }

            return !!categoryDefaultCollapsed[category];
        }
        
        // 카테고리 박스 접기/펼치기 (제목만 남기기) - 이 날짜에서 사용자가 직접 선택한 상태로 기억됨 (세션 동안만)
        function toggleCategoryCollapse(category) {
            if (!checkEditPermission()) return;
            const key = selectedDate + '::' + category;
            const current = isCategoryCollapsed(selectedDate, category);
            // 화면을 다시 그리기 전에 입력 중이던 내용(자동저장 0.8초 대기 중인 것 포함)을 먼저 확정.
            // 안 하면 다른 박스를 입력하다 바로 접기/펼치기를 누를 때 방금 친 내용이 사라짐
            captureCurrentFormToRecords();
            categoryCollapseOverride[key] = !current;
            renderRecordForm();
        }
        
        // ===== 카테고리 박스 드래그앤드롭 순서 변경 (이 날짜에만 적용) =====
        function setupCategoryDragAndDrop(box) {
            const header = box.querySelector('.category-record-header');
            const category = box.dataset.category;
            
            header.addEventListener('dragstart', (e) => {
                if (!editUnlocked) { e.preventDefault(); return; }
                draggedCategoryId = category;
                box.classList.add('dragging');
                e.dataTransfer.effectAllowed = 'move';
            });
            
            header.addEventListener('dragend', () => {
                box.classList.remove('dragging');
                document.querySelectorAll('.category-record').forEach(b => b.classList.remove('drag-over'));
            });
            
            box.addEventListener('dragover', (e) => {
                e.preventDefault();
                if (category !== draggedCategoryId) box.classList.add('drag-over');
            });
            
            box.addEventListener('dragleave', () => {
                box.classList.remove('drag-over');
            });
            
            box.addEventListener('drop', (e) => {
                e.preventDefault();
                box.classList.remove('drag-over');
                if (!draggedCategoryId || draggedCategoryId === category) return;
                
                const currentOrder = getCategoryOrderForDate(selectedDate);
                const fromIndex = currentOrder.indexOf(draggedCategoryId);
                const toIndex = currentOrder.indexOf(category);
                if (fromIndex === -1 || toIndex === -1) return;
                
                currentOrder.splice(fromIndex, 1);
                currentOrder.splice(toIndex, 0, draggedCategoryId);
                
                captureCurrentFormToRecords(); // 다시 그리기 전에 입력 중이던 내용 먼저 확정
                dateCategoryOrder[selectedDate] = currentOrder;
                saveDateCategoryOrderToStorage();
                renderRecordForm();
            });
        }
        
        // 카테고리 박스를 내용에 딱 맞게 조절 (늘리기/줄이기 모두) - 수동으로 늘려둔 박스도 내용을 지우면 다시 최소화됨
        function autoGrowCategoryBox(category) {
            const box = document.querySelector(`.category-record[data-category="${cssEscape(category)}"]`);
            const textarea = document.getElementById(`category-${category}`);
            if (!box || !textarea || box.classList.contains('collapsed')) return;
            
            // 바깥 박스의 높이를 직접 계산하지 않고, textarea 자체를 내용에 맞게 늘림.
            // 박스는 이제 flex 레이아웃상 이 textarea를 그냥 감싸기만 하면 되므로(더 이상 flex:1로
            // 늘어나지 않음) 브라우저가 알아서 딱 맞는 높이로 계산해줌 - 계산 누락으로 인한 오차 원인 자체를 제거함
            const scroller = document.getElementById('recordContent');
            const scrollTop = scroller.scrollTop; // 높이를 재는 동안 잠깐 줄어들어 기록칸 스크롤이 튀는 것을 막음
            box.style.height = '';
            textarea.style.height = 'auto';
            textarea.style.height = textarea.scrollHeight + 'px';
            scroller.scrollTop = scrollTop;
        }
        
        // 박스를 손으로 크게 늘렸을 때(우측 하단 드래그), 그 남는 공간만큼 textarea도 채워서
        // "박스는 커졌는데 안에 입력창은 그대로"인 상황을 방지함
        function fillTextareaToFitBox(box, category) {
            const textarea = document.getElementById(`category-${category}`);
            if (!box || !textarea || box.classList.contains('collapsed')) return;
            
            const headerEl = box.querySelector('.category-record-header');
            const galleryEl = box.querySelector('.category-images');
            const style = getComputedStyle(box);
            const paddingTop = parseFloat(style.paddingTop) || 0;
            const paddingBottom = parseFloat(style.paddingBottom) || 0;
            const headerHeight = headerEl ? headerEl.offsetHeight + 10 : 0; // 10 = margin-bottom
            // 이미지가 붙어있으면 그 갤러리 높이(+margin-top 8px)도 textarea가 차지할 수 없는 공간이므로 빼줌
            const galleryHeight = (galleryEl && galleryEl.children.length > 0) ? galleryEl.offsetHeight + 8 : 0;

            const available = box.clientHeight - paddingTop - paddingBottom - headerHeight - galleryHeight;
            
            const scroller = document.getElementById('recordContent');
            const scrollTop = scroller.scrollTop;
            // textarea 자신의 실제 필요한 콘텐츠 높이를 먼저 정확히 측정
            textarea.style.height = 'auto';
            const contentHeight = textarea.scrollHeight;
            
            // 박스에 남는 공간이 있으면(수동으로 크게 늘린 경우) 그 공간만큼 채우고,
            // 그렇지 않으면(내용이 더 크면) 내용 크기 그대로 유지
            const finalHeight = Math.max(contentHeight, available);
            textarea.style.height = finalHeight + 'px';
            scroller.scrollTop = scrollTop;
        }
        
        // CSS.escape 미지원 환경 대비 간단한 안전장치
        function cssEscape(str) {
            if (window.CSS && CSS.escape) return CSS.escape(str);
            return String(str).replace(/["\\]/g, '\\$&');
        }
        
        let recordAutosaveTimeout = null;
        let categoryHeightSaveTimeout = null;
        
        function queueCategoryHeightSave() {
            clearTimeout(categoryHeightSaveTimeout);
            categoryHeightSaveTimeout = setTimeout(() => {
                saveDateCategoryBoxHeightsToStorage();
            }, 500);
        }
        
        // 예전에는 로컬에 반영하자마자 무조건 "저장되었습니다"를 띄웠는데, 실제 서버 저장은 그 뒤
        // 800ms 디바운스를 거쳐 비동기로 진행되는 거라 그 사이 실패해도 사용자는 이미 성공했다고
        // 믿고 있는 상태였음. 여기서는 디바운스를 건너뛰고 바로 동기화한 뒤, 그 실제 결과를 보여줌
        async function saveAllRecords() {
            if (!selectedDate) { showStatus('날짜를 선택해주세요', 'error'); return; }

            const changed = captureCurrentFormToRecords();
            renderCalendar();

            // 자동저장이 먼저 돌았으면 changed는 false여도 서버에는 아직 없을 수 있으므로 서버 기준으로 판정
            const needsSync = changed || recordsHeld || !lastSyncedSnapshot || diffSyncStates(lastSyncedSnapshot, snapshotSyncState()).count > 0;
            if (!needsSync) {
                showStatus('이미 저장되어 있습니다', 'success');
                return;
            }

            clearTimeout(syncTimeout); // 곧 이어서 직접 동기화하므로, 뒤늦게 또 도는 디바운스 자동저장은 취소함
            showStatus('저장 중...', 'success');

            // 저장이 끝나기 전에 버튼을 다시 눌러 syncToServer()가 겹쳐 나가는 것을 막음
            const saveBtn = document.getElementById('saveAllBtn');
            if (saveBtn) saveBtn.disabled = true;
            try {
                const ok = await saveNow();
                showStatus(ok ? '저장되었습니다!' : (recordsHeld ? RECORDS_HELD_MESSAGE : '서버 저장에 실패했습니다. 다시 시도해주세요.'), ok ? 'success' : 'error');
                if (ok && typeof flashButtonSuccess === 'function') flashButtonSuccess(saveBtn);
            } finally {
                if (saveBtn) saveBtn.disabled = false;
            }
        }
        
        
        // ===== 일정 모달 (Google 캘린더 스타일) =====
        // 당직/연차/휴가처럼 매번 같은 내용으로 반복 등록하는 일정을 버튼 한 번으로 채워주는 빠른 선택 목록.
        // 내용을 직접 입력하지 않아도 기간만 정하고 저장하면 캘린더에 기록이 남도록 하기 위함
        const QUICK_EVENT_PRESETS = {
            '당직': '#5f27cd',
            '연차': '#54a0ff',
            '휴가': '#54a0ff'
        };

        const COLOR_NAMES = {
            '#ff6b6b': '빨강', '#ff9f43': '주황', '#feca57': '노랑', '#1dd1a1': '초록',
            '#54a0ff': '파랑', '#5f27cd': '남색', '#a55eea': '보라'
        };

        function renderColorPicker() {
            const container = document.getElementById('colorPicker');
            container.innerHTML = COLOR_PALETTE.map(color => `
                <button type="button" class="color-swatch" style="background:${color}" data-color="${color}" onclick="pickColor('${color}')" title="${COLOR_NAMES[color] || color}" aria-label="${COLOR_NAMES[color] || color}" aria-pressed="false"></button>
            `).join('') + `
                <div class="custom-color-swatch" id="customColorWrapper" title="직접 색상 선택">
                    <input type="color" class="custom-color-input" id="customColorInput" aria-label="직접 색상 선택"
                        oninput="pickColor(this.value)" onchange="pickColor(this.value)">
                </div>
            `;
        }

        // 팔레트 스와치 + 커스텀 색상 입력 중, 현재 선택된 색상에 맞는 것만 하이라이트
        function syncColorSwatchSelection(color) {
            document.querySelectorAll('.color-swatch').forEach(sw => {
                sw.classList.toggle('selected', sw.dataset.color === color);
                if (sw.hasAttribute('aria-pressed')) sw.setAttribute('aria-pressed', String(sw.dataset.color === color));
            });
            const customWrapper = document.getElementById('customColorWrapper');
            const customInput = document.getElementById('customColorInput');
            if (customWrapper && customInput) {
                const isPaletteColor = COLOR_PALETTE.includes(color);
                customWrapper.classList.toggle('selected', !isPaletteColor);
                if (!isPaletteColor) customInput.value = color;
            }
        }

        // 사용자가 팔레트·직접 선택·빠른 선택 버튼으로 색을 고르면 true. 이후에는 날짜를 바꿔도 자동 색상으로 덮어쓰지 않음
        let eventColorPickedManually = false;

        function pickColor(color) {
            selectedColor = color;
            eventColorPickedManually = true;
            syncColorSwatchSelection(color);
        }

        // 새 일정의 기본 색상: 그 날짜에 걸친 일정이 있으면 그중 가장 나중에 등록된 일정의 색 다음 순서,
        // 없으면 전체에서 가장 나중에 등록된 일정의 색 다음 순서 (빨→주→노→초→파→남→보→빨…).
        // 팔레트에 없는 색(직접 고른 색)으로 등록된 일정은 순서를 알 수 없어 건너뜀
        function getAutoEventColor(dateStr) {
            const inPalette = events.filter(ev => ev && COLOR_PALETTE.includes(ev.color));
            const sameDay = inPalette.filter(ev => ev.start <= dateStr && dateStr <= (ev.end || ev.start));
            const base = (sameDay.length ? sameDay : inPalette).pop();
            if (!base) return COLOR_PALETTE[0];
            return COLOR_PALETTE[(COLOR_PALETTE.indexOf(base.color) + 1) % COLOR_PALETTE.length];
        }

        // 일정 추가 창에서 시작일을 바꾸면, 사용자가 직접 색을 고르지 않은 경우에만 그 날짜 기준으로 다시 계산
        function onEventStartDateChange() {
            if (editingEventId || eventColorPickedManually) return;
            const dateStr = document.getElementById('eventStartInput').value;
            if (!dateStr) return;
            selectedColor = getAutoEventColor(dateStr);
            syncColorSwatchSelection(selectedColor);
        }

        // 빠른 선택 버튼(당직/연차/휴가) 클릭 시 내용/색상을 자동으로 채워서,
        // 이후 기간만 정하고 저장하면 되도록 함
        function applyQuickPreset(name) {
            document.getElementById('eventTitleInput').value = name;
            document.getElementById('eventGroupInput').value = '근무';
            pickColor(QUICK_EVENT_PRESETS[name]);
            syncQuickPresetSelection(name);
        }

        function syncQuickPresetSelection(title) {
            document.querySelectorAll('.quick-preset-btn').forEach(btn => {
                btn.classList.toggle('selected', btn.dataset.preset === title);
            });
        }

        let eventModalOpener = null; // 창을 닫을 때 포커스를 돌려줄 요소

        function openEventModal(eventId, defaultDateStr) {
            if (!checkEditPermission()) return;
            const opener = document.activeElement;
            editingEventId = eventId;
            const modal = document.getElementById('eventModal');
            const deleteBtn = document.getElementById('deleteEventBtn');
            const repeatSection = document.getElementById('eventRepeatSection');

            if (eventId) {
                // 수정 모드
                const ev = events.find(e => e.id === eventId);
                if (!ev) return;

                document.getElementById('modalTitle').textContent = '일정 수정';
                document.getElementById('eventTitleInput').value = ev.title;
                document.getElementById('eventStartInput').value = ev.start;
                document.getElementById('eventEndInput').value = ev.end;
                // 분류를 저장한 적 없는 예전 일정은 비워둬서, 저장할 때 (바뀐) 제목으로 다시 추정되게 함
                document.getElementById('eventGroupInput').value = ev.eventGroup || '';
                selectedColor = ev.color;
                deleteBtn.style.display = 'block';
                // 이미 등록된 일정 하나를 고치는 중에 반복을 걸면 그 자리에서 여러 건으로
                // 불어나 버려 헷갈리므로, 반복 등록은 새 일정을 추가할 때만 제공함
                repeatSection.style.display = 'none';
            } else {
                // 추가 모드
                const dateStr = defaultDateStr || formatDate(new Date());
                document.getElementById('modalTitle').textContent = '일정 추가';
                document.getElementById('eventTitleInput').value = '';
                document.getElementById('eventStartInput').value = dateStr;
                document.getElementById('eventEndInput').value = dateStr;
                // 비워두면 저장할 때 제목으로 분류를 추정함 (당직·연차 → 근무 등)
                document.getElementById('eventGroupInput').value = '';
                selectedColor = getAutoEventColor(dateStr);
                deleteBtn.style.display = 'none';
                document.getElementById('eventRepeatIntervalInput').value = '0';
                document.getElementById('eventRepeatCountInput').value = '4';
                repeatSection.style.display = '';
            }

            eventColorPickedManually = false;
            renderEventGroupOptions();
            syncColorSwatchSelection(selectedColor);
            syncQuickPresetSelection(eventId ? document.getElementById('eventTitleInput').value : '');

            eventModalOpener = opener;
            modal.classList.add('active');
            // 터치 기기에서는 키보드가 화면을 가리지 않도록 입력칸 대신 창 자체로 포커스를 옮김
            const canType = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
            (canType ? document.getElementById('eventTitleInput') : modal.querySelector('.modal-box')).focus();
        }
        
        function closeEventModal() {
            document.getElementById('eventModal').classList.remove('active');
            editingEventId = null;
            if (eventModalOpener && eventModalOpener !== document.body && eventModalOpener.isConnected) {
                eventModalOpener.focus({ preventScroll: true });
            }
            eventModalOpener = null;
        }
        
        function saveEvent() {
            if (!checkEditPermission()) return;
            const title = document.getElementById('eventTitleInput').value.trim();
            const start = document.getElementById('eventStartInput').value;
            const end = document.getElementById('eventEndInput').value;
            const eventGroup = document.getElementById('eventGroupInput').value.trim().slice(0, 20) || getEventGroup({ title });
            
            if (!title) { showAppToast('내용을 입력해주세요'); return; }
            if (!start || !end) { showAppToast('기간을 설정해주세요'); return; }
            if (start > end) { showAppToast('종료일은 시작일보다 빠를 수 없습니다'); return; }

            let repeatCount = 1;
            if (editingEventId) {
                const ev = events.find(e => e.id === editingEventId);
                if (ev) {
                    ev.title = title;
                    ev.start = start;
                    ev.end = end;
                    ev.color = selectedColor;
                    ev.eventGroup = eventGroup;
                }
            } else {
                // 당직/연차처럼 같은 간격으로 반복되는 일정은, 서로 독립된 일정 여러 건으로 한 번에
                // 만들어서 매번 새로 등록하지 않아도 되게 함(각 회차는 이후 따로 수정/삭제 가능)
                const repeatInterval = document.getElementById('eventRepeatIntervalInput').value;
                repeatCount = repeatInterval === '0' ? 1 : Math.max(1, Math.min(52, parseInt(document.getElementById('eventRepeatCountInput').value, 10) || 1));
                // 반복 등록된 회차들을 나중에 "전체 삭제"할 수 있도록 묶어주는 id (1건짜리는 필요 없음)
                const repeatGroupId = repeatCount > 1 ? 'rep_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7) : null;

                for (let i = 0; i < repeatCount; i++) {
                    let occStart = start, occEnd = end;
                    if (i > 0) {
                        if (repeatInterval === 'month') {
                            occStart = addMonthsToDateStr(start, i);
                            occEnd = addMonthsToDateStr(end, i);
                            // 처음 고른 날짜가 평일이었는데 같은 날짜가 주말로 넘어가는 달이 있으면
                            // (당직/근무일처럼 평일에만 의미가 있는 일정이 대부분이라) 직전 금요일로 당김.
                            // 단, 매월 1~2일처럼 초순이라 당기면 전달로 넘어가버리는 경우엔 그 달을 벗어나지
                            // 않도록 대신 다음 월요일로 미룸
                            if (!isWeekendDateStr(start)) {
                                const occDate = new Date(occStart + 'T00:00:00');
                                const day = occDate.getDay();
                                if (day === 6 || day === 0) {
                                    const pullBackDays = day === 0 ? 2 : 1;
                                    const pulledBackDate = new Date(addDaysToDateStr(occStart, -pullBackDays) + 'T00:00:00');
                                    const staysInMonth = pulledBackDate.getFullYear() === occDate.getFullYear() && pulledBackDate.getMonth() === occDate.getMonth();
                                    const adjustDays = staysInMonth ? -pullBackDays : (day === 0 ? 1 : 2);
                                    occStart = addDaysToDateStr(occStart, adjustDays);
                                    occEnd = addDaysToDateStr(occEnd, adjustDays);
                                }
                            }
                        } else {
                            const offsetDays = parseInt(repeatInterval, 10) * i;
                            occStart = addDaysToDateStr(start, offsetDays);
                            occEnd = addDaysToDateStr(end, offsetDays);
                        }
                    }
                    events.push({
                        id: 'evt_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7) + '_' + i,
                        title, start: occStart, end: occEnd, color: selectedColor, repeatGroupId, eventGroup
                    });
                }
            }

            saveEventsToStorage();
            closeEventModal();
            renderCalendar();
            if (selectedDate) renderRecordForm();
            showStatus(repeatCount > 1 ? `일정이 ${repeatCount}건 반복 등록되었습니다!` : '일정이 저장되었습니다!', 'success');
        }

        function deleteEvent() {
            if (!checkEditPermission()) return;
            if (!editingEventId) return;

            const removeEventsByIds = (ids) => {
                events = events.filter(e => !ids.includes(e.id));
                let collapsedChanged = false;
                ids.forEach(id => { if (collapsedUpcomingCardIds.delete(id)) collapsedChanged = true; });
                if (collapsedChanged) saveCollapsedUpcomingCardsToStorage();
                saveEventsToStorage();
                closeEventModal();
                renderCalendar();
                if (selectedDate) renderRecordForm();
            };

            const targetEvent = events.find(e => e.id === editingEventId);
            const seriesEvents = targetEvent && targetEvent.repeatGroupId
                ? events.filter(e => e.repeatGroupId === targetEvent.repeatGroupId)
                : [];

            if (seriesEvents.length > 1) {
                // 반복 등록으로 여러 건 한 번에 만들어진 일정은, 이번 것 하나만 지울지
                // 반복분 전체를 지울지 골라야 함
                confirmModal(
                    `반복 등록된 일정입니다 (총 ${seriesEvents.length}건). 이 일정만 삭제할까요, 반복 전체를 삭제할까요?`,
                    () => {
                        removeEventsByIds([editingEventId]);
                        showStatus('삭제되었습니다', 'success');
                    },
                    {
                        confirmLabel: '이 일정만',
                        extraLabel: `전체 ${seriesEvents.length}건 삭제`,
                        extraCallback: () => {
                            removeEventsByIds(seriesEvents.map(e => e.id));
                            showStatus(`${seriesEvents.length}건 모두 삭제되었습니다`, 'success');
                        }
                    }
                );
                return;
            }

            confirmModal('이 일정을 삭제하시겠습니까?', () => {
                removeEventsByIds([editingEventId]);
                showStatus('삭제되었습니다', 'success');
            });
        }
        
        // ===== 교대 운전 일정 일괄 등록 =====
        // 소프트너 A/B·카본처럼 2주 주기로 번갈아 백워시하는 운전표를, 설비별 요일만 한 번 정해두면
        // 원하는 기간만큼 일정으로 한꺼번에 만들어줌. 가동/대기는 백워시가 아닌 날로 자명하므로
        // 달력이 복잡해지지 않게 작업일(백워시 등)만 등록함
        const ROTATION_PATTERN_STORAGE_KEY = 'rotationSchedulePattern';
        const ROTATION_WEEKDAY_LABELS = ['월', '화', '수', '목', '금', '토', '일'];
        // 요일은 월요일=0 ~ 일요일=6 기준 오프셋
        const DEFAULT_ROTATION_PATTERN = {
            task: '백워시',
            rows: [
                { name: '소프트너 A', week1: [0, 4], week2: [2] },
                { name: '소프트너 B', week1: [2], week2: [0, 4] },
                { name: '카본', week1: [2], week2: [2] }
            ]
        };

        function loadRotationPattern() {
            try {
                const saved = JSON.parse(localStorage.getItem(ROTATION_PATTERN_STORAGE_KEY));
                if (saved && Array.isArray(saved.rows)) return saved;
            } catch (e) { /* 저장된 패턴이 없거나 깨졌으면 기본 운전표 사용 */ }
            return JSON.parse(JSON.stringify(DEFAULT_ROTATION_PATTERN));
        }

        function renderRotationRows(rows) {
            const dayChips = (rowIdx, week, selected) => ROTATION_WEEKDAY_LABELS.map((label, d) => `
                <label class="rotation-day-chip"><input type="checkbox" data-row="${rowIdx}" data-week="${week}" value="${d}" ${selected.includes(d) ? 'checked' : ''}><span>${label}</span></label>
            `).join('');
            document.getElementById('rotationRows').innerHTML = rows.map((row, i) => `
                <div class="rotation-row">
                    <div class="rotation-row-head">
                        <span class="rotation-color-dot" style="background:${COLOR_PALETTE[i % COLOR_PALETTE.length]}"></span>
                        <input type="text" class="rotation-name-input" data-row="${i}" value="${escapeHtml(row.name)}" placeholder="설비명">
                        <button type="button" class="rotation-remove-btn" onclick="removeRotationRow(${i})" aria-label="설비 삭제">${icon('x', 'ui-icon-em')}</button>
                    </div>
                    <div class="rotation-week"><span class="rotation-week-label">1주차</span>${dayChips(i, 1, row.week1)}</div>
                    <div class="rotation-week"><span class="rotation-week-label">2주차</span>${dayChips(i, 2, row.week2)}</div>
                </div>
            `).join('');
        }

        // 행 추가/삭제로 다시 그리기 전에, 지금까지 화면에서 고친 내용을 읽어옴
        function readRotationRowsFromForm() {
            return Array.from(document.querySelectorAll('#rotationRows .rotation-name-input')).map(input => {
                const idx = input.dataset.row;
                const days = week => Array.from(document.querySelectorAll(`#rotationRows input[type="checkbox"][data-row="${idx}"][data-week="${week}"]:checked`))
                    .map(cb => parseInt(cb.value, 10));
                return { name: input.value.trim(), week1: days(1), week2: days(2) };
            });
        }

        function openRotationModal() {
            if (!checkEditPermission()) return;
            const startFromEventModal = document.getElementById('eventStartInput').value;
            closeEventModal();
            const pattern = loadRotationPattern();
            document.getElementById('rotationTaskInput').value = pattern.task || '';
            document.getElementById('rotationStartInput').value = startFromEventModal || formatDate(new Date());
            renderRotationRows(pattern.rows);
            document.getElementById('rotationModal').classList.add('active');
        }

        function closeRotationModal() {
            document.getElementById('rotationModal').classList.remove('active');
        }

        function addRotationRow() {
            const rows = readRotationRowsFromForm();
            rows.push({ name: '', week1: [], week2: [] });
            renderRotationRows(rows);
        }

        function removeRotationRow(idx) {
            const rows = readRotationRowsFromForm();
            rows.splice(idx, 1);
            renderRotationRows(rows);
        }

        // 주말·공휴일이면 그 전 근무일로 당김 (쉬는 날 전에 미리 해두는 운영 방식)
        function pullBackToWorkingDateStr(dateStr) {
            let d = dateStr;
            while (isWeekendDateStr(d) || KR_HOLIDAYS[d]) d = addDaysToDateStr(d, -1);
            return d;
        }

        function saveRotationSchedule() {
            if (!checkEditPermission()) return;
            const task = document.getElementById('rotationTaskInput').value.trim();
            const startInput = document.getElementById('rotationStartInput').value;
            const weeks = parseInt(document.getElementById('rotationWeeksInput').value, 10);
            const rows = readRotationRowsFromForm().filter(r => r.name && (r.week1.length || r.week2.length));

            if (!task) { showAppToast('작업 이름을 입력해주세요'); return; }
            if (!startInput) { showAppToast('시작 주를 선택해주세요'); return; }
            if (!(weeks >= 1 && weeks <= 104)) { showAppToast('등록 기간은 1~104주 사이로 입력해주세요'); return; }
            if (rows.length === 0) { showAppToast('설비명과 작업 요일을 하나 이상 정해주세요'); return; }

            const weekStart = formatDate(getMondayOfWeek(new Date(startInput + 'T00:00:00')));
            const lastHolidayYear = Math.max(...Object.keys(KR_HOLIDAYS).map(k => parseInt(k.slice(0, 4), 10)));
            let addedCount = 0, skippedCount = 0, beyondHolidayData = false;

            rows.forEach((row, rowIdx) => {
                const title = `${row.name} ${task}`;
                const color = COLOR_PALETTE[rowIdx % COLOR_PALETTE.length];
                // 설비별로 묶어두면 일정 삭제 시 "전체 삭제"로 그 설비 운전표만 한 번에 지울 수 있음
                const repeatGroupId = 'rep_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
                for (let w = 0; w < weeks; w++) {
                    const offsets = w % 2 === 0 ? row.week1 : row.week2;
                    offsets.forEach(offset => {
                        const planned = addDaysToDateStr(weekStart, w * 7 + offset);
                        if (parseInt(planned.slice(0, 4), 10) > lastHolidayYear) beyondHolidayData = true;
                        const date = pullBackToWorkingDateStr(planned);
                        if (events.some(e => e.title === title && e.start === date)) { skippedCount++; return; }
                        events.push({
                            id: 'evt_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7) + '_' + addedCount,
                            title, start: date, end: date, color, repeatGroupId, eventGroup: ROTATION_EVENT_GROUP
                        });
                        addedCount++;
                    });
                }
            });

            try {
                localStorage.setItem(ROTATION_PATTERN_STORAGE_KEY, JSON.stringify({ task, rows }));
            } catch (e) { /* 패턴 기억은 편의 기능이라 저장 실패해도 등록은 진행 */ }

            if (addedCount > 0) saveEventsToStorage();
            closeRotationModal();
            renderCalendar();
            if (selectedDate) renderRecordForm();

            let msg = `교대 운전 일정 ${addedCount}건 등록되었습니다`;
            if (skippedCount) msg += ` (이미 있는 ${skippedCount}건 제외)`;
            showStatus(msg, 'success');
            if (beyondHolidayData) {
                showAppToast(`${lastHolidayYear + 1}년 이후 공휴일 정보가 아직 없어 그 기간은 주말만 반영했습니다`, 'info');
            }
        }

        // ===== 달력 네비게이션 =====
        // 로그인/회원가입 모달 등이 떠 있는 동안에는 그 위에서 일어나는 드래그가 어떤
        // 경로로든 뒤에 깔린 달력의 월 이동으로 이어지면 안 되므로, 진입점(스와이프/버튼)에
        // 상관없이 여기서 한 번 더 막음
        function previousMonth() {
            if (!editUnlocked || document.querySelector('.modal-overlay.active')) return;
            currentDate = new Date(currentDate.getFullYear(), currentDate.getMonth() - 1);
            renderCalendar();
            playMotion(document.getElementById('daysContainer'), 'motion-cal-from-left');
        }

        function nextMonth() {
            if (!editUnlocked || document.querySelector('.modal-overlay.active')) return;
            currentDate = new Date(currentDate.getFullYear(), currentDate.getMonth() + 1);
            renderCalendar();
            playMotion(document.getElementById('daysContainer'), 'motion-cal-from-right');
        }
        
        // 캘린더 상단 "연 월" 표시를 눌렀을 때: 화살표로 한 달씩 이동하는 대신 원하는 연/월로 바로 이동
        function openMonthJumpModal() {
            if (!editUnlocked || document.querySelector('.modal-overlay.active')) return;

            const yearSelect = document.getElementById('monthJumpYearSelect');
            const monthSelect = document.getElementById('monthJumpMonthSelect');
            const currentYear = currentDate.getFullYear();

            yearSelect.innerHTML = '';
            for (let y = currentYear - 10; y <= currentYear + 2; y++) {
                const opt = document.createElement('option');
                opt.value = y;
                opt.textContent = y + '년';
                if (y === currentYear) opt.selected = true;
                yearSelect.appendChild(opt);
            }
            monthSelect.value = currentDate.getMonth();

            document.getElementById('monthJumpModal').classList.add('active');
        }

        function confirmMonthJump() {
            const year = Number(document.getElementById('monthJumpYearSelect').value);
            const month = Number(document.getElementById('monthJumpMonthSelect').value);
            currentDate = new Date(year, month, 1);
            renderCalendar();
            closeModalById('monthJumpModal');
        }

        function goToday() {
            currentDate = new Date();
            renderCalendar();
            selectDate(formatDate(new Date()));
        }
        
