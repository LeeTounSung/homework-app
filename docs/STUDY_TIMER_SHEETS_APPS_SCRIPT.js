/**
 * homework-app 통합 클라우드 동기화 Apps Script v5
 * (⚡ 서버 AI 채점/필기OCR 프록시 + 📝 숙제 제출/정답 동기화 + 🖼️ 풀이 이미지 Drive 업로드 + ⏰ 스터디 타이머 + 🎬 수학학습 + 🏫 학교 + 📁 수학자료)
 *
 * [필수 1회 설정 & 업데이트 방법]
 * 1. Apps Script 좌측 톱니바퀴 [프로젝트 설정 ⚙️] -> 맨 아래 [스크립트 속성] -> [스크립트 속성 추가]
 *    - 속성: OPENROUTER_API_KEY  /  값: sk-or-v1-... (선생님 OpenRouter 키)
 *    - (선택) 속성: GEMINI_API_KEY / 값: AIzaSy... (구글 AI 스튜디오 무료 키 - 넣으면 OCR 무료 한도 우선 사용!)
 *    -> [스크립트 속성 저장] 클릭
 * 2. 좌측 [편집기 < >]로 돌아와서 기존 코드를 모두 지우고 이 파일 전체를 붙여넣기 -> 저장(Ctrl+S)
 * 3. 상단 함수 선택이 [authorizeExternalRequest]로 되어 있는지 확인 후 [▷ 실행] 클릭 -> 권한 검토 -> 고급 -> 허용!
 *    (실행 로그에 "✅ 외부 API 호출 권한 및 AI 프록시 정상 확인"이 뜨면 성공!)
 * 4. 우측 상단 [배포] -> [배포 관리] -> 연필(수정) 아이콘 -> 버전: [새 버전] 선택 -> [배포] 클릭!
 *    (※ 배포 관리에서 새 버전으로 배포하면 기존 URL이 그대로 유지되어 앱 재배포 없이 즉시 모든 학생 폰에 적용됩니다!)
 */

function authorizeExternalRequest() {
  const props = PropertiesService.getScriptProperties();
  const orKey = (props.getProperty('OPENROUTER_API_KEY') || '').trim();
  const gemKey = (props.getProperty('GEMINI_API_KEY') || '').trim();
  const ping = UrlFetchApp.fetch('https://openrouter.ai/api/v1/models', { muteHttpExceptions: true });
  Logger.log('외부 네트워크 응답 코드: ' + ping.getResponseCode());
  Logger.log('OPENROUTER_API_KEY 등록 여부: ' + (orKey ? '등록됨 (' + orKey.slice(0, 10) + '...)' : '❌ 미등록 (프로젝트 설정 -> 스크립트 속성에 추가하세요)'));
  Logger.log('GEMINI_API_KEY 등록 여부: ' + (gemKey ? '등록됨 (' + gemKey.slice(0, 8) + '...)' : '미등록 (선택사항)'));
  if (orKey) {
    const testRes = handleGradeWithAI_({ model: 'liquid/d1.3-ultra', correctAnswer: '3', studentAnswer: '3' });
    Logger.log('d1.3-ultra 테스트 결과: ' + JSON.stringify(testRes));
  }
  Logger.log('✅ 외부 API 호출 권한 승인 완료! 이제 [배포] -> [배포 관리] -> 연필 아이콘 -> [새 버전]으로 배포하세요.');
}

const HOMEWORK_SHEET_NAME = 'HomeworkData';
const HOMEWORK_CHUNK_SIZE = 40000;

const SHEETS = {
  timer: {
    name: 'StudyLogs',
    headers: ['id', 'date', 'student', 'subject', 'seconds', 'savedAt', 'createdAt']
  },
  videos: {
    name: 'MathVideos',
    headers: ['id', 'student', 'title', 'subject', 'unit', 'url', 'note', 'createdAt']
  },
  school: {
    name: 'SchoolMaterials',
    headers: ['id', 'studentName', 'title', 'subject', 'category', 'pdfUrl', 'memo', 'createdAt']
  },
  archive: {
    name: 'MathArchive',
    headers: ['id', 'subject', 'unit', 'level', 'title', 'pdfUrl', 'memo', 'createdAt']
  }
};

function getOrCreateHomeworkSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(HOMEWORK_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(HOMEWORK_SHEET_NAME);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(['chunkIndex', 'payload', 'updatedAt']);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function readHomeworkData_() {
  const sheet = getOrCreateHomeworkSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];
  const rows = sheet.getRange(2, 1, lastRow - 1, 2).getValues();
  rows.sort((a, b) => Number(a[0]) - Number(b[0]));
  const raw = rows.map(r => String(r[1] || '')).join('');
  if (!raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function mergeHomeworkSubmissions_(existingData, incomingData) {
  if (!Array.isArray(existingData) || existingData.length === 0) return incomingData;
  if (!Array.isArray(incomingData)) return existingData;

  const existingHwMap = {};
  existingData.forEach(sec => {
    (sec.homeworks || []).forEach(hw => {
      existingHwMap[String(hw.id)] = hw;
    });
  });

  return incomingData.map(sec => ({
    ...sec,
    homeworks: (sec.homeworks || []).map(hw => {
      const prevHw = existingHwMap[String(hw.id)];
      if (!prevHw || !Array.isArray(prevHw.submittedProblems) || prevHw.submittedProblems.length === 0) {
        return hw;
      }
      const incSubs = Array.isArray(hw.submittedProblems) ? hw.submittedProblems.slice() : [];
      const gradedSet = { correct: true, incorrect: true, indeterminate: true };
      prevHw.submittedProblems.forEach(pSub => {
        const idx = incSubs.findIndex(iSub =>
          (iSub.groupId === pSub.groupId || !iSub.groupId || !pSub.groupId) &&
          Number(iSub.problemNumber) === Number(pSub.problemNumber)
        );
        if (idx === -1) {
          incSubs.push(pSub);
        } else {
          const cur = incSubs[idx];
          const prevGraded = Boolean(gradedSet[pSub.status]);
          const curGraded = Boolean(gradedSet[cur.status]);
          const prevAttempts = Number(pSub.attempts || 0);
          const curAttempts = Number(cur.attempts || 0);
          // 기존 클라우드 기록이 이미 채점 완료 상태이거나 시도 횟수가 더 최신이면 보존
          if ((prevGraded && !curGraded) || prevAttempts > curAttempts) {
            incSubs[idx] = pSub;
          }
        }
      });
      return { ...hw, submittedProblems: incSubs };
    })
  }));
}

function writeHomeworkData_(incomingData, forceOverwrite) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const finalData = forceOverwrite ? incomingData : mergeHomeworkSubmissions_(readHomeworkData_(), incomingData);
    const jsonStr = JSON.stringify(finalData);
    const sheet = getOrCreateHomeworkSheet_();
    const nowIso = new Date().toISOString();

    const chunks = [];
    for (let i = 0; i < jsonStr.length; i += HOMEWORK_CHUNK_SIZE) {
      chunks.push([chunks.length, jsonStr.slice(i, i + HOMEWORK_CHUNK_SIZE), nowIso]);
    }
    if (chunks.length === 0) {
      chunks.push([0, '[]', nowIso]);
    }

    const lastRow = sheet.getLastRow();
    if (lastRow > 1) {
      sheet.getRange(2, 1, lastRow - 1, 3).clearContent();
    }
    sheet.getRange(2, 1, chunks.length, 3).setValues(chunks);
    return { ok: true, success: true, chunks: chunks.length, bytes: jsonStr.length };
  } finally {
    lock.releaseLock();
  }
}

