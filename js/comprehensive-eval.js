        // ===== 종합평가 (AI 도우미 > 종합평가) =====
        // 체크한 기록(월별피드백·달력&활동기록·개선과제·인수인계서)을 근거로 워크데이 본인평가 초안을 4대 영역 카드로 만들고,
        // 카드마다 직접 수정·AI 수정·코칭 답변 반영·복사를 제공함. 영역별로 외부 AI(ChatGPT·Claude 등)에 붙여넣을 명령어를
        // 만들어 주고, 그 답(JSON)을 붙여넣으면 해당 영역 카드로 가져옴. 상태는 evalDraft(js/main.js)에 저장되고 동기화됨.
        // 타인 작성 예시는 남의 평가라서 저장하지 않고 화면(입력칸)에만 둠
        const EVAL_AREAS = [
            { id: 'kpi', label: 'KPI', hint: '주요 업무에서 바꾼 것(As-was → To-be)과 본인 역할',
                criteria: '주요 업무/사업에서 변화시킨 내용(As-was → As-is → To-be, 전년 동기 또는 과거 추이 대비), 기존 방식에서 벗어나 새롭게 바꾸거나 시도한 내역, KPI 달성을 위한 구체적 전략 수립·실행과 그 결과에 대한 자기 평가, 그 과정에서 본인이 주도한 역할의 명확성과 구체성.' },
            { id: 'competency', label: '핵심역량', hint: '높은 목표에 필요한 역량 정의·실행·협력',
                criteria: '미래의 새로운 영역을 발굴·확장하기 위해 높은 목표를 세우고 필요한 역량을 정의한 내용, 그 역량을 키우려고 실행한 구체적 활동, 진행 중인 업무를 효율·효과적으로 개선한 추진 내용과 성과의 근거, 한 단계 높은 성과를 위해 본인·조직·외부 환경이 함께 움직이도록 협력한 사례.' },
            { id: 'growth', label: '인재육성/성장계획', hint: '본인 성장계획 실행과 동료·후배 육성',
                criteria: '(잡멘토 기준 - 직책자·어쏘 기준 제외) 높은 목표(OKR) 달성을 위한 본인의 성장계획과 실제 실행 활동, 구성원(동료·후배) 육성을 위한 구체적 계획과 실제 실행 활동(멘토링, 노하우 전수, 업무 기준 정립 지원 등).' },
            { id: 'corevalue', label: '핵심가치', hint: '인사주요제도 6가지 내재화 사례',
                criteria: '(팀원 기준 - 직책자 기준 제외) 대웅 인사주요제도 6가지(인수인계서, 거현량, 월별피드백, 직무급, CDP, 인턴십(Probation)) 중 본인이 스스로 내재화해 실제로 실행한 구체적 사례, 이를 통해 Win-Win-Win(일 할 맛 나는 회사, 일 잘하는 회사, 직원이 성장하는 회사)을 실현한 행동 근거, 제도를 실행하며 발견한 부족한 부분에 대한 문제의식과 제도별 변화/개선 사례.' }
        ];
        const EVAL_MAX_COUNT = 6;
        // 기록에 없는 수치·근거를 AI가 비워 둔 자리. 복사 전에 남아 있으면 경고함
        const EVAL_BLANK_RE = /\[(?:수치 입력 필요|보완 필요)[^\]]*\]/g;
        // 한 번에 보내는 분량. 활동기록 원본은 이 안에 들어가도록 항목별 길이를 줄여서 보냄
        const EVAL_RECORDS_MAX_CHARS = 40000;
        const EVAL_SIZE_WARN_CHARS = 80000;
        const EVAL_REVISE_PRESETS = ['더 정량적으로 다듬기', '분량 축소', '변화/전환 강조'];

        let evalGenerating = false;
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
            // 작성 양식: 공통(common) + 영역별(비우면 공통 사용). 잘한 점·개선할 점 양식을 따로 둠
            const fm = (evalDraft.formats && typeof evalDraft.formats === 'object') ? evalDraft.formats : {};
            evalDraft.formats = {};
            ['common', ...EVAL_AREAS.map(a => a.id)].forEach(key => {
                const v = (fm[key] && typeof fm[key] === 'object') ? fm[key] : {};
                evalDraft.formats[key] = {
                    good: typeof v.good === 'string' ? v.good : '',
                    improve: typeof v.improve === 'string' ? v.improve : ''
                };
            });
            evalDraft.sources.useFormat = !!evalDraft.sources.useFormat;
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
            document.getElementById('evalUseFormat').checked = !!s.useFormat;
            renderEvalFormatAreas();
            document.querySelectorAll('#evalFormatBody [data-eval-format]').forEach(ta => {
                ta.value = evalDraft.formats[ta.dataset.evalFormat][ta.dataset.evalFormatField] || '';
            });
            renderEvalCountRows();
            renderEvalResults();
            updateEvalSourceStates();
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
                        <div class="eval-area-actions">
                            <button type="button" class="ai-copy-btn" data-eval-prompt="copy" data-area="${a.id}">${icon('copy')}명령어 복사</button>
                            <button type="button" class="ai-copy-btn" data-eval-prompt="file" data-area="${a.id}">${icon('download')}파일로 저장</button>
                            <button type="button" class="ai-copy-btn" data-eval-prompt="paste" data-area="${a.id}" aria-expanded="false" aria-controls="evalPaste-${a.id}">${icon('clipboard-paste')}결과 붙여넣기</button>
                        </div>
                        <div class="eval-paste" id="evalPaste-${a.id}" hidden>
                            <textarea class="eval-textarea eval-paste-text" maxlength="100000" aria-label="${escapeHtml(a.label)} AI 답변"
                                placeholder="외부 AI가 준 답(JSON)을 그대로 붙여넣으세요"></textarea>
                            <div class="eval-paste-actions">
                                <button type="button" class="ai-revise-btn" data-eval-prompt="import" data-area="${a.id}">카드로 가져오기</button>
                                <button type="button" class="ai-copy-btn" data-eval-prompt="close" data-area="${a.id}">닫기</button>
                            </div>
                        </div>
                    </div>`;
            }).join('');
        }

        function renderEvalFormatAreas() {
            document.getElementById('evalFormatAreas').innerHTML = EVAL_AREAS.map(a => `
                <div class="eval-format-area">
                    <span class="eval-format-area-name">${escapeHtml(a.label)}</span>
                    <label class="eval-format-label">잘한 점 양식
                        <textarea class="eval-textarea eval-format-text" data-eval-format="${a.id}" data-eval-format-field="good" maxlength="5000" placeholder="비워 두면 공통 양식 사용"></textarea>
                    </label>
                    <label class="eval-format-label">부족한 점 및 개선할 점 양식
                        <textarea class="eval-textarea eval-format-text" data-eval-format="${a.id}" data-eval-format-field="improve" maxlength="5000" placeholder="비워 두면 공통 양식 사용"></textarea>
                    </label>
                </div>`).join('');
        }

        // 그 영역에 쓸 양식. 영역별 칸이 비어 있으면 공통 양식을 씀. 양식 사용을 끄거나 둘 다 비면 null
        function getEvalFormat(areaId) {
            if (!evalDraft.sources.useFormat) return null;
            const own = evalDraft.formats[areaId] || {};
            const common = evalDraft.formats.common;
            const good = (own.good || '').trim() || (common.good || '').trim();
            const improve = (own.improve || '').trim() || (common.improve || '').trim();
            return (good || improve) ? { good, improve } : null;
        }

        function buildEvalFormatBlock(fmt) {
            if (!fmt) return '';
            return [
                '[작성 양식 - 반드시 지킬 것]',
                "good(잘한 점)과 improve(부족한 점 및 개선할 점)는 아래 양식의 소제목·순서·기호·줄바꿈을 그대로 유지하고 각 칸의 내용만 채웁니다. 소제목을 추가·삭제·변경하거나 순서를 바꾸지 않습니다. [참고 자료]에 근거가 없는 칸은 '[보완 필요]'로 둡니다. [타인 작성 예시]가 있더라도 형식은 이 양식을 우선합니다.",
                fmt.good ? `<잘한 점(good) 양식>\n${fmt.good}` : '',
                fmt.improve ? `<부족한 점 및 개선할 점(improve) 양식>\n${fmt.improve}` : ''
            ].filter(Boolean).join('\n');
        }

        // 앱 AI(서버)로 보낼 때는 Code.gs를 바꾸지 않도록 참고 자료 앞에 양식 블록을 붙여 보냄.
        // 한 번에 4개 영역을 만들 때 영역마다 양식이 다르면 영역 이름을 붙여 나눠 적음
        function buildEvalAppFormatPrefix(areaId) {
            if (areaId) {
                const b = buildEvalFormatBlock(getEvalFormat(areaId));
                return b ? b + '\n\n' : '';
            }
            const fmts = EVAL_AREAS.map(a => ({ a, f: getEvalFormat(a.id) }));
            if (!fmts.some(x => x.f)) return '';
            const same = fmts.every(x => JSON.stringify(x.f) === JSON.stringify(fmts[0].f));
            if (same) return buildEvalFormatBlock(fmts[0].f) + '\n\n';
            return fmts.filter(x => x.f).map(x => `(${x.a.label} 영역)\n` + buildEvalFormatBlock(x.f)).join('\n\n') + '\n\n';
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
                        <div class="eval-coaching-actions">
                            <button type="button" class="ai-copy-btn" data-eval-action="coach-prompt" title="코칭 질문·답변을 담아 외부 AI에 붙여넣을 명령어를 복사합니다">${icon('copy')}코칭 답변 포함 명령어 복사</button>
                            <button type="button" class="ai-copy-btn eval-ai-btn" data-eval-action="apply-answers"${busy ? ' disabled' : ''}>앱 AI로 답변 반영</button>
                        </div>` : ''}
                    </div>` : ''}
                    <div class="eval-revise">
                        <div class="eval-revise-presets">
                            ${EVAL_REVISE_PRESETS.map(p => `<button type="button" class="quick-preset-btn" data-eval-action="preset" data-preset="${escapeHtml(p)}">${escapeHtml(p)}</button>`).join('')}
                        </div>
                        <div class="ai-revise-row">
                            <input type="text" class="ai-revise-input eval-revise-input" placeholder="이 항목만 어떻게 고칠지 적어 주세요" aria-label="AI 수정 요청">
                            <button type="button" class="ai-copy-btn" data-eval-action="revise-prompt" title="외부 AI에 붙여넣을 이 항목 수정 명령어를 복사합니다">${icon('copy')}수정 명령어 복사</button>
                            <button type="button" class="ai-revise-btn eval-ai-btn" data-eval-action="revise"${busy ? ' disabled' : ''}>${icon('refresh-cw')}${busy ? '수정 중...' : '앱 AI로 수정'}</button>
                        </div>
                        <button type="button" class="ai-copy-btn eval-card-paste-toggle" data-eval-action="paste-toggle" aria-expanded="false"${busy ? ' disabled' : ''}>${icon('clipboard-paste')}이 항목 결과 붙여넣기</button>
                        <div class="eval-paste eval-card-paste" hidden>
                            <textarea class="eval-textarea eval-paste-text" maxlength="30000" aria-label="이 항목 AI 답변"
                                placeholder="외부 AI가 준 답(JSON)을 그대로 붙여넣으세요. 이 항목만 바뀝니다."></textarea>
                            <div class="eval-paste-actions">
                                <button type="button" class="ai-revise-btn" data-eval-action="paste-apply">이 항목에 적용</button>
                                <button type="button" class="ai-copy-btn" data-eval-action="paste-toggle">닫기</button>
                            </div>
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
            if (!serverSupportsEvalDraft) reason = '서버가 아직 종합평가를 지원하지 않아 앱 AI 생성·수정은 쓸 수 없습니다. 영역별 명령어 복사는 그대로 쓸 수 있습니다.';
            else if (!hasKey) reason = '앱 AI 생성·수정은 환경설정 탭에서 AI API 키를 넣어야 쓸 수 있습니다. 영역별 명령어 복사는 키 없이 쓸 수 있습니다.';
            msg.textContent = reason;
            msg.style.display = reason ? '' : 'none';
            const enabled = !reason;
            document.getElementById('evalGenerateBtn').disabled = !enabled || evalGenerating;
            document.querySelectorAll('.eval-container .eval-ai-btn').forEach(btn => {
                const card = btn.closest('.eval-card');
                const busyCard = card && evalBusyCards.has(card.dataset.cardId);
                btn.disabled = !enabled || evalGenerating || busyCard;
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
            s.useFormat = document.getElementById('evalUseFormat').checked;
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
            } else if (action === 'revise-prompt') {
                const instruction = cardEl.querySelector('.eval-revise-input').value.trim();
                if (!instruction) { setEvalCardStatus(cardEl, '어떻게 고칠지 적거나 위 버튼을 골라 주세요.', 'error'); return; }
                readEvalSourceInputs();
                copyPlainText(buildEvalRevisePrompt(found, instruction, false),
                    () => setEvalCardStatus(cardEl, EVAL_PROMPT_COPIED_MSG, 'success'),
                    () => setEvalCardStatus(cardEl, '복사하지 못했습니다. 브라우저의 클립보드 권한을 확인해 주세요.', 'error'));
            } else if (action === 'coach-prompt') {
                readEvalSourceInputs();
                const instruction = cardEl.querySelector('.eval-revise-input').value.trim();
                copyPlainText(buildEvalRevisePrompt(found, instruction, true),
                    () => setEvalCardStatus(cardEl, `${EVAL_PROMPT_COPIED_MSG} 답을 받으면 아래 [이 항목 결과 붙여넣기]에 넣으세요.`, 'success'),
                    () => setEvalCardStatus(cardEl, '복사하지 못했습니다. 브라우저의 클립보드 권한을 확인해 주세요.', 'error'));
            } else if (action === 'paste-toggle') {
                const box = cardEl.querySelector('.eval-card-paste');
                box.hidden = !box.hidden;
                cardEl.querySelector('.eval-card-paste-toggle').setAttribute('aria-expanded', String(!box.hidden));
                if (!box.hidden) box.querySelector('textarea').focus();
            } else if (action === 'paste-apply') {
                if (!checkEditPermission()) return;
                if (evalBusyCards.has(found.card.id)) return;
                const cards = parseEvalExternalCards(cardEl.querySelector('.eval-card-paste textarea').value, found.areaId);
                if (!cards || !cards.length) {
                    setEvalCardStatus(cardEl, '답을 읽지 못했습니다. AI 답의 JSON 코드 블록 전체({ 부터 } 까지)를 붙여넣었는지 확인해 주세요.', 'error');
                    return;
                }
                Object.assign(found.card, { ...cards[0], id: found.card.id });
                persistEvalDraftNow();
                rerenderEvalCard(found.card.id);
                const el = document.querySelector(`#evalResults .eval-card[data-card-id="${CSS.escape(found.card.id)}"]`);
                setEvalCardStatus(el, cards.length > 1 ? '첫 번째 결과로 이 항목을 바꿨습니다. (답에 항목이 여러 개 있었습니다)' : '붙여넣은 결과로 이 항목을 바꿨습니다.', 'success');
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
            const doCopy = () => copyPlainText(text, () => onDone && onDone('복사했습니다. 워크데이에 붙여넣으세요.'));
            const blanks = evalTextStats(text).blanks;
            if (blanks) {
                confirmModal(`아직 빈칸(수치 입력 필요·보완 필요) ${blanks}개가 남아 있습니다. 그대로 복사할까요?`, doCopy, { confirmLabel: '그대로 복사', safe: true });
            } else {
                doCopy();
            }
        }

        function copyPlainText(text, onOk, onFail) {
            const fail = () => onFail && onFail();
            if (navigator.clipboard && window.isSecureContext) {
                navigator.clipboard.writeText(text).then(() => onOk && onOk(), () => (fallbackCopy(text) ? onOk && onOk() : fail()));
            } else if (fallbackCopy(text)) {
                if (onOk) onOk();
            } else {
                fail();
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

        // ----- 외부 AI용 명령어 (영역별) -----
        // 앱의 무료 AI 대신 사용자가 쓰는 AI(ChatGPT·Claude·Gemini 등)에 붙여넣을 명령어를 만듦. 서버를 거치지 않음.
        // 답은 JSON 코드 블록으로 받게 해서, [결과 붙여넣기]로 그대로 해당 영역 카드로 가져올 수 있게 함
        const EVAL_PROMPT_COPIED_MSG = '복사했습니다. 회사 보안 정책상 허용된 AI에만 붙여넣으세요.';
        const EVAL_BLANK_NUMBER = '[수치 입력 필요: 예) OO% 개선]';

        function buildEvalPrinciples() {
            return [
                '[핵심 운영 원칙 및 환각 방지 규칙]',
                '1. 변화 중심: 단순 달성률이나 업무 나열이 아니라 이전(As-was/As-is) 대비 무엇이 어떻게 달라졌는가(To-be)를 중심으로 서술합니다.',
                `2. 정량 중심: 수치, 비교 데이터, 전환 전후의 객관적 근거를 반드시 포함합니다. [참고 자료]에 없는 수치는 절대 지어내지 말고 '${EVAL_BLANK_NUMBER}' 형태로 비워 둔 뒤 보완 코칭에서 질문합니다.`,
                '3. 성장 중심: 실패나 부족했던 지점에서도 단순 반성이 아니라 학습, 문제의식, 실행 방식의 전환이 드러나야 합니다.',
                "4. 절대 금지 표현: '열심히 했다', '고생했다', '의미 있었다', '잘하고 있다'처럼 정량·사실 근거 없는 추상적 미화 표현은 쓰지 않습니다.",
                "5. 기여도 명확화: 팀 성과를 개인 성과처럼 쓰지 않고, 본인이 주도적으로 설계·실행한 '개인 기여'와 '팀 기여'를 구분합니다.",
                '6. 타인 작성 예시 격리: [타인 작성 예시]가 있으면 문장 구조, 개조식/서술식 형식, 논리 전개 순서(현상→원인→전략→정량결과), 어조만 참고하고 업무 내용·프로젝트명·수치·조직명·설비명 등 사실 정보는 한 글자도 섞지 않습니다.',
                "7. 코칭 톤: 기준은 단호하게, 표현은 설명형·완충형으로 씁니다. 근거가 부족한 항목은 coachingReason을 '현재 초안은 평가 설득력이 부족합니다. 이유는 다음과 같습니다.'로 시작해 이유를 짚고, questions에 사용자가 채워야 할 구체적 수치·사례 질문을 씁니다. 근거가 충분하면 coachingReason은 빈 문자열, questions는 빈 배열로 둡니다.",
                '8. 모든 초안은 인수인계서 - 월별피드백 - 종합평가의 흐름이 일치(Align)하도록 씁니다.'
            ].join('\n');
        }

        function buildEvalCommonTail() {
            const parts = [];
            const ex = getEvalExampleText();
            if (ex) parts.push(`[타인 작성 예시 - 문장 구조·형식·논리 전개 순서·어조만 참고하고, 내용·수치·명칭은 절대 쓰지 말 것]\n${ex}`);
            const src = buildEvalSourceText();
            parts.push(`[참고 자료 - 사실 근거는 여기에서만 가져올 것]\n${src || '(선택된 참고 자료 없음)'}`);
            return parts.join('\n\n');
        }

        function buildEvalAreaPrompt(areaId) {
            const area = EVAL_AREAS.find(a => a.id === areaId);
            const st = evalDraft.areaSettings[areaId];
            const others = EVAL_AREAS.filter(a => a.id !== areaId);
            const usedTitles = [];
            others.forEach(a => evalDraft.areas[a.id].forEach(c => { if (c.title) usedTitles.push(`- ${a.label}: ${c.title}`); }));
            const countRule = st.mode === 'fixed'
                ? `정확히 ${st.count}개 항목을 씁니다. 근거가 부족한 항목은 억지로 채우지 말고 빈약한 부분을 '[보완 필요]'로 표시하고 보완 코칭 질문으로 무엇이 필요한지 묻습니다.`
                : `[참고 자료]에서 실제로 입증 가능한 독립적 성과/역량/활동 단위로만 1~${EVAL_MAX_COUNT}개 항목을 씁니다. 항목 수를 늘리려고 없는 경험을 만들거나 하나의 성과를 억지로 쪼개지 않습니다. 근거가 하나뿐이면 1개만 씁니다.`;
            const limit = evalDraft.charLimit ? `\n- good과 improve는 각각 공백 포함 ${evalDraft.charLimit}자를 넘기지 않습니다.` : '';
            return [
                '당신은 대웅제약·대웅그룹의 평가 기준과 성장 철학을 대변하는 「대웅 성장 파트너(DW Evaluation Partner)」입니다.',
                `아래 [참고 자료](내 업무 기록)를 바탕으로 워크데이(Workday) 종합평가 본인평가 중 「${area.label}」 영역 초안과 보완 코칭을 작성해 주세요. 저는 잡멘토(비직책자, 팀원)입니다.`,
                '',
                buildEvalPrinciples(),
                '',
                `[이번에 쓸 영역: ${area.label} - 잡멘토(팀원) 평가 기준]`,
                area.criteria,
                '',
                '[다른 영역과 중복 금지]',
                `이 평가에는 ${others.map(a => a.label).join(', ')} 영역이 따로 있습니다. 그 영역에 더 잘 맞는 성과·사례는 여기에 쓰지 말고, 같은 성과를 이 영역의 두 항목에 반복하지도 마세요.`,
                usedTitles.length ? `이미 다른 영역에 쓴 항목(이 내용과 겹치지 않게 할 것):\n${usedTitles.join('\n')}` : '',
                '',
                '[항목 수]',
                countRule,
                '',
                '[항목별 작성 방식]',
                '- title: 워크데이 목표란에 넣을 항목 제목(목표명). 한 줄.',
                '- good: 잘한 점. 변화(As-was→To-be)·정량 근거·본인 기여가 드러나게.',
                '- improve: 부족한 점 및 개선할 점. 한계 인식 + 학습·전환 + 다음 실행 방식.',
                '- grade: 추천 본인평가 등급(짧게). gradeReason: 그 등급을 추천하는 근거 1~3문장.',
                '- coachingReason, questions: 위 7번 규칙대로.',
                `- 워크데이에 그대로 붙여넣을 순수 텍스트로 쓰고, 마크다운 기호(**, #)는 쓰지 않습니다.${limit}`,
                '',
                buildEvalFormatBlock(getEvalFormat(areaId)),
                '',
                '[출력 형식 - 반드시 지킬 것]',
                '설명 없이 아래 형식의 JSON 코드 블록 하나만 답하세요. 문자열 안의 줄바꿈은 \\n으로 씁니다.',
                '```json',
                '{"cards":[{"title":"","good":"","improve":"","grade":"","gradeReason":"","coachingReason":"","questions":[""]}]}',
                '```',
                '',
                buildEvalCommonTail()
            ].filter((line, i, arr) => !(line === '' && arr[i - 1] === '')).join('\n');
        }

        // 카드 1개 수정 명령어. withCoaching이면 코칭 이유·질문·내 답변을 함께 담아 빈칸을 채우게 함.
        // 답은 카드 1개짜리 JSON으로 받아 카드의 [이 항목 결과 붙여넣기]로 그 카드만 바꿀 수 있게 함
        function buildEvalRevisePrompt(found, instruction, withCoaching) {
            const area = EVAL_AREAS.find(a => a.id === found.areaId);
            const c = found.card;
            const limit = evalDraft.charLimit ? `\n- good과 improve는 각각 공백 포함 ${evalDraft.charLimit}자를 넘기지 않습니다.` : '';
            const others = [];
            EVAL_AREAS.forEach(a => evalDraft.areas[a.id].forEach(x => { if (x.id !== c.id && x.title) others.push(`- ${a.label}: ${x.title}`); }));
            const task = [];
            if (withCoaching) {
                task.push('아래 [보완 코칭]의 질문에 대한 제 답변을 근거로 good·improve의 [수치 입력 필요]·[보완 필요] 자리를 채우고 문장을 다듬어 주세요.',
                    '답변으로 해소된 질문은 questions에서 빼고, 여전히 부족한 부분만 coachingReason·questions에 남기세요. 미답변 질문은 그대로 두거나 더 구체적으로 다시 물어 주세요.',
                    '답변·[참고 자료]에 없는 수치·사실은 지어내지 마세요. 답변이 반영되면 grade·gradeReason도 다시 판단해 주세요.');
            }
            if (instruction) task.push(`추가 수정 요청: ${instruction}`);
            if (!task.length) task.push('현재 항목을 평가 원칙에 맞게 다듬어 주세요.');
            const coaching = withCoaching ? [
                '',
                '[보완 코칭]',
                `코칭 이유: ${c.coachingReason || '(없음)'}`,
                ...c.questions.map((q, i) => `Q${i + 1}. ${q.q}\nA${i + 1}. ${q.a.trim() || '(미답변)'}`)
            ] : [];
            return [
                '당신은 대웅제약·대웅그룹의 평가 기준과 성장 철학을 대변하는 「대웅 성장 파트너(DW Evaluation Partner)」입니다.',
                `워크데이 종합평가 본인평가(잡멘토·팀원) 「${area.label}」 영역의 항목 하나를 다듬어 주세요. 요청에 없는 부분은 최대한 유지하세요.`,
                '',
                buildEvalPrinciples(),
                '',
                `[${area.label} 평가 기준]`,
                area.criteria,
                '',
                '[이번 작업]',
                ...task,
                '',
                '[현재 항목]',
                `제목(title): ${c.title}`,
                `잘한 점(good):\n${c.good}`,
                `부족한 점 및 개선할 점(improve):\n${c.improve}`,
                `추천 등급(grade): ${c.grade || '(없음)'}`,
                `등급 근거(gradeReason): ${c.gradeReason || '(없음)'}`,
                ...coaching,
                ...(others.length ? ['', '[다른 항목 제목 - 이 내용과 겹치지 않게 할 것]', ...others] : []),
                ...(getEvalFormat(found.areaId) ? ['', buildEvalFormatBlock(getEvalFormat(found.areaId))] : []),
                '',
                '[출력 형식 - 반드시 지킬 것]',
                `설명 없이 아래 형식의 JSON 코드 블록 하나만 답하세요. 문자열 안의 줄바꿈은 \\n으로 쓰고, 마크다운 기호(**, #)는 쓰지 않습니다.${limit}`,
                '```json',
                '{"cards":[{"title":"","good":"","improve":"","grade":"","gradeReason":"","coachingReason":"","questions":[""]}]}',
                '```',
                '',
                buildEvalCommonTail()
            ].join('\n');
        }

        function setEvalPromptStatus(text, type) {
            const el = document.getElementById('evalPromptStatus');
            el.textContent = text;
            el.className = 'ai-status' + (type ? ' ' + type : '');
        }

        function downloadEvalPrompt(areaId, text) {
            const area = EVAL_AREAS.find(a => a.id === areaId);
            const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `종합평가_${area.label.replace(/\//g, '_')}_명령어.txt`;
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        }

        // 외부 AI 답에서 카드 배열을 꺼냄. 코드 블록 표시·앞뒤 설명이 섞여 있어도 첫 { 또는 [ 부터 마지막 } 또는 ] 까지 읽음.
        // {"cards":[...]}, 카드 배열, {"kpi":[...]}처럼 영역 키로 준 경우, 카드 하나만 준 경우를 모두 받아줌
        function parseEvalExternalCards(raw, areaId) {
            const text = String(raw || '').replace(/```(?:json)?/gi, '').replace(/[“”]/g, '"').trim();
            const starts = [text.indexOf('{'), text.indexOf('[')].filter(i => i !== -1);
            if (!starts.length) return null;
            const first = Math.min(...starts);
            const last = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
            if (last <= first) return null;
            let data;
            try { data = JSON.parse(text.slice(first, last + 1)); } catch (err) { return null; }
            let list = null;
            if (Array.isArray(data)) list = data;
            else if (data && Array.isArray(data.cards)) list = data.cards;
            else if (data && Array.isArray(data[areaId])) list = data[areaId];
            else if (data && typeof data === 'object' && (data.title || data.good || data.improve)) list = [data];
            if (!list) return null;
            const str = (v, max) => (typeof v === 'string' ? v : (v == null ? '' : String(v))).slice(0, max).trim();
            return list.filter(c => c && typeof c === 'object').slice(0, EVAL_MAX_COUNT).map(c => normalizeEvalCard({
                title: str(c.title, 300), good: str(c.good, 6000), improve: str(c.improve, 6000),
                grade: str(c.grade, 30), gradeReason: str(c.gradeReason, 1500), coachingReason: str(c.coachingReason, 3000),
                questions: (Array.isArray(c.questions) ? c.questions : []).slice(0, 8)
                    .map(q => str(q && typeof q === 'object' ? q.q : q, 600)).filter(Boolean)
            })).filter(c => c.title || c.good || c.improve);
        }

        function importEvalAreaResult(areaId, box) {
            if (!checkEditPermission()) return;
            const area = EVAL_AREAS.find(a => a.id === areaId);
            const ta = box.querySelector('.eval-paste-text');
            const cards = parseEvalExternalCards(ta.value, areaId);
            if (!cards || !cards.length) {
                setEvalPromptStatus(`${area.label}: 답을 카드로 읽지 못했습니다. AI 답의 JSON 코드 블록 전체({ 부터 } 까지)를 붙여넣었는지 확인해 주세요.`, 'error');
                return;
            }
            const apply = () => {
                evalDraft.areas[areaId] = cards;
                evalDraft.generatedAt = new Date().toISOString();
                persistEvalDraftNow();
                renderEvalResults();
                ta.value = '';
                box.hidden = true;
                const toggle = document.querySelector(`[data-eval-prompt="paste"][data-area="${areaId}"]`);
                if (toggle) toggle.setAttribute('aria-expanded', 'false');
                setEvalPromptStatus(`${area.label} 카드 ${cards.length}개를 가져왔습니다. 빈칸과 코칭 질문을 확인하세요.`, 'success');
            };
            if (evalDraft.areas[areaId].length) {
                confirmModal(`지금 ${area.label} 카드 ${evalDraft.areas[areaId].length}개(직접 고친 내용 포함)가 붙여넣은 결과로 바뀝니다. 계속할까요?`, apply, { confirmLabel: '바꾸기', safe: true });
            } else {
                apply();
            }
        }

        function onEvalPromptClick(e) {
            const btn = e.target.closest('[data-eval-prompt]');
            if (!btn) return;
            const areaId = btn.dataset.area;
            const area = EVAL_AREAS.find(a => a.id === areaId);
            if (!area) return;
            const kind = btn.dataset.evalPrompt;
            const box = document.getElementById(`evalPaste-${areaId}`);
            if (kind === 'copy' || kind === 'file') {
                readEvalSourceInputs();
                if (!buildEvalSourceText()) {
                    setEvalPromptStatus('참고할 내용이 없습니다. 참고 자료를 체크하고 기간·내용을 확인해 주세요.', 'error');
                    return;
                }
                const prompt = buildEvalAreaPrompt(areaId);
                if (kind === 'file') {
                    downloadEvalPrompt(areaId, prompt);
                    setEvalPromptStatus(`${area.label} 명령어를 파일로 저장했습니다. AI 채팅에 첨부하고 "첨부한 명령어대로 작성해 줘"라고 보내세요. 회사 보안 정책상 허용된 AI에만 올리세요.`, 'success');
                } else {
                    copyPlainText(prompt,
                        () => setEvalPromptStatus(`${area.label} 명령어(${prompt.length.toLocaleString()}자)를 복사했습니다. 회사 보안 정책상 허용된 AI에만 붙여넣으세요.`, 'success'),
                        () => setEvalPromptStatus('복사하지 못했습니다. [파일로 저장]을 써 주세요.', 'error'));
                }
            } else if (kind === 'paste') {
                box.hidden = !box.hidden;
                btn.setAttribute('aria-expanded', String(!box.hidden));
                if (!box.hidden) box.querySelector('.eval-paste-text').focus();
            } else if (kind === 'close') {
                box.hidden = true;
                const toggle = document.querySelector(`[data-eval-prompt="paste"][data-area="${areaId}"]`);
                if (toggle) toggle.setAttribute('aria-expanded', 'false');
            } else if (kind === 'import') {
                importEvalAreaResult(areaId, box);
            }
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
                    sourceText: buildEvalAppFormatPrefix() + sourceText,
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
                    sourceText: buildEvalAppFormatPrefix(found.areaId) + buildEvalSourceText(),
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
            document.getElementById('evalCountRows').addEventListener('click', onEvalPromptClick);
            document.getElementById('evalFormatBody').addEventListener('input', e => {
                const key = e.target.dataset.evalFormat;
                const field = e.target.dataset.evalFormatField;
                if (!key || !field || !evalDraft.formats[key]) return;
                evalDraft.formats[key][field] = e.target.value;
                persistEvalDraftSoon();
            });
        })();
