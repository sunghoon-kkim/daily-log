        // ===== 메모장 (날짜와 무관한 자유 메모, 흐름도처럼 여러 개 만들어 구분해서 쓸 수 있음) =====

        // notesContent는 현재 보고 있는(currentFreeNotesPageId) 메모장의 내용을 담아두는 변수일 뿐이라,
        // 페이지를 전환/추가/삭제하기 직전마다 이 함수로 지금까지 쓴 내용을 freeNotesPages에 반영해줘야 함
        function syncActiveFreeNotesPageData() {
            const page = freeNotesPages.find(p => p.id === currentFreeNotesPageId);
            if (page) page.content = notesContent;
        }

        // freeNotesPages가 비어있으면(첫 사용, 또는 예전 버전에서 막 넘어온 계정) notesContent(그 시점의
        // 예전 단일 메모장 내용)를 그대로 살려서 메모장 하나를 만들어주고, currentFreeNotesPageId가
        // 가리키는 메모장이 없으면 첫 번째로 되돌린 뒤, notesContent가 그 메모장의 내용을 담도록 함
        function ensureActiveFreeNotesPage() {
            if (!Array.isArray(freeNotesPages)) freeNotesPages = [];
            if (freeNotesPages.length === 0) {
                freeNotesPages.push({
                    id: 'note_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
                    name: '메모장 1',
                    content: notesContent || ''
                });
            }
            let current = freeNotesPages.find(p => p.id === currentFreeNotesPageId);
            if (!current) {
                current = freeNotesPages[0];
                currentFreeNotesPageId = current.id;
            }
            if (typeof current.content !== 'string') current.content = '';
            notesContent = current.content;
        }

        // ---- 편집 칸 ↔ 메모 ID ----
        // 저장은 "지금 선택된 메모"가 아니라 그 칸에 실제로 그려 둔 메모 ID로만 함(탭·스티커·모바일 시트 공통).
        // content는 그릴 때·저장할 때의 원문: 다른 기기가 고쳤는지 판단하는 기준
        const noteBindings = new Map();          // 'tab' 또는 스티커 창 id → { id, name, folder, content }
        const locallyDeletedNoteIds = new Set(); // 이 기기에서 직접 지운 메모(복구하지 않음)
        const recoveredNoteIds = new Map();      // 삭제된 메모 id → 복구본 id(한 번만 만들기 위함)

        function findNotePage(id) {
            return freeNotesPages.find(p => p.id === id) || null;
        }

        function bindNote(key, page) {
            if (page) noteBindings.set(key, { id: page.id, name: page.name || '메모장', folder: page.folder || '', content: page.content || '' });
            else noteBindings.delete(key);
        }

        function saveBoundNote(key, html) {
            const bound = noteBindings.get(key);
            if (!bound) return null;
            let page = findNotePage(bound.id);
            let recovered = false;
            if (!page) {
                if (locallyDeletedNoteIds.has(bound.id)) return null;
                recovered = true;
                page = findNotePage(recoveredNoteIds.get(bound.id));
                if (!page) {
                    page = {
                        id: 'note_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
                        name: bound.name.startsWith('(복구) ') ? bound.name : '(복구) ' + bound.name,
                        content: '',
                        folder: bound.folder
                    };
                    freeNotesPages.push(page);
                    recoveredNoteIds.set(bound.id, page.id);
                    showAppToast(`다른 기기에서 삭제된 메모라 쓰던 내용을 "${page.name}"(으)로 보존했습니다`, 'info');
                }
            }
            page.content = html;
            bindNote(key, page);
            return { page, recovered };
        }

        function placeCaretAtEnd(el) {
            const range = document.createRange();
            range.selectNodeContents(el);
            range.collapse(false);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
        }

        function isNotesEditing() {
            return !!notesSaveTimeout || document.activeElement === document.getElementById('notesTextarea');
        }

        // 서버 내용을 받을 때: 탭에서 쓰던 메모가 남아 있으면 선택을 그 메모로 유지
        function keepEditingNotePage() {
            const bound = noteBindings.get('tab');
            if (bound && isNotesEditing() && findNotePage(bound.id)) currentFreeNotesPageId = bound.id;
        }

        const collapsedFreeNotesFolders = new Set();

        function toggleFreeNotesFolder(folder, open) {
            if (open) collapsedFreeNotesFolders.delete(folder);
            else collapsedFreeNotesFolders.add(folder);
        }

        function renderFreeNotesPageTabs() {
            const container = document.getElementById('freeNotesPageTabs');
            if (!container) return;
            const tab = p => `
                <div class="free-notes-page-tab${p.id === currentFreeNotesPageId ? ' active' : ''}" onclick="switchFreeNotesPage('${escapeForOnclickArg(p.id)}')">
                    <span>${escapeHtml(p.name)}</span>
                    <button class="free-notes-page-tab-edit" onclick="event.stopPropagation(); openFreeNotesPageModal('${escapeForOnclickArg(p.id)}')" title="이름·폴더 변경/삭제" aria-label="이름·폴더 변경/삭제">${icon('pencil', 'ui-icon-em')}</button>
                </div>
            `;
            const folders = new Map();
            freeNotesPages.forEach(page => {
                const folder = page.folder || '';
                if (!folders.has(folder)) folders.set(folder, []);
                folders.get(folder).push(page);
            });
            container.innerHTML = Array.from(folders, ([folder, pages]) => folder
                ? `<details class="free-notes-folder"${collapsedFreeNotesFolders.has(folder) ? '' : ' open'} ontoggle="toggleFreeNotesFolder('${escapeForOnclickArg(folder)}', this.open)">
                    <summary>${icon('folder', 'ui-icon-em label-icon')}${escapeHtml(folder)} <span>(${pages.length})</span></summary>
                    <div class="free-notes-folder-pages">${pages.map(tab).join('')}</div>
                   </details>`
                : `<div class="free-notes-folder-pages free-notes-ungrouped">${pages.map(tab).join('')}</div>`
            ).join('') + '<button class="free-notes-page-add-btn" onclick="addFreeNotesPage()" title="메모장 추가" aria-label="메모장 추가">메모장 추가</button>';
            if (typeof stickyMemoOnPagesChanged === 'function') stickyMemoOnPagesChanged(); // 띄워 둔 스티커 메모의 목록·내용도 맞춤
        }

        function switchFreeNotesPage(pageId) {
            flushNotesSave(); // 쓰던 내용은 원래 메모에 먼저 저장
            if (pageId === currentFreeNotesPageId) return;
            syncActiveFreeNotesPageData(); // 나가기 전에 지금 보던 메모장 내용을 확실히 반영해둠
            currentFreeNotesPageId = pageId;
            ensureActiveFreeNotesPage();
            const page = freeNotesPages.find(p => p.id === currentFreeNotesPageId);
            if (page && page.folder) collapsedFreeNotesFolders.delete(page.folder);
            safeSetItem('currentFreeNotesPageId', currentFreeNotesPageId);
            applyNotesContent();
        }

        function addFreeNotesPage() {
            if (!checkEditPermission()) return;
            flushNotesSave();
            syncActiveFreeNotesPageData();
            const newPage = {
                id: 'note_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
                name: '메모장 ' + (freeNotesPages.length + 1),
                content: '',
                folder: (freeNotesPages.find(p => p.id === currentFreeNotesPageId) || {}).folder || ''
            };
            freeNotesPages.push(newPage);
            currentFreeNotesPageId = newPage.id;
            notesContent = newPage.content;
            collapsedFreeNotesFolders.delete(newPage.folder);
            safeSetItem('freeNotesPages', JSON.stringify(freeNotesPages));
            safeSetItem('currentFreeNotesPageId', currentFreeNotesPageId);
            queueSync();
            applyNotesContent();
        }

        function openFreeNotesPageModal(pageId) {
            if (!checkEditPermission()) return;
            editingFreeNotesPageId = pageId;
            const page = freeNotesPages.find(p => p.id === pageId);
            if (!page) return;
            document.getElementById('freeNotesPageNameInput').value = page.name;
            document.getElementById('freeNotesPageFolderInput').value = page.folder || '';
            document.getElementById('freeNotesFolderOptions').innerHTML = Array.from(new Set(freeNotesPages.map(p => p.folder).filter(Boolean)))
                .map(folder => `<option value="${escapeHtml(folder)}"></option>`).join('');
            const deleteBtn = document.getElementById('deleteFreeNotesPageBtn');
            deleteBtn.style.display = freeNotesPages.length > 1 ? 'inline-block' : 'none'; // 마지막 하나 남은 메모장은 지울 수 없게 함
            document.getElementById('freeNotesPageModal').classList.add('active');
            applyFormLockState();
        }

        function closeFreeNotesPageModal() {
            document.getElementById('freeNotesPageModal').classList.remove('active');
            editingFreeNotesPageId = null;
        }

        function saveFreeNotesPageName() {
            if (!checkEditPermission()) return;
            const name = document.getElementById('freeNotesPageNameInput').value.trim();
            if (!name) {
                showAppToast('메모장 이름을 입력해주세요');
                return;
            }
            const page = freeNotesPages.find(p => p.id === editingFreeNotesPageId);
            if (!page) return;
            page.name = name;
            page.folder = document.getElementById('freeNotesPageFolderInput').value.trim();
            collapsedFreeNotesFolders.delete(page.folder);
            safeSetItem('freeNotesPages', JSON.stringify(freeNotesPages));
            queueSync();
            closeFreeNotesPageModal();
            renderFreeNotesPageTabs();
        }

        function deleteFreeNotesPage() {
            if (!checkEditPermission()) return;
            if (freeNotesPages.length <= 1) return; // 메모장이 하나뿐일 때는 지울 수 없음
            const targetId = editingFreeNotesPageId;
            confirmModal('이 메모장을 삭제하시겠습니까? 안에 있는 내용이 모두 함께 사라집니다.', () => {
                flushNotesSave();
                if (typeof flushAllStickySaves === 'function') flushAllStickySaves();
                locallyDeletedNoteIds.add(targetId);
                freeNotesPages = freeNotesPages.filter(p => p.id !== targetId);
                if (currentFreeNotesPageId === targetId) currentFreeNotesPageId = freeNotesPages[0].id;
                ensureActiveFreeNotesPage();
                safeSetItem('freeNotesPages', JSON.stringify(freeNotesPages));
                safeSetItem('currentFreeNotesPageId', currentFreeNotesPageId);
                queueSync();
                closeFreeNotesPageModal();
                applyNotesContent();
            });
        }

        // 이 업데이트 전까지 메모장은 일반 텍스트(textarea.value)로 저장됐음. 예전 방식으로 저장된
        // 내용을 그대로 innerHTML에 넣으면 <, >, & 같은 문자가 HTML로 해석돼 깨질 수 있어서,
        // HTML 태그가 없는(=아직 예전 방식인) 내용일 때만 이스케이프 + 줄바꿈 변환을 거쳐줌
        // 메모장 HTML은 innerHTML로 그리므로, 서식(굵게·기울임·밑줄·글자색·크기·형광펜·목록·메모 이미지)에
        // 필요한 태그/속성만 남기고 나머지는 걸러냄. on…= 이벤트 속성, script·iframe 같은 태그, javascript: 주소가
        // 들어 있으면 그대로 실행될 수 있었음(보안 감사 지적). 파싱은 DOMParser로 해서 정리 중에도 아무것도 실행되지 않음
        const NOTE_ALLOWED_TAGS = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE', 'DEL', 'BR', 'SPAN', 'FONT', 'DIV', 'P', 'UL', 'OL', 'LI', 'SUB', 'SUP', 'BLOCKQUOTE', 'IMG']);
        const NOTE_DROP_TAGS = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'FRAME', 'FRAMESET', 'OBJECT', 'EMBED', 'LINK', 'META', 'BASE', 'FORM', 'INPUT', 'BUTTON', 'TEXTAREA', 'SELECT', 'SVG', 'MATH', 'TEMPLATE', 'NOSCRIPT', 'AUDIO', 'VIDEO', 'SOURCE', 'TITLE', 'HEAD']);
        const NOTE_ALLOWED_ATTRS = { '*': ['style'], FONT: ['color', 'face', 'size'], IMG: ['src', 'alt', 'class', 'width', 'height'] };

        function isSafeNoteStyle(value) {
            return !/url\s*\(|expression\s*\(|javascript:|@import|behavior\s*:/i.test(value || '');
        }

        function isSafeNoteImageSrc(value) {
            return /^(https:\/\/|data:image\/(png|jpe?g|gif|webp);base64,)/i.test(String(value || '').trim());
        }

        function sanitizeNoteNode(node) {
            Array.from(node.childNodes).forEach(child => {
                if (child.nodeType === Node.TEXT_NODE) return;
                if (child.nodeType !== Node.ELEMENT_NODE) { child.remove(); return; }
                const tag = child.tagName.toUpperCase();
                if (NOTE_DROP_TAGS.has(tag)) { child.remove(); return; }
                if (!NOTE_ALLOWED_TAGS.has(tag)) {
                    sanitizeNoteNode(child);
                    child.replaceWith(...Array.from(child.childNodes)); // 모르는 태그는 글자만 남김
                    return;
                }
                const allowed = NOTE_ALLOWED_ATTRS['*'].concat(NOTE_ALLOWED_ATTRS[tag] || []);
                Array.from(child.attributes).forEach(attr => {
                    const name = attr.name.toLowerCase();
                    if (!allowed.includes(name)) { child.removeAttribute(attr.name); return; }
                    if (name === 'style' && !isSafeNoteStyle(attr.value)) child.removeAttribute(attr.name);
                    if (name === 'src' && !isSafeNoteImageSrc(attr.value)) child.removeAttribute(attr.name);
                });
                if (tag === 'IMG' && !child.getAttribute('src')) { child.remove(); return; }
                sanitizeNoteNode(child);
            });
        }

        function sanitizeNotesHtml(html) {
            const doc = new DOMParser().parseFromString('<body>' + String(html || '') + '</body>', 'text/html');
            sanitizeNoteNode(doc.body);
            return doc.body.innerHTML;
        }

        function toDisplayNotesHtml(content) {
            if (!content) return '';
            if (/<[a-z][\s\S]*>/i.test(content)) return sanitizeNotesHtml(content); // 이미 서식 있는 메모(새 방식)로 저장된 내용
            const escaped = content
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;');
            return escaped.replace(/\n/g, '<br>');
        }

        function applyNotesContent(options) {
            renderFreeNotesPageTabs();
            renderTodoList();
            const textarea = document.getElementById('notesTextarea');
            const bound = noteBindings.get('tab');
            if (options && options.fromSync && bound && isNotesEditing()) {
                if (notesSaveTimeout) return; // 저장 대기 중인 입력이 우선
                const page = findNotePage(bound.id);
                // 삭제됨: 다른 메모를 끼워 넣지 않고 그대로 둠(이어 쓰면 복구본으로 저장)
                if (!page && !locallyDeletedNoteIds.has(bound.id)) return;
                if (page && (page.content || '') === bound.content) return; // 그대로면 커서를 건드리지 않음
            }
            textarea.innerHTML = toDisplayNotesHtml(notesContent);
            wireUpNoteImages(); // innerHTML로 새로 그린 내용 안의 이미지는 이벤트 리스너가 붙어있지 않으므로 다시 연결해줌
            bindNote('tab', findNotePage(currentFreeNotesPageId));
            if (document.activeElement === textarea) placeCaretAtEnd(textarea);
        }

        function onNotesEditorFocus() {
            const bound = noteBindings.get('tab');
            if (!bound || notesSaveTimeout) return;
            const page = findNotePage(bound.id);
            if (!page || page.id !== currentFreeNotesPageId || (page.content || '') === bound.content) return;
            notesContent = page.content;
            applyNotesContent();
        }

        // 삭제된 메모를 띄운 채 칸을 떠나면 선택된 메모로 바꿈. 앱 전환은 포커스가 남으므로 제외
        function onNotesEditorBlur() {
            const textarea = document.getElementById('notesTextarea');
            const bound = noteBindings.get('tab');
            if (!bound || document.activeElement === textarea) return;
            if (findNotePage(bound.id) && bound.id === currentFreeNotesPageId) return;
            flushNotesSave();
            applyNotesContent();
        }

        let notesSaveTimeout = null;
        function scheduleNotesSave() {
            autoGrowNotesContainer();
            clearTimeout(notesSaveTimeout);
            notesSaveTimeout = setTimeout(runNotesSave, 500);
        }

        function runNotesSave() {
            notesSaveTimeout = null;
            const textarea = document.getElementById('notesTextarea');
            const saved = saveBoundNote('tab', textarea.innerHTML);
            if (!saved) return;
            if (saved.recovered) currentFreeNotesPageId = saved.page.id;
            if (saved.page.id === currentFreeNotesPageId) notesContent = saved.page.content;
            if (saved.recovered) renderFreeNotesPageTabs();
            safeSetItem('freeNotesPages', JSON.stringify(freeNotesPages));
            safeSetItem('currentFreeNotesPageId', currentFreeNotesPageId || '');
            queueSync();
            if (typeof stickyMemoOnTabSaved === 'function') stickyMemoOnTabSaved(saved.page.id); // 같은 메모를 띄운 스티커도 맞춤
            const indicator = document.getElementById('notesSaveIndicator');
            indicator.classList.add('show');
            setTimeout(() => indicator.classList.remove('show'), 1500);
        }

        // 아직 0.5초 대기 중인 탭 메모 저장이 있으면 바로 저장함(스티커 메모로 옮겨 입력하기 직전 등)
        function flushNotesSave() {
            if (!notesSaveTimeout) return;
            clearTimeout(notesSaveTimeout);
            runNotesSave();
        }

        function setupNotesAutosave() {
            const textarea = document.getElementById('notesTextarea');
            document.execCommand('defaultParagraphSeparator', false, 'br'); // 브라우저마다 다른 줄바꿈 태그(div/p)를 <br>로 통일
            textarea.addEventListener('input', scheduleNotesSave);
            textarea.addEventListener('paste', handleNotesImagePaste);
            textarea.addEventListener('blur', onNotesEditorBlur);
        }

        // 메모장에 이미지를 붙여넣으면(스크린샷, 복사한 이미지 등) 커서 위치에 삽입함.
        // 일반 텍스트 붙여넣기는 손대지 않고 브라우저 기본 동작에 그대로 맡김
        async function handleNotesImagePaste(e) {
            const file = extractPastedImageFile(e);
            if (!file) return;
            e.preventDefault();
            if (!checkEditPermission()) return;

            const textarea = document.getElementById('notesTextarea');
            const placeholder = document.createElement('span');
            placeholder.textContent = '이미지 업로드 중...';
            placeholder.className = 'note-image-uploading';
            insertNodeAtCaret(textarea, placeholder);

            try {
                const { dataUrl, width, height } = await resizeImageFileToDataUrl(file, 1600, 0.82);
                const result = await uploadImageToDrive(dataUrl);
                const img = createResizableNoteImage(result.url, width, height);
                placeholder.replaceWith(img);
            } catch (err) {
                console.error('메모 이미지 업로드 실패:', err);
                placeholder.textContent = '이미지 업로드 실패';
            }
            scheduleNotesSave();
        }

        // contenteditable 영역의 현재 커서(선택 영역) 위치에 노드를 삽입함
        function insertNodeAtCaret(container, node) {
            container.focus();
            const sel = window.getSelection();
            let range;
            if (sel && sel.rangeCount > 0 && container.contains(sel.getRangeAt(0).commonAncestorContainer)) {
                range = sel.getRangeAt(0);
            } else {
                range = document.createRange();
                range.selectNodeContents(container);
                range.collapse(false);
            }
            range.deleteContents();
            range.insertNode(node);
            range.setStartAfter(node);
            range.collapse(true);
            sel.removeAllRanges();
            sel.addRange(range);
        }

        // 새로 업로드한 메모장 이미지를 클릭하면 확대되고, 모서리를 드래그하면 크기를 바꿀 수 있는 <img>를 만듦
        function createResizableNoteImage(url, naturalWidth, naturalHeight) {
            const img = document.createElement('img');
            img.src = url;
            img.className = 'note-image';
            img.alt = '첨부 이미지';
            const initialWidth = Math.min(naturalWidth || 320, 320);
            const ratio = (naturalWidth && naturalHeight) ? naturalHeight / naturalWidth : 0.75;
            img.style.width = initialWidth + 'px';
            img.style.height = Math.round(initialWidth * ratio) + 'px';
            img.addEventListener('click', (e) => {
                e.stopPropagation();
                openImageLightbox(img.src);
            });
            observeImageResize(img, scheduleNotesSave);
            return img;
        }

        // 저장돼있던 메모 내용을 innerHTML로 새로 그린 뒤 호출: 그 안의 이미지들에 클릭(확대보기)/
        // 크기조절 저장 이벤트를 다시 연결함 (innerHTML 대입으로는 예전 리스너가 살아있지 않음)
        function wireUpNoteImages() {
            document.querySelectorAll('#notesTextarea img.note-image').forEach(img => {
                img.addEventListener('click', (e) => {
                    e.stopPropagation();
                    openImageLightbox(img.src);
                });
                observeImageResize(img, scheduleNotesSave);
            });
        }

        // ===== 메모장 서식(굵게/글씨 크기/글자색/형광펜) =====
        let savedNoteRange = null;

        // 색상 선택창(input[type=color])을 열면 메모장이 포커스를 잃어 선택 영역이 풀릴 수 있어서,
        // 선택창을 열기 직전(mousedown)에 선택 범위를 저장해뒀다가 색을 고른 뒤 되살려서 그 자리에 적용함
        function saveNoteSelectionRange() {
            const textarea = document.getElementById('notesTextarea');
            const sel = window.getSelection();
            if (sel && sel.rangeCount > 0 && textarea.contains(sel.getRangeAt(0).commonAncestorContainer)) {
                savedNoteRange = sel.getRangeAt(0).cloneRange();
            } else {
                savedNoteRange = null;
            }
        }

        function restoreNoteSelectionRange() {
            document.getElementById('notesTextarea').focus();
            if (!savedNoteRange) return;
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(savedNoteRange);
        }

        function applyNoteFormat(command, value) {
            if (!checkEditPermission()) return;
            document.getElementById('notesTextarea').focus();
            document.execCommand('styleWithCSS', false, true);
            document.execCommand(command, false, value || null);
            scheduleNotesSave();
        }

        // execCommand('fontSize')는 1~7단계뿐이라 세밀한 조절이 안 돼서, 선택한 부분을
        // <span style="font-size">로 직접 감싸는 방식으로 원하는 만큼 키우고 줄일 수 있게 함
        function changeNoteFontSize(delta) {
            if (!checkEditPermission()) return;
            const textarea = document.getElementById('notesTextarea');
            const sel = window.getSelection();
            if (!sel || sel.rangeCount === 0 || sel.isCollapsed || !textarea.contains(sel.getRangeAt(0).commonAncestorContainer)) {
                showAppToast('크기를 바꿀 글자를 먼저 선택해주세요.');
                return;
            }

            const range = sel.getRangeAt(0);
            const refEl = range.commonAncestorContainer.nodeType === 3
                ? range.commonAncestorContainer.parentElement
                : range.commonAncestorContainer;
            const currentSize = parseFloat(getComputedStyle(refEl).fontSize) || 14;
            const newSize = Math.min(Math.max(Math.round(currentSize + delta * 2), 10), 36);

            const span = document.createElement('span');
            span.style.fontSize = newSize + 'px';
            try {
                range.surroundContents(span);
            } catch (e) {
                // 선택 영역이 여러 태그에 걸쳐 있으면 surroundContents가 실패할 수 있어 대체 방식으로 처리
                const frag = range.extractContents();
                span.appendChild(frag);
                range.insertNode(span);
            }

            sel.removeAllRanges();
            const newRange = document.createRange();
            newRange.selectNodeContents(span);
            sel.addRange(newRange);

            scheduleNotesSave();
        }

        function clearNoteFormat() {
            if (!checkEditPermission()) return;
            document.getElementById('notesTextarea').focus();
            document.execCommand('removeFormat', false, null);
            document.execCommand('styleWithCSS', false, true);
            document.execCommand('hiliteColor', false, 'transparent'); // removeFormat만으로는 형광펜 배경이 안 지워지는 경우가 있어 한 번 더 처리
            scheduleNotesSave();
        }

        // ===== 해야 할 일 (체크박스로 추가/수정/삭제/완료 표시하는 할일 목록) =====
        function loadTodoItems() {
            const stored = localStorage.getItem('todoItems');
            if (stored) {
                todoItems = safeJsonParse(stored, [], 'todoItems');
                return;
            }
            // 예전 버전(자유 텍스트 textarea)에서 넘어온 사용자를 위한 1회성 마이그레이션
            const legacyText = localStorage.getItem('todoNotes');
            todoItems = legacyText ? migrateTodoTextToItems(legacyText) : [];
        }

        function migrateTodoTextToItems(text) {
            return text.split('\n').map(line => line.trim()).filter(Boolean).map(line => ({
                id: 'todo_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
                text: line,
                done: false,
                memo: ''
            }));
        }

        function saveTodoItems() {
            safeSetItem('todoItems', JSON.stringify(todoItems));
            queueSync();
            const indicator = document.getElementById('todoSaveIndicator');
            if (indicator) {
                indicator.classList.add('show');
                setTimeout(() => indicator.classList.remove('show'), 1500);
            }
        }

        // 해야 할 일 목록 순서 변경: "해야 할 일"과 "완료"는 화면에서도 분리된 별개의 목록이라,
        // 같은 완료 상태를 가진 항목끼리만 순서 변경을 허용함. 드래그/화살표 키 공통 로직은
        // createDragReorder(탭 순서 변경 위쪽 참고)를 그대로 씀
        const todoItemDragReorder = createDragReorder({
            itemClass: 'todo-item-wrap',
            ghostClass: 'todo-item-ghost',
            checkPermission: () => editUnlocked,
            getId: el => el.dataset.id,
            handleSelector: '.todo-drag-handle',
            canDrop: (fromId, toId) => {
                const fromItem = todoItems.find(t => t.id === fromId);
                const toItem = todoItems.find(t => t.id === toId);
                if (!fromItem || !toItem || !!fromItem.done !== !!toItem.done) return false;
                // 완료 목록은 완료 날짜별로 묶여 있으므로 같은 날짜 묶음 안에서만 순서 변경
                return !fromItem.done || (fromItem.doneAt || '') === (toItem.doneAt || '');
            },
            onReorder: (fromId, toId) => {
                const fromIndex = todoItems.findIndex(t => t.id === fromId);
                const toIndex = todoItems.findIndex(t => t.id === toId);
                if (fromIndex === -1 || toIndex === -1) return;
                const [moved] = todoItems.splice(fromIndex, 1);
                todoItems.splice(toIndex, 0, moved);

                saveTodoItems();
                renderTodoList();
            }
        });

        function todoItemPointerDown(e, id) {
            todoItemDragReorder.pointerDown(e, id);
        }

        function todoItemKeyDown(e, id) {
            todoItemDragReorder.keyDown(e, id);
        }

        function buildTodoItemRow(item) {
            const wrap = document.createElement('div');
            wrap.className = 'todo-item-wrap';
            wrap.dataset.id = item.id;

            const row = document.createElement('div');
            row.className = 'todo-item' + (item.done ? ' done' : '');

            const dragHandle = document.createElement('span');
            dragHandle.className = 'todo-drag-handle';
            dragHandle.title = '드래그하거나 화살표 키로 순서 변경';
            dragHandle.textContent = '⠿';
            dragHandle.tabIndex = 0;
            dragHandle.setAttribute('role', 'button');
            dragHandle.setAttribute('aria-label', (item.text || '할 일') + ' 순서 변경 (화살표 키 사용 가능)');
            dragHandle.addEventListener('pointerdown', (e) => todoItemPointerDown(e, item.id));
            dragHandle.addEventListener('keydown', (e) => todoItemKeyDown(e, item.id));
            row.appendChild(dragHandle);

            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.className = 'todo-checkbox';
            checkbox.checked = !!item.done;
            checkbox.setAttribute('aria-label', (item.text || '할 일') + ' 완료');
            checkbox.addEventListener('change', () => toggleTodoItem(item.id));

            const textInput = document.createElement('input');
            textInput.type = 'text';
            textInput.className = 'todo-text-input';
            textInput.value = item.text;
            textInput.setAttribute('aria-label', '할 일 내용');
            textInput.addEventListener('blur', () => updateTodoItemText(item.id, textInput.value));
            textInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') textInput.blur();
            });

            const deleteBtn = document.createElement('button');
            deleteBtn.type = 'button';
            deleteBtn.className = 'todo-delete-btn';
            deleteBtn.title = '삭제';
            deleteBtn.innerHTML = icon('x', 'ui-icon-em');
            deleteBtn.addEventListener('click', () => deleteTodoItem(item.id));

            row.appendChild(checkbox);
            row.appendChild(textInput);
            row.appendChild(deleteBtn);

            const memoInput = document.createElement('textarea');
            memoInput.className = 'todo-memo-input';
            memoInput.rows = 1;
            memoInput.placeholder = '메모 추가...';
            memoInput.value = item.memo || '';
            memoInput.setAttribute('aria-label', (item.text || '할 일') + ' 메모');
            memoInput.addEventListener('blur', () => updateTodoItemMemo(item.id, memoInput.value));
            memoInput.addEventListener('input', () => {
                memoInput.style.height = 'auto';
                memoInput.style.height = memoInput.scrollHeight + 'px';
                autoGrowNotesContainer();
            });

            wrap.appendChild(row);
            wrap.appendChild(memoInput);
            return wrap;
        }

        // 완료 목록은 완료한 날짜별로 묶어서 최근 날짜부터 보여줌. 최근 7일 묶음은 펼치고 그 이전은 접어두며,
        // 사용자가 묶음 제목을 눌러 이 기본값을 뒤집으면(flip) 새로고침 전까지 그 상태를 유지함
        const TODO_DONE_AUTO_EXPAND_DAYS = 7;
        const TODO_DONE_NO_DATE_KEY = 'none'; // 완료 날짜를 기록하기 전에 완료된 항목 묶음
        const flippedTodoDoneGroups = new Set();

        function isTodoDoneGroupCollapsed(dateKey, todayStr) {
            const defaultCollapsed = dateKey === TODO_DONE_NO_DATE_KEY
                || daysBetweenDateStrs(dateKey, todayStr) >= TODO_DONE_AUTO_EXPAND_DAYS;
            return flippedTodoDoneGroups.has(dateKey) ? !defaultCollapsed : defaultCollapsed;
        }

        function formatTodoDoneGroupLabel(dateKey, todayStr) {
            if (dateKey === TODO_DONE_NO_DATE_KEY) return '날짜 미기록';
            const d = new Date(dateKey + 'T00:00:00');
            const weekday = ['일', '월', '화', '수', '목', '금', '토'][d.getDay()];
            const yearPrefix = dateKey.slice(0, 4) !== todayStr.slice(0, 4) ? `${d.getFullYear()}년 ` : '';
            const diff = daysBetweenDateStrs(dateKey, todayStr);
            const relative = diff === 0 ? ' · 오늘' : diff === 1 ? ' · 어제' : '';
            return `${yearPrefix}${d.getMonth() + 1}월 ${d.getDate()}일 (${weekday})${relative}`;
        }

        function renderTodoDoneGroups(container, doneItems) {
            const todayStr = formatDate(new Date());
            const groups = new Map();
            doneItems.forEach(item => {
                const key = item.doneAt || TODO_DONE_NO_DATE_KEY;
                if (!groups.has(key)) groups.set(key, []);
                groups.get(key).push(item);
            });
            const keys = Array.from(groups.keys()).sort((a, b) => {
                if (a === TODO_DONE_NO_DATE_KEY) return 1;
                if (b === TODO_DONE_NO_DATE_KEY) return -1;
                return b.localeCompare(a);
            });

            keys.forEach(key => {
                const items = groups.get(key);
                const collapsed = isTodoDoneGroupCollapsed(key, todayStr);

                const group = document.createElement('div');
                group.className = 'todo-done-group' + (collapsed ? ' collapsed' : '');

                const header = document.createElement('button');
                header.type = 'button';
                header.className = 'todo-done-group-header';
                header.setAttribute('aria-expanded', String(!collapsed));
                const arrow = document.createElement('span');
                arrow.className = 'todo-done-group-arrow';
                arrow.textContent = collapsed ? '▸' : '▾';
                const label = document.createElement('span');
                label.className = 'todo-done-group-label';
                label.textContent = formatTodoDoneGroupLabel(key, todayStr);
                const count = document.createElement('span');
                count.className = 'todo-done-group-count';
                count.textContent = `${items.length}건`;
                header.append(arrow, label, count);
                header.addEventListener('click', () => {
                    if (flippedTodoDoneGroups.has(key)) flippedTodoDoneGroups.delete(key);
                    else flippedTodoDoneGroups.add(key);
                    renderTodoList();
                });
                group.appendChild(header);

                if (!collapsed) {
                    // 화살표 키 순서 변경은 같은 부모 안의 항목끼리만 오가므로 묶음마다 별도 목록으로 둠
                    const list = document.createElement('div');
                    list.className = 'todo-done-group-items';
                    items.forEach(item => list.appendChild(buildTodoItemRow(item)));
                    group.appendChild(list);
                }
                container.appendChild(group);
            });
        }

        function renderTodoList() {
            const activeContainer = document.getElementById('todoList');
            const doneContainer = document.getElementById('todoDoneList');
            if (!activeContainer || !doneContainer) return;
            activeContainer.innerHTML = '';
            doneContainer.innerHTML = '';

            const activeItems = todoItems.filter(item => !item.done);
            const doneItems = todoItems.filter(item => item.done);

            if (activeItems.length === 0) {
                const empty = document.createElement('div');
                empty.className = 'todo-empty';
                empty.innerHTML = emptyStateHtml('check', '할 일이 없습니다', '위 입력칸에 적고 Enter를 누르면 추가됩니다.', { label: '할 일 입력하기', onclick: "document.getElementById('todoNewInput').focus()" });
                activeContainer.appendChild(empty);
            } else {
                activeItems.forEach(item => activeContainer.appendChild(buildTodoItemRow(item)));
            }

            if (doneItems.length === 0) {
                const empty = document.createElement('div');
                empty.className = 'todo-empty';
                empty.innerHTML = emptyStateHtml('check', '완료한 항목이 아직 없습니다', '할 일 앞의 체크 상자를 누르면 여기로 옮겨집니다.');
                doneContainer.appendChild(empty);
            } else {
                renderTodoDoneGroups(doneContainer, doneItems);
            }

            applyFormLockState();
            autoGrowNotesContainer();
        }

        function addTodoItem() {
            if (!checkEditPermission()) return;
            const input = document.getElementById('todoNewInput');
            const text = input.value.trim();
            if (!text) return;

            todoItems.push({
                id: 'todo_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
                text,
                done: false,
                memo: ''
            });
            input.value = '';
            saveTodoItems();
            renderTodoList();
            document.getElementById('todoNewInput').focus();
        }

        function toggleTodoItem(id) {
            if (!checkEditPermission()) { renderTodoList(); return; }
            const item = todoItems.find(t => t.id === id);
            if (!item) return;
            // 완료로 바꿀 때는 체크 팝 + 줄 긋기를 잠깐 보여준 뒤 '완료' 목록으로 옮김(동작 줄이기 설정이면 바로)
            if (!item.done && !(typeof prefersReducedMotion === 'function' && prefersReducedMotion())) {
                const wrap = document.querySelector(`#todoList .todo-item-wrap[data-id="${CSS.escape(String(id))}"]`);
                if (wrap && !wrap.classList.contains('todo-completing')) {
                    wrap.classList.add('todo-completing');
                    setTimeout(() => finishToggleTodoItem(item), 420);
                    return;
                }
                if (wrap) return; // 애니메이션 중 두 번 눌린 경우
            }
            finishToggleTodoItem(item);
        }

        function finishToggleTodoItem(item) {
            item.done = !item.done;
            if (item.done) item.doneAt = formatDate(new Date());
            else delete item.doneAt;
            saveTodoItems();
            renderTodoList();
        }

        function updateTodoItemText(id, value) {
            const item = todoItems.find(t => t.id === id);
            if (!item) return;
            const trimmed = value.trim();
            if (!trimmed || trimmed === item.text) {
                renderTodoList(); // 빈 값으로 바꾸려 했거나 변경이 없으면 원래 내용으로 되돌림
                return;
            }
            item.text = trimmed;
            saveTodoItems();
        }

        function updateTodoItemMemo(id, value) {
            const item = todoItems.find(t => t.id === id);
            if (!item) return;
            const trimmed = value.trim();
            if (trimmed === (item.memo || '')) return;
            item.memo = trimmed;
            saveTodoItems();
        }

        function deleteTodoItem(id) {
            if (!checkEditPermission()) return;
            todoItems = todoItems.filter(t => t.id !== id);
            saveTodoItems();
            renderTodoList();
        }

        // 할일 목록/메모장 중 더 긴 내용에 맞춰 전체 영역(notesSplitContainer) 높이를 자동 조절.
        // (활동기록 카테고리 박스와 동일한 방식: 우선 리셋해서 정확히 잰 뒤 필요한 만큼만 늘림/줄임)
        function autoGrowNotesContainer() {
            const container = document.getElementById('notesSplitContainer');
            const todoSections = document.querySelector('#todoPane .todo-sections');
            const notesTextarea = document.getElementById('notesTextarea');
            const todoPane = document.getElementById('todoPane');
            const memoPane = document.getElementById('memoPane');
            if (!container || !todoSections || !notesTextarea || !todoPane || !memoPane) return;
            if (container.offsetParent === null) return; // 탭이 안 보이는 상태면 측정이 부정확하므로 건너뜀

            // 메모 칸 높이도 탭이 보일 때 재야 정확함 (숨겨진 상태에서 재면 scrollHeight가 0이라 메모가 접혀 보임)
            todoSections.querySelectorAll('.todo-memo-input').forEach(ta => {
                ta.style.height = 'auto';
                ta.style.height = ta.scrollHeight + 'px';
            });

            container.style.height = '';

            // 메모장 textarea는 잠시 auto로 풀어서 실제 필요한 높이를 정확히 측정
            // (todoList는 일반 div라서 overflow:hidden이어도 scrollHeight가 항상 실제 내용 높이를 그대로 반영함)
            notesTextarea.style.height = 'auto';

            const todoStyle = getComputedStyle(todoPane);
            const todoPad = (parseFloat(todoStyle.paddingTop) || 0) + (parseFloat(todoStyle.paddingBottom) || 0);
            const todoOverhead = Array.from(todoPane.children).reduce((sum, el) => {
                if (el === todoSections) return sum;
                return sum + el.offsetHeight + 12;
            }, 0);

            // 해야 할 일/완료 두 칸(todo-section) 각각의 제목+목록 높이를 합산
            const sectionsStyle = getComputedStyle(todoSections);
            const sectionsGap = parseFloat(sectionsStyle.rowGap || sectionsStyle.gap) || 0;
            const sections = Array.from(todoSections.querySelectorAll('.todo-section'));
            let sectionsNeeded = sectionsGap * Math.max(sections.length - 1, 0);
            sections.forEach(section => {
                const list = section.querySelector('.todo-list');
                const title = section.querySelector('.todo-section-title');
                const sectionStyle = getComputedStyle(section);
                const sectionPad = (parseFloat(sectionStyle.paddingTop) || 0) + (parseFloat(sectionStyle.paddingBottom) || 0) + (parseFloat(sectionStyle.borderTopWidth) || 0);
                const titleHeight = title ? title.offsetHeight + (parseFloat(getComputedStyle(title).marginBottom) || 0) : 0;
                sectionsNeeded += sectionPad + titleHeight + (list ? list.scrollHeight : 0);
            });

            const todoNeededTotal = todoPad + todoOverhead + sectionsNeeded + 4;

            const memoStyle = getComputedStyle(memoPane);
            const memoPad = (parseFloat(memoStyle.paddingTop) || 0) + (parseFloat(memoStyle.paddingBottom) || 0);
            const memoHeaderEl = memoPane.querySelector('.notes-header');
            const memoDescEl = memoPane.querySelector('p');
            const memoTabsEl = memoPane.querySelector('#freeNotesPageTabs');
            const memoOverhead = (memoHeaderEl ? memoHeaderEl.offsetHeight + 15 : 0) + (memoDescEl ? memoDescEl.offsetHeight + 12 : 0) + (memoTabsEl ? memoTabsEl.offsetHeight + 12 : 0);
            const memoNeededTotal = memoPad + memoOverhead + notesTextarea.scrollHeight + 4;

            let neededHeight = Math.ceil(Math.max(todoNeededTotal, memoNeededTotal));
            if (neededHeight < 300) neededHeight = 300; // 너무 작아지지 않도록 최소 높이 유지

            container.style.height = neededHeight + 'px';

            // flex:1이 새 컨테이너 높이에 맞춰 다시 채우도록, 측정용으로 임시로 줬던 인라인 높이는 원복
            notesTextarea.style.height = '';
        }
        
        // 할일/메모장 사이 경계를 드래그해서 두 칸의 너비 비율을 자유롭게 조절
        function setupNotesSplitResizer() {
            const container = document.getElementById('notesSplitContainer');
            const divider = document.getElementById('notesSplitDivider');
            const todoPane = document.getElementById('todoPane');
            if (!container || !divider || !todoPane) return;
            
            // 저장된 비율이 있으면 복원
            const savedPercent = parseFloat(localStorage.getItem('notesSplitPercent'));
            if (!isNaN(savedPercent) && savedPercent >= 15 && savedPercent <= 85) {
                todoPane.style.flex = `0 0 ${savedPercent}%`;
            }
            
            let dragging = false;
            
            divider.addEventListener('pointerdown', (e) => {
                dragging = true;
                divider.classList.add('dragging');
                divider.setPointerCapture(e.pointerId);
            });
            
            divider.addEventListener('pointermove', (e) => {
                if (!dragging) return;
                const rect = container.getBoundingClientRect();
                let percent = ((e.clientX - rect.left) / rect.width) * 100;
                percent = Math.min(85, Math.max(15, percent)); // 너무 극단적으로 좁아지지 않게 최소/최대 제한
                todoPane.style.flex = `0 0 ${percent}%`;
            });
            
            divider.addEventListener('pointerup', (e) => {
                if (!dragging) return;
                dragging = false;
                divider.classList.remove('dragging');
                divider.releasePointerCapture(e.pointerId);
                
                // 최종 비율 저장
                const rect = container.getBoundingClientRect();
                const todoRect = todoPane.getBoundingClientRect();
                const percent = (todoRect.width / rect.width) * 100;
                safeSetItem('notesSplitPercent', percent.toFixed(1));
                autoGrowNotesContainer(); // 너비가 바뀌면 메모 줄바꿈도 바뀌므로 높이 다시 계산
            });
        }