function getOrCreateSubFolder_(parentFolder, name) {
  const clean = String(name || '기타').replace(/[\/\\?%*:|"<>]/g, '-').trim() || '기타';
  const it = parentFolder.getFoldersByName(clean);
  return it.hasNext() ? it.next() : parentFolder.createFolder(clean);
}

function handleUploadImage_(data) {
  const folderId = String(data.folderId || '1jh2auGT5QXNY6Te2mGX0QvJGico0eMGx').trim();
  const rootFolder = DriveApp.getFolderById(folderId);
  const studentFolder = getOrCreateSubFolder_(rootFolder, data.studentName || 'Unknown');
  const hwFolder = getOrCreateSubFolder_(studentFolder, data.hwTitle || '과제');
  const mimeType = String(data.mimeType || 'image/jpeg');
  const fileName = String(data.filename || ('submit_' + Date.now() + '.jpg'));
  const bytes = Utilities.base64Decode(String(data.base64 || ''));
  const blob = Utilities.newBlob(bytes, mimeType, fileName);
  const file = hwFolder.createFile(blob);
  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (e) {}
  const fileId = file.getId();
  return {
    ok: true,
    success: true,
    fileId: fileId,
    url: 'https://drive.google.com/thumbnail?id=' + fileId + '&sz=w1600'
  };
}

function handleScanFolderProblems_(folderId) {
  const folder = DriveApp.getFolderById(String(folderId));
  const files = folder.getFiles();
  const names = [];
  while (files.hasNext()) {
    names.push(files.next().getName());
  }
  names.sort();
  return { ok: true, success: true, files: names };
}

function handleGetProblemImage_(folderId, fileName) {
  const folder = DriveApp.getFolderById(String(folderId));
  const it = folder.getFilesByName(String(fileName));
  if (!it.hasNext()) return { ok: false, success: false, error: 'File not found' };
  const file = it.next();
  const blob = file.getBlob();
  const b64 = Utilities.base64Encode(blob.getBytes());
  return {
    ok: true,
    success: true,
    dataUrl: 'data:' + blob.getContentType() + ';base64,' + b64
  };
}

function handleGradeWithAI_(data) {
  const apiKey = PropertiesService.getScriptProperties().getProperty('OPENROUTER_API_KEY');
  if (!apiKey || !String(apiKey).trim()) {
    return { ok: false, success: false, error: 'OPENROUTER_API_KEY not configured in Script Properties' };
  }
  const model = String(data.model || 'liquid/d1.3-ultra').trim();
  const correctAnswer = String(data.correctAnswer || '').trim();
  const studentAnswer = String(data.studentAnswer || '').trim();

  const statePayload = '[Math Equivalence Verification Task]\n'
    + 'Student Answer: ' + studentAnswer + '\n'
    + 'Official Answer Key: ' + correctAnswer + '\n'
    + "Evaluate if student answer is mathematically equivalent to the official key, accounting for Korean mathematical terms and natural phrasing (e.g., '파이'/'원주율'=π, '루트'=√, '세타'=θ, '3분의 10파이'=10π/3, '마이너스'='-', '도'=°, '각C'=∠C, '선분 AB'=AB, '1번 그리고 5번'='1, 5', omitting sub-question labels like '(1) ... (2) ...'), or matches the correct multiple-choice option number (1~5 or ①~⑤).";

  const payload = {
    model: model,
    state: statePayload,
    questions: {
      is_equivalent: {
        type: 'choice',
        instructions: 'Determine whether the student answer is mathematically equivalent to the official key (including Korean math expressions like 파이, 루트, 세타, 도, 각, 선분, ~분의 ~) or is the correct choice number.',
        criteria: {
          EQUIVALENT: 'The student answer is mathematically identical, numerically equal, algebraically equivalent, or matches the official key despite Korean/formatting differences.',
          DIFFERENT: 'The student answer is mathematically different in value, sign, or wrong option number.'
        }
      },
      score: {
        type: 'score',
        instructions: 'Rate the correctness score out of 10 points based on mathematical equivalence.',
        criteria: ['0', '2', '4', '6', '8', '10']
      },
      confidence_noul: {
        type: 'noul',
        instructions: 'Probability that the student answer is correct and equivalent to the key.',
        criteria: {
          true: 'Student answer is mathematically correct and matches key.',
          false: 'Student answer is incorrect or different from key.'
        }
      }
    }
  };

  const resp = UrlFetchApp.fetch('https://openrouter.ai/api/alpha/decisions', {
    method: 'post',
    contentType: 'application/json',
    headers: {
      'Authorization': 'Bearer ' + String(apiKey).trim(),
      'HTTP-Referer': 'https://leetounsung.github.io/homework-app/',
      'X-Title': 'TypeSafe Jev Homework Grader Proxy'
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });

  const code = resp.getResponseCode();
  const text = resp.getContentText();
  if (code < 200 || code >= 300) {
    return { ok: false, success: false, status: code, error: text.slice(0, 300) };
  }
  const parsed = JSON.parse(text);
  const answers = parsed.answers || parsed.decisions || {};
  const choice = answers.is_equivalent && answers.is_equivalent.choice;
  const confidence = (answers.is_equivalent && answers.is_equivalent.confidence !== undefined) ? answers.is_equivalent.confidence : 1;
  const noul = (answers.confidence_noul && answers.confidence_noul.noul !== undefined) ? answers.confidence_noul.noul : (choice === 'EQUIVALENT' ? 1.0 : 0.0);
  let finalScore = choice === 'EQUIVALENT' ? 10 : 0;
  if (answers.score && answers.score.score !== undefined) {
    finalScore = Math.min(10, Math.max(0, Math.round((answers.score.score / 5) * 10)));
  }
  const isEquivalent = choice === 'EQUIVALENT' || noul >= 0.8;

  return {
    ok: true,
    success: true,
    isEquivalent: isEquivalent,
    choice: choice,
    score: finalScore,
    noul: noul,
    confidence: confidence,
    cost: (parsed.usage && parsed.usage.cost) || 0.000015,
    model: parsed.model || model,
    provider: parsed.provider || 'GAS-Proxy'
  };
}

function handleOcrWithAI_(data) {
  const props = PropertiesService.getScriptProperties();
  const gemKey = (props.getProperty('GEMINI_API_KEY') || '').trim();
  const orKey = (props.getProperty('OPENROUTER_API_KEY') || '').trim();
  const prompt = String(data.prompt || '').trim();
  const rawImg = String(data.base64Image || '').trim();
  const mimeType = String(data.mimeType || 'image/jpeg').trim();

  if (!prompt) {
    return { ok: false, success: false, error: 'prompt is required' };
  }

  let base64Pure = rawImg;
  let fullDataUrl = rawImg;
  if (rawImg && rawImg.indexOf('data:') === 0) {
    const commaIdx = rawImg.indexOf(',');
    if (commaIdx !== -1) base64Pure = rawImg.slice(commaIdx + 1);
  } else if (rawImg && rawImg.indexOf('http') !== 0) {
    fullDataUrl = 'data:' + mimeType + ';base64,' + rawImg;
  }

  // 1순위: Google AI Studio 무료 한도 (GEMINI_API_KEY가 스크립트 속성에 있을 때)
  if (gemKey) {
    try {
      const parts = [{ text: prompt }];
      if (base64Pure && base64Pure.indexOf('http') !== 0) {
        parts.push({ inlineData: { mimeType: mimeType, data: base64Pure } });
      }
      const gemResp = UrlFetchApp.fetch(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent?key=' + gemKey,
        {
          method: 'post',
          contentType: 'application/json',
          payload: JSON.stringify({
            contents: [{ role: 'user', parts: parts }],
            generationConfig: { temperature: 0.0, maxOutputTokens: 1000 }
          }),
          muteHttpExceptions: true
        }
      );
      if (gemResp.getResponseCode() >= 200 && gemResp.getResponseCode() < 300) {
        const gemJson = JSON.parse(gemResp.getContentText());
        const gemText = (
          gemJson.candidates &&
          gemJson.candidates[0] &&
          gemJson.candidates[0].content &&
          gemJson.candidates[0].content.parts &&
          gemJson.candidates[0].content.parts[0] &&
          gemJson.candidates[0].content.parts[0].text
        ) || '';
        if (String(gemText).trim()) {
          return { ok: true, success: true, content: String(gemText).trim(), model: 'gemini-2.5-flash-lite (AI Studio)' };
        }
      }
    } catch (e) {}
  }

  // 2순위: OpenRouter Vision (google/gemini-2.5-flash-lite -> qwen/qwen3-vl-30b-a3b-instruct)
  if (!orKey) {
    return { ok: false, success: false, error: 'OPENROUTER_API_KEY (또는 GEMINI_API_KEY)가 스크립트 속성에 등록되지 않았습니다.' };
  }

  const contentArr = [{ type: 'text', text: prompt }];
  if (fullDataUrl) {
    contentArr.push({ type: 'image_url', image_url: { url: fullDataUrl } });
  }

  const models = ['google/gemini-2.5-flash-lite', 'qwen/qwen3-vl-30b-a3b-instruct'];
  let lastErr = '';
  for (let i = 0; i < models.length; i++) {
    const m = models[i];
    const resp = UrlFetchApp.fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'post',
      contentType: 'application/json',
      headers: {
        'Authorization': 'Bearer ' + orKey,
        'HTTP-Referer': 'https://leetounsung.github.io/homework-app/',
        'X-Title': 'Homework App OCR Proxy'
      },
      payload: JSON.stringify({
        model: m,
        messages: [{ role: 'user', content: contentArr }],
        temperature: 0.0,
        max_tokens: 1000
      }),
      muteHttpExceptions: true
    });
    const code = resp.getResponseCode();
    const txt = resp.getContentText();
    if (code >= 200 && code < 300) {
      const parsed = JSON.parse(txt);
      const out = (parsed.choices && parsed.choices[0] && parsed.choices[0].message && parsed.choices[0].message.content) || '';
      if (String(out).trim()) {
        return { ok: true, success: true, content: String(out).trim(), model: m };
      }
    } else {
      lastErr = 'HTTP ' + code + ': ' + txt.slice(0, 200);
    }
  }
  return { ok: false, success: false, error: lastErr || 'OCR proxy failed' };
}

function getOrCreateSheet_(type) {
  const cfg = SHEETS[type] || SHEETS.timer;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(cfg.name);
  if (!sheet) {
    sheet = ss.insertSheet(cfg.name);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(cfg.headers);
    sheet.setFrozenRows(1);
  }
  return { sheet, headers: cfg.headers };
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  try {
    const type = (e && e.parameter && e.parameter.type) ? String(e.parameter.type).trim() : 'timer';
    const studentFilter = (e && e.parameter && e.parameter.student) ? String(e.parameter.student).trim() : '';

    if (type === 'homework') {
      return jsonResponse_(readHomeworkData_());
    }

    if (type === 'archive') {
      const { sheet, headers } = getOrCreateSheet_('archive');
      const lastRow = sheet.getLastRow();
      if (lastRow <= 1) return jsonResponse_({ ok: true, items: [] });
      const values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
      const items = values.map((r, idx) => ({
        id: String(r[0] || `arc-row-${idx + 2}`),
        subject: String(r[1] || '공통수학1').trim(),
        unit: String(r[2] || '전범위').trim(),
        level: String(r[3] || '공통 교재').trim(),
        title: String(r[4] || '').trim(),
        pdfUrl: String(r[5] || '').trim(),
        memo: String(r[6] || '').trim(),
        createdAt: String(r[7] || ''),
        fromCloud: true
      })).filter(it => it.title && it.pdfUrl).reverse();
      return jsonResponse_({ ok: true, items });
    }

    if (type === 'videos') {
      const { sheet, headers } = getOrCreateSheet_('videos');
      const lastRow = sheet.getLastRow();
      if (lastRow <= 1) return jsonResponse_({ ok: true, items: [] });
      const values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
      const items = values.map(r => ({
        id: String(r[0] || ''),
        student: String(r[1] || '공통').trim(),
        title: String(r[2] || ''),
        subject: String(r[3] || '수학'),
        unit: String(r[4] || ''),
        url: String(r[5] || ''),
        note: String(r[6] || ''),
        createdAt: String(r[7] || '')
      })).filter(it => it.url).reverse();
      return jsonResponse_({ ok: true, items });
    }

    if (type === 'school') {
      const { sheet, headers } = getOrCreateSheet_('school');
      const lastRow = sheet.getLastRow();
      if (lastRow <= 1) return jsonResponse_({ ok: true, items: [] });
      const values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
      const items = values.map(r => ({
        id: String(r[0] || ''),
        studentName: String(r[1] || '').trim(),
        title: String(r[2] || ''),
        subject: String(r[3] || '공통수학1'),
        category: String(r[4] || '📄 프린트/유인물'),
        pdfUrl: String(r[5] || ''),
        memo: String(r[6] || ''),
        createdAt: String(r[7] || '')
      })).filter(it => it.title).reverse();
      return jsonResponse_({ ok: true, items });
    }

    // 기본: StudyLogs (타이머)
    const { sheet, headers } = getOrCreateSheet_('timer');
    const lastRow = sheet.getLastRow();
    if (lastRow <= 1) return jsonResponse_({ ok: true, logs: [] });
    const values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
    const logs = [];
    for (let i = 0; i < values.length; i++) {
      const row = values[i];
      const student = String(row[2] || '').trim();
      if (studentFilter && student !== studentFilter) continue;
      logs.push({
        id: Number(row[0]) || row[0],
        date: String(row[1] || ''),
        student: student,
        subject: String(row[3] || ''),
        seconds: Number(row[4]) || 0,
        savedAt: String(row[5] || '')
      });
    }
    logs.sort((a, b) => Number(b.id) - Number(a.id));
    return jsonResponse_({ ok: true, logs });
  } catch (err) {
    return jsonResponse_({ ok: false, error: String(err) });
  }
}

function deleteRowById_(sheet, targetId) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1 || !targetId) return;
  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = ids.length - 1; i >= 0; i--) {
    if (String(ids[i][0]) === String(targetId)) {
      sheet.deleteRow(i + 2);
      break;
    }
  }
}

