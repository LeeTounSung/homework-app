/**
 * homework-app 통합 클라우드 동기화 Apps Script v3
 * (⏰ 스터디 타이머 + 🎬 수학학습 영상 + 🏫 학교 자료실 + 📁 수학자료 구글드라이브 링크)
 *
 * [업데이트 방법]
 * 1. 기존 구글 시트 상단 메뉴 [확장 프로그램] -> [Apps Script] 열기
 * 2. 기존 코드를 모두 지우고 아래 코드를 그대로 붙여넣기 -> 저장(Ctrl+S)
 * 3. 우측 상단 [배포] -> [배포 관리] -> 연필(수정) 아이콘 -> 버전: [새 버전] 선택 -> [배포] 클릭!
 *    (※ 배포 관리에서 새 버전으로 업데이트하면 기존 웹 앱 URL이 그대로 유지됩니다!)
 */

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
