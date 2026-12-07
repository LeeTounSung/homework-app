/**
 * homework-app 통합 클라우드 동기화 Apps Script v4
 * (📝 숙제 제출/정답 동기화 + 🖼️ 풀이 이미지 Drive 업로드 + ⏰ 스터디 타이머 + 🎬 수학학습 영상 + 🏫 학교 자료실 + 📁 수학자료 구글드라이브 링크)
 *
 * [업데이트 방법]
 * 1. 기존 구글 시트 상단 메뉴 [확장 프로그램] -> [Apps Script] 열기
 * 2. 기존 코드를 모두 지우고 아래 코드를 그대로 붙여넣기 -> 저장(Ctrl+S)
 * 3. 우측 상단 [배포] -> [배포 관리] -> 연필(수정) 아이콘 -> 버전: [새 버전] 선택 -> [배포] 클릭!
 *    (※ 배포 관리에서 새 버전으로 업데이트하면 기존 웹 앱 URL이 그대로 유지됩니다!)
 */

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
      prevHw.submittedProblems.forEach(pSub => {
        const exists = incSubs.some(iSub =>
          (iSub.groupId === pSub.groupId || !iSub.groupId || !pSub.groupId) &&
          Number(iSub.problemNumber) === Number(pSub.problemNumber)
        );
        if (!exists) {
          incSubs.push(pSub);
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
    sheet.appendRow([
      id,
      String(data.date || ''),
      String(data.student || 'guest').trim(),
      String(data.subject || ''),
      Number(data.seconds) || 0,
      String(data.savedAt || ''),
      new Date().toISOString()
    ]);
    return jsonResponse_({ ok: true, id });
  } catch (err) {
    return jsonResponse_({ ok: false, error: String(err) });
  }
}