function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const data = JSON.parse(raw);
    const type = String(data.type || 'timer').trim();
    const action = String(data.action || 'add').trim();

    if (action === 'updateData' || type === 'homework') {
      const payloadData = Array.isArray(data.data) ? data.data : [];
      return jsonResponse_(writeHomeworkData_(payloadData, Boolean(data.forceOverwrite)));
    }

    if (action === 'uploadImage') {
      return jsonResponse_(handleUploadImage_(data));
    }

    if (action === 'scanFolderProblems') {
      return jsonResponse_(handleScanFolderProblems_(data.folderId));
    }

    if (action === 'getProblemImage') {
      return jsonResponse_(handleGetProblemImage_(data.folderId, data.fileName));
    }

    if (action === 'gradeWithAI') {
      return jsonResponse_(handleGradeWithAI_(data));
    }

    if (action === 'ocrWithAI') {
      return jsonResponse_(handleOcrWithAI_(data));
    }

    if (type === 'archive') {
      const { sheet } = getOrCreateSheet_('archive');
      if (action === 'delete') {
        deleteRowById_(sheet, data.id);
        return jsonResponse_({ ok: true, deleted: data.id });
      }
      const id = String(data.id || `arc-${Date.now()}`);
      deleteRowById_(sheet, id);
      sheet.appendRow([
        id,
        String(data.subject || '공통수학1').trim(),
        String(data.unit || '전범위').trim(),
        String(data.level || '공통 교재').trim(),
        String(data.title || '').trim(),
        String(data.pdfUrl || data.url || '').trim(),
        String(data.memo || '').trim(),
        String(data.createdAt || new Date().toISOString().slice(0, 10))
      ]);
      return jsonResponse_({ ok: true, id });
    }

    if (type === 'videos') {
      const { sheet } = getOrCreateSheet_('videos');
      if (action === 'delete') {
        deleteRowById_(sheet, data.id);
        return jsonResponse_({ ok: true, deleted: data.id });
      }
      const id = String(data.id || `vid-${Date.now()}`);
      deleteRowById_(sheet, id);
      sheet.appendRow([
        id,
        String(data.student || '공통').trim(),
        String(data.title || ''),
        String(data.subject || '수학'),
        String(data.unit || ''),
        String(data.url || ''),
        String(data.note || ''),
        String(data.createdAt || new Date().toISOString().slice(0, 10))
      ]);
      return jsonResponse_({ ok: true, id });
    }

    if (type === 'school') {
      const { sheet } = getOrCreateSheet_('school');
      if (action === 'delete') {
        deleteRowById_(sheet, data.id);
        return jsonResponse_({ ok: true, deleted: data.id });
      }
      const id = String(data.id || `sch-${Date.now()}`);
      deleteRowById_(sheet, id);
      sheet.appendRow([
        id,
        String(data.studentName || '').trim(),
        String(data.title || ''),
        String(data.subject || '공통수학1'),
        String(data.category || '📄 프린트/유인물'),
        String(data.pdfUrl || ''),
        String(data.memo || ''),
        String(data.createdAt || new Date().toISOString().slice(0, 10))
      ]);
      return jsonResponse_({ ok: true, id });
    }

    // 기본: timer
    const { sheet } = getOrCreateSheet_('timer');
    if (action === 'delete') {
      deleteRowById_(sheet, data.id);
      return jsonResponse_({ ok: true, deleted: data.id });
    }
    const id = data.id || Date.now();
    const cappedSec = Math.min(10800, Math.max(0, Number(data.seconds) || 0));
    sheet.appendRow([
      id,
      "'" + String(data.date || ''),
      String(data.student || 'guest').trim(),
      String(data.subject || ''),
      cappedSec,
      "'" + String(data.savedAt || ''),
      new Date().toISOString()
    ]);
    return jsonResponse_({ ok: true, id });
  } catch (err) {
    return jsonResponse_({ ok: false, error: String(err) });
  }
}
