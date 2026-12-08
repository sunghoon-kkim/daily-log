        // ===== 종합평가 (AI 도우미 > 종합평가) =====
        // 체크한 기록(월별피드백·달력&활동기록·개선과제·인수인계서)을 근거로 워크데이 본인평가 초안을 4대 영역 카드로 만들고,
        // 카드마다 직접 수정·AI 수정·코칭 답변 반영·복사를 제공함. 상태는 evalDraft(js/main.js)에 저장되고 동기화됨.
        // 타인 작성 예시는 남의 평가라서 저장하지 않고 화면(입력칸)에만 둠
        const EVAL_AREAS = [
            { id: 'kpi', label: 'KPI', hint: '주요 업무에서 바꾼 것(As-was → To-be)과 본인 역할' },
            { id: 'competency', label: '핵심역량', hint: '높은 목표에 필요한 역량 정의·실행·협력' },
            { id: 'growth', label: '인재육성/성장계획', hint: '본인 성장계획 실행과 동료·후배 육성' },
            { id: 'corevalue', label: '핵심가치', hint: '인사주요제도 6가지 내재화 사례' }
        ];
        const EVAL_MAX_COUNT = 6;
        // 기록에 없는 수치·근거를 AI가 비워 둔 자리. 복사 전에 남아 있으면 경고함
        const EVAL_BLANK_RE = /\[(?:수치 입력 필요|보완 필요)[^\]]*\]/g;
        // 한 번에 보내는 분량. 활동기록 원본은 이 안에 들어가도록 항목별 길이를 줄여서 보냄
        const EVAL_RECORDS_MAX_CHARS = 40000;
        const EVAL_SIZE_WARN_CHARS = 80000;
        const EVAL_REVISE_PRESETS = ['더 정량적으로 다듬기', '분량 축소', '변화/전환 강조'];

        let evalGenerating = false;
        let evalScriptBusy = false;
        const evalBusyCards = new Set();
        // 응답을 못 받은 경우: 인터넷 끊김 외에 서버 처리 시간 제한(약 6분)에 걸린 경우도 많아 둘 다 안내함
        const EVAL_NETWORK_ERROR_MSG = '서버 응답을 받지 못했습니다. 처리 시간이 너무 길었을 수 있으니 참고 자료 기간을 줄이거나 잠시 후 다시 시도해 주세요.';
        let evalSaveTimer = null;

        function newEvalId() {
            return 'ev' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        }

        // 저장된 초안이 없거나 예전 형식이어도 동작하도록 빈 칸을 기본값으로 채움
        function ensureEvalDraftShape() {
            if (!evalDraft || typeof evalDraft !== 'object' || Array.isArray(evalDraft)) evalDraft = {};
            const today = new Date();
            const y = today.getFullYear();
            const firstHalf = today.getMonth() < 6;
            const s = (evalDraft.sources && typeof evalDraft.sources === 'object') ? evalDraft.sources : {};
            evalDraft.sources = Object.assign({
                useFeedback: true,
                fbStart: `${y}-${firstHalf ? '01' : '07'}`,
                fbEnd: `${y}-${firstHalf ? '06' : '12'}`,
                useRecords: false,
                recStart: `${y}-${firstHalf ? '01-01' : '07-01'}`,
                recEnd: `${y}-${firstHalf ? '06-30' : '12-31'}`,
                useProjects: true,
                useHandover: false,
                handoverText: ''
            }, s);
            const as = (evalDraft.areaSettings && typeof evalDraft.areaSettings === 'object') ? evalDraft.areaSettings : {};
            evalDraft.areaSettings = {};
            EVAL_AREAS.forEach(a => {
                const v = as[a.id] || {};
                evalDraft.areaSettings[a.id] = {
                    mode: v.mode === 'fixed' ? 'fixed' : 'auto',
                    count: Math.min(EVAL_MAX_COUNT, Math.max(1, parseInt(v.count, 10) || 2))
                };
            });
            evalDraft.charLimit = Math.max(0, parseInt(evalDraft.charLimit, 10) || 0);
            const areas = (evalDraft.areas && typeof evalDraft.areas === 'object') ? evalDraft.areas : {};
            evalDraft.areas = {};
            EVAL_AREAS.forEach(a => {
                evalDraft.areas[a.id] = (Array.isArray(areas[a.id]) ? areas[a.id] : [])
                    .filter(c => c && typeof c === 'object')
                    .map(normalizeEvalCard);
            });
            if (typeof evalDraft.script !== 'string') evalDraft.script = '';
            return evalDraft;
        }

        // id는 화면 요소 id·속성에 그대로 들어가므로 영문·숫자·_- 만 허용하고, 아니면 새로 만듦
        function safeEvalId(v) {
            return (typeof v === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(v)) ? v : newEvalId();
        }

        function normalizeEvalCard(c) {
            const str = v => (typeof v === 'string' ? v : '');
            const questions = (Array.isArray(c.questions) ? c.questions : []).map(q => {
                if (typeof q === 'string') return { id: newEvalId(), q, a: '' };
                if (q && typeof q === 'object') return { id: safeEvalId(q.id), q: str(q.q), a: str(q.a) };
                return null;
            }).filter(q => q && q.q);
            return {
                id: safeEvalId(c.id),
                title: str(c.title), good: str(c.good), improve: str(c.improve),
                grade: str(c.grade), gradeReason: str(c.gradeReason),
                coachingReason: str(c.coachingReason), questions
            };
        }

        function persistEvalDraftSoon() {
            clearTimeout(evalSaveTimer);
            evalSaveTimer = setTimeout(persistEvalDraftNow, 600);
        }

        function persistEvalDraftNow() {
            clearTimeout(evalSaveTimer);
            evalSaveTimer = null;
            evalDraft.updatedAt = new Date().toISOString();
            safeSetItem('evalDraft', JSON.stringify(evalDraft));
            queueSync();
        }

        // ----- 화면 그리기 -----
        function renderEvalPanel() {
            if (!document.getElementById('evalResults')) return;
            ensureEvalDraftShape();
            const s = evalDraft.sources;
            document.getElementById('evalUseFeedback').checked = !!s.useFeedback;
            document.getElementById('evalFbStart').value = s.fbStart || '';
            document.getElementById('evalFbEnd').value = s.fbEnd || '';
            document.getElementById('evalUseRecords').checked = !!s.useRecords;
            document.getElementById('evalRecStart').value = s.recStart || '';
            document.getElementById('evalRecEnd').value = s.recEnd || '';
            document.getElementById('evalUseProjects').checked = !!s.useProjects;
            document.getElementById('evalUseHandover').checked = !!s.useHandover;
            document.getElementById('evalHandoverText').value = s.handoverText || '';
            document.getElementById('evalCharLimit').value = evalDraft.charLimit || '';
            document.getElementById('evalScriptText').value = evalDraft.script || '';
            renderEvalCountRows();
            renderEvalResults();
            updateEvalSourceStates();
            updateEvalScriptCount();
            updateEvalAiAvailability();
        }

        function renderEvalCountRows() {
            const wrap = document.getElementById('evalCountRows');
            wrap.innerHTML = EVAL_AREAS.map(a => {
                const st = evalDraft.areaSettings[a.id];
                return `
                    <div class="eval-count-row">
                        <div class="eval-count-label">
                            <span class="eval-count-name">${escapeHtml(a.label)}</span>
                            <span class="eval-count-hint">${escapeHtml(a.hint)}</span>
                        </div>
                        <select class="eval-count-mode" data-eval-area-mode="${a.id}" aria-label="${escapeHtml(a.label)} 항목 수 방식">
                            <option value="auto"${st.mode === 'auto' ? ' selected' : ''}>자동 추천</option>
                            <option value="fixed"${st.mode === 'fixed' ? ' selected' : ''}>개수 지정</option>
                        </select>
                        <input type="number" class="eval-count-num" data-eval-area-count="${a.id}" min="1" max="${EVAL_MAX_COUNT}" value="${st.count}"
                            aria-label="${escapeHtml(a.label)} 항목 수"${st.mode === 'auto' ? ' disabled' : ''}>
                    </div>`;
            }).join('');
        }

        function evalTextStats(text) {
            const blanks = (String(text || '').match(EVAL_BLANK_RE) || []).length;
            return { len: String(text || '').length, blanks };
        }

        function evalCounterHtml(field, text) {
            const { len, blanks } = evalTextStats(text);
            const limit = evalDraft.charLimit || 0;
            const over = limit && len > limit;
            const countText = limit ? `${len.toLocaleString()} / ${limit.toLocaleString()}자` : `${len.toLocaleString()}자`;
            const blankBtn = blanks
                ? `<button type="button" class="eval-blank-badge" data-eval-action="next-blank" data-field="${field}" title="빈칸으로 이동">빈칸 ${blanks}</button>`
                : '';
            return `${blankBtn}<span class="eval-counter${over ? ' is-over' : ''}">${countText}</span>`;
        }

        function renderEvalCard(areaId, card, index) {
            const busy = evalBusyCards.has(card.id);
            const questions = card.questions || [];
            const hasCoaching = !!(card.coachingReason || questions.length);
            const field = (key, label) => `
                <div class="eval-field">
                    <div class="eval-field-head">
                        <label class="eval-field-label" for="evf-${card.id}-${key}">${label}</label>
                        <div class="eval-field-meta" data-eval-meta="${key}">${evalCounterHtml(key, card[key])}</div>
                        <button type="button" class="ai-copy-btn" data-eval-action="copy" data-field="${key}">복사</button>
                    </div>
                    <textarea id="evf-${card.id}-${key}" class="eval-textarea eval-card-text" data-eval-field="${key}"${busy ? ' readonly' : ''}>${escapeHtml(card[key])}</textarea>
                </div>`;
            return `
                <article class="eval-card${busy ? ' is-busy' : ''}" data-card-id="${escapeHtml(card.id)}" data-area="${areaId}">
                    <div class="eval-card-head">
                        <span class="eval-card-index">${index + 1}</span>
                        <input type="text" class="eval-card-title" data-eval-field="title" value="${escapeHtml(card.title)}"${busy ? ' readonly' : ''} placeholder="항목 제목 / 목표명" aria-label="항목 제목">
                        <button type="button" class="eval-card-delete" data-eval-action="delete"${busy ? ' disabled' : ''} title="이 항목 삭제" aria-label="이 항목 삭제">${icon('trash-2', 'ui-icon-em')}</button>
                    </div>
                    <div class="eval-card-fields">
                        ${field('good', '잘한 점')}
                        ${field('improve', '부족한 점 및 개선할 점')}
                    </div>
                    ${(card.grade || card.gradeReason) ? `
                    <div class="eval-grade">
                        <span class="eval-grade-label">추천 등급</span>
                        <span class="eval-grade-chip">${escapeHtml(card.grade || '-')}</span>
                        <p class="eval-grade-reason">${escapeHtml(card.gradeReason)}</p>
                    </div>` : ''}
                    ${hasCoaching ? `
                    <div class="eval-coaching">
                        <div class="eval-coaching-title">${icon('lightbulb', 'ui-icon-em label-icon')}평가 설득력 보완 코칭</div>
                        ${card.coachingReason ? `<p class="eval-coaching-reason">${escapeHtml(card.coachingReason)}</p>` : ''}
                        ${questions.length ? `
                        <ol class="eval-questions">
                            ${questions.map(q => `
                            <li>
                                <label class="eval-question" for="evq-${escapeHtml(q.id)}">${escapeHtml(q.q)}</label>
                                <input type="text" id="evq-${escapeHtml(q.id)}" class="eval-answer" data-eval-answer="${escapeHtml(q.id)}" value="${escapeHtml(q.a)}"${busy ? ' readonly' : ''} placeholder="답변 (수치·사례)">
                            </li>`).join('')}
                        </ol>
                        <button type="button" class="ai-copy-btn eval-ai-btn" data-eval-action="apply-answers"${busy ? ' disabled' : ''}>답변을 초안에 반영</button>` : ''}
                    </div>` : ''}
                    <div class="eval-revise">
                        <div class="eval-revise-presets">
                            ${EVAL_REVISE_PRESETS.map(p => `<button type="button" class="quick-preset-btn" data-eval-action="preset" data-preset="${escapeHtml(p)}">${escapeHtml(p)}</button>`).join('')}
                        </div>
                        <div class="ai-revise-row">
                            <input type="text" class="ai-revise-input eval-revise-input" placeholder="이 항목만 어떻게 고칠지 적어 주세요" aria-label="AI 수정 요청">
                            <button type="button" class="ai-revise-btn eval-ai-btn" data-eval-action="revise"${busy ? ' disabled' : ''}>${icon('refresh-cw')}${busy ? '수정 중...' : 'AI 수정 실행'}</button>
                        </div>
                    </div>
                    <div class="ai-status eval-card-status" role="status"></div>
                </article>`;
        }

        function renderEvalResults() {
            const wrap = document.getElementById('evalResults');
            const total = EVAL_AREAS.reduce((n, a) => n + evalDraft.areas[a.id].length, 0);
            if (!total) { wrap.innerHTML = ''; return; }
            wrap.innerHTML = EVAL_AREAS.map(a => {
                const cards = evalDraft.areas[a.id];
                return `
                    <section class="eval-area" aria-labelledby="evalArea-${a.id}">
                        <h4 class="eval-area-title" id="evalArea-${a.id}">${escapeHtml(a.label)}<span class="eval-area-count">${cards.length}개</span></h4>
                        ${cards.length ? cards.map((c, i) => renderEvalCard(a.id, c, i)).join('')
                            : '<p class="eval-area-empty">근거가 되는 기록이 없어 만들지 않았습니다. 참고 자료를 더하거나 개수를 지정해 다시 생성하세요.</p>'}
                    </section>`;
            }).join('');
            updateEvalAiAvailability();
        }

        function rerenderEvalCard(cardId) {
            const found = findEvalCard(cardId);
            const el = document.querySelector(`#evalResults .eval-card[data-card-id="${CSS.escape(cardId)}"]`);
            if (!found || !el) return;
            el.outerHTML = renderEvalCard(found.areaId, found.card, found.index);
            updateEvalAiAvailability();
        }

        function findEvalCard(cardId) {
            for (const a of EVAL_AREAS) {
                const list = evalDraft.areas[a.id] || [];
                const index = list.findIndex(c => c.id === cardId);
                if (index !== -1) return { areaId: a.id, card: list[index], index };
            }
            return null;
        }

        // 서버가 종합평가를 지원하고(Code.gs 재배포 후) 개인 API 키가 있을 때만 AI 버튼을 켬
        function updateEvalAiAvailability() {
            const msg = document.getElementById('evalServerMsg');
            if (!msg) return;
            const hasKey = !!personalAiApiKey;
            let reason = '';
            if (!serverSupportsEvalDraft) reason = '서버가 아직 종합평가를 지원하지 않아 AI 생성·수정을 쓸 수 없습니다. 관리자에게 앱스 스크립트(Code.gs) 재배포를 요청하세요. 저장된 초안은 보고 고칠 수 있습니다.';
            else if (!hasKey) reason = '환경설정 탭에서 AI API 키를 입력하면 AI 생성·수정을 쓸 수 있습니다.';
            msg.textContent = reason;
            msg.style.display = reason ? '' : 'none';
            const enabled = !reason;
            document.getElementById('evalGenerateBtn').disabled = !enabled || evalGenerating;
            document.querySelectorAll('.eval-container .eval-ai-btn').forEach(btn => {
                const card = btn.closest('.eval-card');
                const busyCard = card && evalBusyCards.has(card.dataset.cardId);
                btn.disabled = !enabled || evalGenerating || busyCard || (btn.id === 'evalScriptBtn' && evalScriptBusy);
            });
        }

        // ----- 참고 자료 -----
        function readEvalSourceInputs() {
            const s = evalDraft.sources;
            s.useFeedback = document.getElementById('evalUseFeedback').checked;
            s.fbStart = document.getElementById('evalFbStart').value;
            s.fbEnd = document.getElementById('evalFbEnd').value;
            s.useRecords = document.getElementById('evalUseRecords').checked;
            s.recStart = document.getElementById('evalRecStart').value;
            s.recEnd = document.getElementById('evalRecEnd').value;
            s.useProjects = document.getElementById('evalUseProjects').checked;
            s.useHandover = document.getElementById('evalUseHandover').checked;
            s.handoverText = document.getElementById('evalHandoverText').value;
            evalDraft.charLimit = Math.max(0, Math.min(10000, parseInt(document.getElementById('evalCharLimit').value, 10) || 0));
        }

        function applyEvalPeriodPreset(preset) {
            const y = new Date().getFullYear();
            const ranges = {
                h1: [`${y}-01`, `${y}-06`, `${y}-01-01`, `${y}-06-30`],
                h2: [`${y}-07`, `${y}-12`, `${y}-07-01`, `${y}-12-31`],
                year: [`${y}-01`, `${y}-12`, `${y}-01-01`, `${y}-12-31`]
            };
            const r = ranges[preset];
            if (!r) return;
            document.getElementById('evalFbStart').value = r[0];
            document.getElementById('evalFbEnd').value = r[1];
            document.getElementById('evalRecStart').value = r[2];
            document.getElementById('evalRecEnd').value = r[3];
            onEvalSettingChange();
            document.querySelectorAll('#evalPresetRow .quick-preset-btn').forEach(btn => {
                btn.classList.toggle('selected', btn.dataset.preset === preset);
            });
        }

        function onEvalSettingChange(e) {
            readEvalSourceInputs();
            if (e && e.target && /^evalFb|^evalRec/.test(e.target.id)) {
                document.querySelectorAll('#evalPresetRow .quick-preset-btn').forEach(btn => btn.classList.remove('selected'));
            }
            if (e && e.target && e.target.id === 'evalCharLimit') refreshEvalCounters();
            updateEvalSourceStates();
            persistEvalDraftSoon();
        }

        function getEvalFeedbackMonths(start, end) {
            if (!start || !end || start > end) return [];
            return Object.keys(monthlyFeedbacks).filter(ym => ym >= start && ym <= end).sort();
        }

        function buildEvalFeedbackText(start, end) {
            return getEvalFeedbackMonths(start, end).map(ym => {
                const r = monthlyFeedbacks[ym] || {};
                const lines = [];
                if (r.selfGrade) lines.push(`본인 평가등급: ${r.selfGrade}`);
                if (r.receivedGrade) lines.push(`상사 평가등급: ${r.receivedGrade}`);
                if (r.selfGood) lines.push(`자가 피드백 - 잘한점: ${r.selfGood}`);
                if (r.selfImprove) lines.push(`자가 피드백 - 개선/보완할 점: ${r.selfImprove}`);
                if (r.receivedGood) lines.push(`상사 피드백 - 잘한점: ${r.receivedGood}`);
                if (r.receivedImprove) lines.push(`상사 피드백 - 개선/보완할 점: ${r.receivedImprove}`);
                return lines.length ? `[${ym}]\n${lines.join('\n')}` : '';
            }).filter(Boolean).join('\n\n');
        }

        // 활동기록은 날짜·카테고리별 원문을 모으되, 전체가 EVAL_RECORDS_MAX_CHARS를 넘으면 항목별 길이를 줄여서 맞춤.
        // 일정은 날마다 반복하지 않고 기간과 함께 한 번씩만 적음
        function buildEvalRecordsText(start, end) {
            if (!start || !end || start > end) return { text: '', days: 0, trimmed: false };
            const dates = Object.keys(records).filter(d => d >= start && d <= end).sort();
            const cats = getAllRecordCategories();
            const entries = [];
            for (const d of dates) {
                const rec = records[d] || {};
                for (const c of cats) {
                    const t = typeof rec[c] === 'string' ? rec[c].replace(/\s+/g, ' ').trim() : '';
                    if (t) entries.push({ d, c, t });
                }
            }
            const evs = events.filter(ev => ev && ev.start && ev.start <= end && (ev.end || ev.start) >= start)
                .sort((a, b) => (a.start < b.start ? -1 : 1))
                .map(ev => `- ${ev.start}${ev.end && ev.end !== ev.start ? '~' + ev.end : ''} ${String(ev.title || '').replace(/\s+/g, ' ').trim()}`);
            const eventsBlock = evs.length ? `[일정]\n${evs.join('\n')}` : '';
            const compose = limit => {
                let out = '';
                let lastDate = '';
                for (const e of entries) {
                    if (e.d !== lastDate) { out += `\n${e.d}\n`; lastDate = e.d; }
                    const t = limit && e.t.length > limit ? e.t.slice(0, limit) + '…' : e.t;
                    out += `  [${e.c}] ${t}\n`;
                }
                return [eventsBlock, out.trim() ? `[활동기록]\n${out.trim()}` : ''].filter(Boolean).join('\n\n');
            };
            let text = compose(0);
            let trimmed = false;
            for (const limit of [400, 250, 150, 90, 50]) {
                if (text.length <= EVAL_RECORDS_MAX_CHARS) break;
                text = compose(limit);
                trimmed = true;
            }
            if (text.length > EVAL_RECORDS_MAX_CHARS) {
                text = text.slice(0, EVAL_RECORDS_MAX_CHARS) + '\n(분량 제한으로 이후 기록 생략)';
                trimmed = true;
            }
            return { text, days: new Set(entries.map(e => e.d)).size, trimmed };
        }

        function buildEvalSourceText() {
            const s = evalDraft.sources;
            const blocks = [];
            if (s.useFeedback) {
                const t = buildEvalFeedbackText(s.fbStart, s.fbEnd);
                if (t) blocks.push(`[저장된 월별피드백 ${s.fbStart} ~ ${s.fbEnd}]\n${t}`);
            }
            if (s.useProjects && typeof buildSavingsProjectsSummaryText === 'function') {
                const t = buildSavingsProjectsSummaryText();
                if (t) blocks.push(`[개선/절감 과제]\n${t}`);
            }
            if (s.useRecords) {
                const r = buildEvalRecordsText(s.recStart, s.recEnd);
                if (r.text) blocks.push(`[달력 일정 & 활동기록 ${s.recStart} ~ ${s.recEnd}${r.trimmed ? ' - 분량 때문에 항목별로 줄임' : ''}]\n${r.text}`);
            }
            if (s.useHandover && s.handoverText.trim()) {
                blocks.push(`[인수인계서 / 추가 업무 내역]\n${s.handoverText.trim()}`);
            }
            return blocks.join('\n\n');
        }

        function getEvalExampleText() {
            const use = document.getElementById('evalUseExample').checked;
            return use ? document.getElementById('evalExampleText').value.trim() : '';
        }

        function updateEvalSourceStates() {
            const s = evalDraft.sources;
            document.querySelectorAll('.eval-source').forEach(el => {
                const box = el.querySelector('.eval-source-check input');
                el.classList.toggle('is-off', !box.checked);
            });
            const months = getEvalFeedbackMonths(s.fbStart, s.fbEnd);
            document.getElementById('evalFbMeta').textContent = (s.fbStart && s.fbEnd && s.fbStart > s.fbEnd)
                ? '시작 월이 종료 월보다 늦습니다.'
                : (months.length ? `저장된 달 ${months.length}개: ${months.map(m => Number(m.slice(5)) + '월').join(', ')}` : '이 기간에 저장된 월별피드백이 없습니다.');
            const rec = s.useRecords ? buildEvalRecordsText(s.recStart, s.recEnd) : null;
            document.getElementById('evalRecMeta').textContent = rec
                ? (rec.text ? `기록한 날 ${rec.days}일${rec.trimmed ? ' · 분량이 많아 항목별로 줄여서 보냅니다' : ''}` : '이 기간에 기록이 없습니다.')
                : '체크하면 기간 안 기록을 모아 보냅니다. 기간이 길면 항목별로 줄여서 보냅니다.';
            document.getElementById('evalProjectsMeta').textContent = savingsProjects.length
                ? `등록된 과제 ${savingsProjects.length}개 (목표·실적 수치 포함)`
                : '등록된 개선/절감 과제가 없습니다.';
            const total = buildEvalSourceText().length + getEvalExampleText().length;
            const info = document.getElementById('evalSizeInfo');
            info.textContent = total
                ? `보낼 분량 약 ${total.toLocaleString()}자${total > EVAL_SIZE_WARN_CHARS ? '. 분량이 많아 생성이 오래 걸리거나 실패할 수 있습니다. 기간을 줄여 보세요.' : ''}`
                : '체크한 참고 자료에 내용이 없습니다.';
            info.classList.toggle('is-warn', total > EVAL_SIZE_WARN_CHARS || !total);
        }

        // ----- 카드 입력·버튼 처리 (이벤트 위임) -----
        function refreshEvalCounters() {
            document.querySelectorAll('#evalResults .eval-card').forEach(cardEl => {
                const found = findEvalCard(cardEl.dataset.cardId);
                if (!found) return;
                ['good', 'improve'].forEach(key => {
                    const meta = cardEl.querySelector(`[data-eval-meta="${key}"]`);
                    if (meta) meta.innerHTML = evalCounterHtml(key, found.card[key]);
                });
            });
        }

        function onEvalResultsInput(e) {
            const cardEl = e.target.closest('.eval-card');
            if (!cardEl) return;
            const found = findEvalCard(cardEl.dataset.cardId);
            if (!found) return;
            const key = e.target.dataset.evalField;
            if (key) {
                found.card[key] = e.target.value;
                const meta = cardEl.querySelector(`[data-eval-meta="${key}"]`);
                if (meta) meta.innerHTML = evalCounterHtml(key, e.target.value);
                persistEvalDraftSoon();
                return;
            }
            const qid = e.target.dataset.evalAnswer;
            if (qid) {
                const q = found.card.questions.find(x => x.id === qid);
                if (q) { q.a = e.target.value; persistEvalDraftSoon(); }
            }
        }

        function setEvalCardStatus(cardEl, text, type) {
            const el = cardEl && cardEl.querySelector('.eval-card-status');
            if (!el) return;
            el.textContent = text;
            el.className = 'ai-status eval-card-status' + (type ? ' ' + type : '');
        }

        function onEvalResultsClick(e) {
            const btn = e.target.closest('[data-eval-action]');
            if (!btn) return;
            const cardEl = btn.closest('.eval-card');
            const found = cardEl && findEvalCard(cardEl.dataset.cardId);
            if (!found) return;
            const action = btn.dataset.evalAction;
            if (action === 'copy') {
                copyEvalText(found.card[btn.dataset.field] || '', msg => setEvalCardStatus(cardEl, msg, 'success'));
            } else if (action === 'next-blank') {
                selectNextEvalBlank(cardEl.querySelector(`textarea[data-eval-field="${btn.dataset.field}"]`));
            } else if (action === 'preset') {
                const input = cardEl.querySelector('.eval-revise-input');
                input.value = btn.dataset.preset;
                input.focus();
            } else if (action === 'revise') {
                const instruction = cardEl.querySelector('.eval-revise-input').value.trim();
                if (!instruction) { setEvalCardStatus(cardEl, '어떻게 고칠지 적거나 위 버튼을 골라 주세요.', 'error'); return; }
                reviseEvalCard(found.card.id, instruction);
            } else if (action === 'apply-answers') {
                const answered = found.card.questions.filter(q => q.a.trim());
                if (!answered.length) { setEvalCardStatus(cardEl, '반영할 답변을 하나 이상 적어 주세요.', 'error'); return; }
                const instruction = '아래는 보완 코칭 질문에 대한 사용자의 답변입니다. 답변 내용을 근거로 good·improve의 [수치 입력 필요]·[보완 필요] 자리를 채우고 문장을 다듬으세요. ' +
                    '답변으로 해소된 질문은 questions에서 빼고, 여전히 부족한 부분만 coachingReason·questions에 남기세요. 답변에 없는 수치·사실은 지어내지 마세요.\n' +
                    answered.map((q, i) => `Q${i + 1}. ${q.q}\nA${i + 1}. ${q.a.trim()}`).join('\n');
                reviseEvalCard(found.card.id, instruction, true);
            } else if (action === 'delete') {
                confirmModal(`'${found.card.title || '제목 없는 항목'}' 항목을 삭제할까요?`, () => {
                    evalDraft.areas[found.areaId] = evalDraft.areas[found.areaId].filter(c => c.id !== found.card.id);
                    persistEvalDraftNow();
                    renderEvalResults();
                }, { confirmLabel: '삭제' });
            }
        }

        // 다음 빈칸([수치 입력 필요]·[보완 필요])을 선택해서 바로 고쳐 쓸 수 있게 함. 끝에 닿으면 처음부터 다시 찾음
        function selectNextEvalBlank(textarea) {
            if (!textarea) return;
            const text = textarea.value;
            const from = textarea.selectionEnd || 0;
            const re = new RegExp(EVAL_BLANK_RE.source, 'g');
            re.lastIndex = from;
            let m = re.exec(text);
            if (!m) { re.lastIndex = 0; m = re.exec(text); }
            if (!m) return;
            textarea.focus();
            textarea.setSelectionRange(m.index, m.index + m[0].length);
        }

        function copyEvalText(text, onDone) {
            const doCopy = () => {
                const done = () => onDone && onDone('복사했습니다. 워크데이에 붙여넣으세요.');
                if (navigator.clipboard && window.isSecureContext) {
                    navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text) && done());
                } else if (fallbackCopy(text)) {
                    done();
                }
            };
            const blanks = evalTextStats(text).blanks;
            if (blanks) {
                confirmModal(`아직 빈칸(수치 입력 필요·보완 필요) ${blanks}개가 남아 있습니다. 그대로 복사할까요?`, doCopy, { confirmLabel: '그대로 복사', safe: true });
            } else {
                doCopy();
            }
        }

        function fallbackCopy(text) {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.setAttribute('readonly', '');
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            let ok = false;
            try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
            ta.remove();
            return ok;
        }

        // ----- AI 요청 -----
        // 예전 서버가 혹시 받더라도 변경 없는 부분 저장으로만 처리되게 partial/recordsMonths를 함께 보냄(fetchAuthAction과 같은 이유)
        async function postEvalAction(action, payload) {
            const res = await fetch(GOOGLE_APPS_SCRIPT_URL, {
                method: 'POST',
                body: JSON.stringify({
                    action,
                    evalPayload: payload,
                    partial: true,
                    recordsMonths: [],
                    userApiKey: personalAiApiKey, ...getAuthFields()
                })
            });
            return res.json();
        }

        function getEvalAreaPayload() {
            const out = {};
            EVAL_AREAS.forEach(a => { out[a.id] = { ...evalDraft.areaSettings[a.id] }; });
            return out;
        }

        function generateEvalDraft() {
            if (!checkEditPermission()) return;
            readEvalSourceInputs();
            const statusEl = document.getElementById('evalStatus');
            const sourceText = buildEvalSourceText();
            if (!sourceText) {
                statusEl.textContent = '참고할 내용이 없습니다. 참고 자료를 체크하고 기간·내용을 확인해 주세요.';
                statusEl.className = 'ai-status error';
                return;
            }
            const hasCards = EVAL_AREAS.some(a => evalDraft.areas[a.id].length);
            if (hasCards) {
                confirmModal('지금 카드 내용(직접 고친 내용 포함)이 새 초안으로 바뀝니다. 계속할까요?', () => doGenerateEvalDraft(sourceText), { confirmLabel: '새로 생성', safe: true });
            } else {
                doGenerateEvalDraft(sourceText);
            }
        }

        async function doGenerateEvalDraft(sourceText) {
            const statusEl = document.getElementById('evalStatus');
            const loading = document.getElementById('evalLoading');
            evalGenerating = true;
            updateEvalAiAvailability();
            loading.style.display = 'block';
            statusEl.textContent = '';
            statusEl.className = 'ai-status';
            const stop = startStagedLoading(document.getElementById('evalLoadingMsg'), [
                { at: 0, text: '체크한 기록을 읽는 중입니다' },
                { at: 15, text: '영역별로 입증 가능한 성과를 나누는 중입니다' },
                { at: 40, text: '변화·정량 근거 중심으로 잘한 점과 개선할 점을 쓰는 중입니다' },
                { at: 75, text: '근거가 부족한 곳에 보완 코칭 질문을 붙이는 중입니다' },
                { at: 110, text: '기록에 없는 내용이 들어갔는지 검토하는 중입니다' }
            ], document.getElementById('evalLoadingElapsed'));
            try {
                const data = await postEvalAction('evalDraft', {
                    sourceText,
                    exampleText: getEvalExampleText(),
                    areas: getEvalAreaPayload(),
                    charLimit: evalDraft.charLimit
                });
                if (data.status === 'success' && data.areas && typeof data.areas === 'object') {
                    EVAL_AREAS.forEach(a => {
                        evalDraft.areas[a.id] = (Array.isArray(data.areas[a.id]) ? data.areas[a.id] : []).map(c => normalizeEvalCard({ ...c, id: undefined }));
                    });
                    evalDraft.generatedAt = new Date().toISOString();
                    persistEvalDraftNow();
                    renderEvalResults();
                    const total = EVAL_AREAS.reduce((n, a) => n + evalDraft.areas[a.id].length, 0);
                    statusEl.textContent = `초안 ${total}개 항목을 만들었습니다. 빈칸과 코칭 질문을 확인하세요.`;
                    statusEl.className = 'ai-status success';
                } else {
                    statusEl.textContent = data.message || '초안 생성에 실패했습니다.';
                    statusEl.className = 'ai-status error';
                }
            } catch (err) {
                console.error('종합평가 생성 오류:', err);
                statusEl.textContent = EVAL_NETWORK_ERROR_MSG;
                statusEl.className = 'ai-status error';
            } finally {
                stop();
                loading.style.display = 'none';
                evalGenerating = false;
                updateEvalAiAvailability();
            }
        }

        async function reviseEvalCard(cardId, instruction, isAnswer) {
            if (!checkEditPermission()) return;
            const found = findEvalCard(cardId);
            if (!found || evalBusyCards.has(cardId)) return;
            readEvalSourceInputs();
            const otherTitles = [];
            EVAL_AREAS.forEach(a => evalDraft.areas[a.id].forEach(c => {
                if (c.id !== cardId && c.title) otherTitles.push(`${a.label}: ${c.title}`);
            }));
            const { card } = found;
            evalBusyCards.add(cardId);
            rerenderEvalCard(cardId);
            let msg = '';
            let ok = false;
            try {
                const data = await postEvalAction('evalRevise', {
                    sourceText: buildEvalSourceText(),
                    exampleText: getEvalExampleText(),
                    charLimit: evalDraft.charLimit,
                    area: found.areaId,
                    card: { ...card, questions: card.questions.map(q => q.q) },
                    otherTitles,
                    instruction
                });
                if (data.status === 'success' && data.card) {
                    const now = findEvalCard(cardId);
                    if (now) {
                        Object.assign(now.card, normalizeEvalCard({ ...data.card, id: cardId }));
                        persistEvalDraftNow();
                    }
                    ok = true;
                    msg = isAnswer ? '답변을 반영했습니다.' : '이 항목을 다시 다듬었습니다.';
                } else {
                    msg = data.message || 'AI 수정에 실패했습니다.';
                }
            } catch (err) {
                console.error('종합평가 카드 수정 오류:', err);
                msg = EVAL_NETWORK_ERROR_MSG;
            } finally {
                evalBusyCards.delete(cardId);
                rerenderEvalCard(cardId);
                const el = document.querySelector(`#evalResults .eval-card[data-card-id="${CSS.escape(cardId)}"]`);
                setEvalCardStatus(el, msg, ok ? 'success' : 'error');
                if (!ok && el && !isAnswer) el.querySelector('.eval-revise-input').value = instruction;
            }
        }

        function buildEvalTextForScript() {
            return EVAL_AREAS.map(a => {
                const cards = evalDraft.areas[a.id];
                if (!cards.length) return '';
                return `■ ${a.label}\n` + cards.map((c, i) =>
                    `${i + 1}. ${c.title}\n[잘한 점]\n${c.good}\n[부족한 점 및 개선할 점]\n${c.improve}`).join('\n\n');
            }).filter(Boolean).join('\n\n');
        }

        async function generateEvalScript() {
            if (!checkEditPermission()) return;
            const statusEl = document.getElementById('evalScriptStatus');
            const evalText = buildEvalTextForScript();
            if (!evalText) {
                statusEl.textContent = '먼저 종합평가 초안을 만들어 주세요.';
                statusEl.className = 'ai-status error';
                return;
            }
            const btn = document.getElementById('evalScriptBtn');
            evalScriptBusy = true;
            btn.disabled = true;
            btn.innerHTML = `${icon('file-text')}스크립트 작성 중...`;
            statusEl.textContent = '';
            statusEl.className = 'ai-status';
            try {
                const data = await postEvalAction('evalScript', { evalText });
                if (data.status === 'success' && typeof data.script === 'string') {
                    evalDraft.script = data.script.trim();
                    document.getElementById('evalScriptText').value = evalDraft.script;
                    updateEvalScriptCount();
                    persistEvalDraftNow();
                    statusEl.textContent = '발표 스크립트를 만들었습니다.';
                    statusEl.className = 'ai-status success';
                } else {
                    statusEl.textContent = data.message || '스크립트 생성에 실패했습니다.';
                    statusEl.className = 'ai-status error';
                }
            } catch (err) {
                console.error('발표 스크립트 오류:', err);
                statusEl.textContent = EVAL_NETWORK_ERROR_MSG;
                statusEl.className = 'ai-status error';
            } finally {
                evalScriptBusy = false;
                btn.innerHTML = `${icon('file-text')}발표 스크립트 생성`;
                updateEvalAiAvailability();
            }
        }

        function updateEvalScriptCount() {
            const el = document.getElementById('evalScriptCount');
            if (el) el.textContent = `${(evalDraft.script || '').length.toLocaleString()}자`;
        }

        function copyEvalScript() {
            const statusEl = document.getElementById('evalScriptStatus');
            copyEvalText(document.getElementById('evalScriptText').value, msg => {
                statusEl.textContent = msg;
                statusEl.className = 'ai-status success';
            });
        }

        // 입력 이벤트는 한 번만 연결(화면을 다시 그려도 컨테이너는 그대로라 위임으로 처리)
        (function initEvalEvents() {
            const root = document.querySelector('.eval-container');
            if (!root) return;
            root.querySelectorAll('[data-eval-setting]').forEach(el => {
                el.addEventListener(el.tagName === 'TEXTAREA' || el.type === 'number' ? 'input' : 'change', onEvalSettingChange);
            });
            ['evalUseExample', 'evalExampleText'].forEach(id => {
                const el = document.getElementById(id);
                el.addEventListener(el.tagName === 'TEXTAREA' ? 'input' : 'change', updateEvalSourceStates);
            });
            document.getElementById('evalCountRows').addEventListener('change', e => {
                const modeArea = e.target.dataset.evalAreaMode;
                const countArea = e.target.dataset.evalAreaCount;
                if (modeArea) {
                    evalDraft.areaSettings[modeArea].mode = e.target.value === 'fixed' ? 'fixed' : 'auto';
                    const num = document.querySelector(`[data-eval-area-count="${modeArea}"]`);
                    num.disabled = e.target.value !== 'fixed';
                } else if (countArea) {
                    const n = Math.min(EVAL_MAX_COUNT, Math.max(1, parseInt(e.target.value, 10) || 1));
                    e.target.value = n;
                    evalDraft.areaSettings[countArea].count = n;
                } else {
                    return;
                }
                persistEvalDraftSoon();
            });
            const results = document.getElementById('evalResults');
            results.addEventListener('input', onEvalResultsInput);
            results.addEventListener('click', onEvalResultsClick);
            results.addEventListener('keydown', e => {
                if (e.key === 'Enter' && !e.isComposing && e.target.classList.contains('eval-revise-input')) {
                    e.target.closest('.eval-card').querySelector('[data-eval-action="revise"]').click();
                }
            });
            document.getElementById('evalScriptText').addEventListener('input', e => {
                evalDraft.script = e.target.value;
                updateEvalScriptCount();
                persistEvalDraftSoon();
            });
        })();
