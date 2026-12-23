import React, { useState, useEffect, useMemo } from 'react';
import { scanGradedWorkbookPages } from '../utils/gemini';

const SUBJECT_OPTIONS = [
  '공통수학1',
  '공통수학2',
  '대수',
  '미적분Ⅰ',
  '확률과 통계',
  '미적분Ⅱ',
  '기하',
  '중2-2 수학'
];

const WORKBOOK_PRESETS = [
  'RPM',
  '쎈',
  '고쟁이',
  '풍산자',
  '블랙라벨',
  '마플',
  '올림포스고난도',
  '일품',
  'EBS 수특',
  '마더텅',
  '개념플러스유형',
  '직접입력'
];

const MAX_SCAN_PAGES = 10;
const MAX_RANGE_COUNT = 200;

const parseQnoToken = (raw) => {
  const s = String(raw || '').trim().replace(/\s+/g, '');
  if (!s) return null;
  let status = 'correct';
  let body = s;
  if (/[xX×\/△★☆]$/.test(body)) {
    status = 'incorrect';
    body = body.slice(0, -1).trim();
  } else if (/[oO○✓]$/.test(body)) {
    status = 'correct';
    body = body.slice(0, -1).trim();
  }
  body = body.replace(/번$/g, '');
  const hyphen = body.match(/^(\d+)-(\d+)$/);
  if (hyphen) {
    const a = String(parseInt(hyphen[1], 10));
    const bRaw = hyphen[2];
    const bNum = parseInt(bRaw, 10);
    if (!Number.isFinite(bNum)) return null;
    const display = `${a}-${bRaw.length >= 3 ? String(bNum).padStart(3, '0') : String(bNum)}`;
    return { key: display, problemNumber: display, displayNumber: display, status };
  }
  const pure = body.match(/^0*(\d+)$/);
  if (pure) {
    const n = parseInt(pure[1], 10);
    if (!Number.isFinite(n) || n <= 0) return null;
    const display = String(n);
    return { key: display, problemNumber: n, displayNumber: display, status };
  }
  return null;
};

const compareKeys = (a, b) => {
  const pa = String(a).split('-').map(v => parseInt(v, 10));
  const pb = String(b).split('-').map(v => parseInt(v, 10));
  if (Number.isFinite(pa[0]) && Number.isFinite(pb[0]) && pa[0] !== pb[0]) {
    return pa[0] - pb[0];
  }
  if (pa.length > 1 || pb.length > 1) {
    const a2 = Number.isFinite(pa[1]) ? pa[1] : 0;
    const b2 = Number.isFinite(pb[1]) ? pb[1] : 0;
    if (a2 !== b2) return a2 - b2;
  }
  return String(a).localeCompare(String(b), 'ko', { numeric: true });
};

const compressImageForOcr = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 1400;
          let width = img.naturalWidth || img.width || 1000;
          let height = img.naturalHeight || img.height || 1000;
          if (width > maxDim || height > maxDim) {
            if (width >= height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', 0.8));
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = () => reject(new Error('이미지를 불러오지 못했습니다.'));
      img.src = ev.target?.result;
    };
    reader.onerror = () => reject(new Error('파일을 읽지 못했습니다.'));
    reader.readAsDataURL(file);
  });

export default function SelfStudyBulkModal({
  isOpen,
  onClose,
  isAdmin,
  currentUser,
  allStudentNames = [],
  defaultStudent = '',
  onSaveBatch
}) {
  const [mode, setMode] = useState('scan'); // 'scan' | 'range'
  const [selectedStudent, setSelectedStudent] = useState('');
  const [subject, setSubject] = useState('공통수학1');
  const [workbookPreset, setWorkbookPreset] = useState('RPM');
  const [customWorkbook, setCustomWorkbook] = useState('');
  const [chapter, setChapter] = useState('');

  // Scan tab state
  const [pageImages, setPageImages] = useState([]); // [{ id, name, dataUrl }]
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState('');
  const [scanSummary, setScanSummary] = useState('');
  const [scanItems, setScanItems] = useState([]); // [{ key, problemNumber, displayNumber, status: 'correct'|'incorrect'|'skip' }]
  const [manualAddText, setManualAddText] = useState('');

  // Range tab state
  const [rangeStart, setRangeStart] = useState('');
  const [rangeEnd, setRangeEnd] = useState('');
  const [rangeItems, setRangeItems] = useState([]);
  const [wrongInputText, setWrongInputText] = useState('');

  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedStudent(
      !isAdmin && currentUser
        ? currentUser
        : (defaultStudent || allStudentNames[0] || '')
    );
    setPageImages([]);
    setScanProgress('');
    setScanSummary('');
    setScanItems([]);
    setManualAddText('');
    setRangeItems([]);
    setWrongInputText('');
    setIsScanning(false);
    setIsSaving(false);
  }, [isOpen, isAdmin, currentUser, defaultStudent, allStudentNames]);

  const effectiveWorkbook = workbookPreset === '직접입력' ? customWorkbook.trim() : workbookPreset;
  const activeList = mode === 'scan' ? scanItems : rangeItems;

  const stats = useMemo(() => {
    let correct = 0;
    let incorrect = 0;
    let skipped = 0;
    activeList.forEach(item => {
      if (item.status === 'correct') correct += 1;
      else if (item.status === 'incorrect') incorrect += 1;
      else skipped += 1;
    });
    return { correct, incorrect, skipped, valid: correct + incorrect };
  }, [activeList]);

  if (!isOpen) return null;

  const cycleItemStatus = (setter, key) => {
    setter(prev =>
      prev.map(item => {
        if (item.key !== key) return item;
        const nextStatus =
          item.status === 'correct'
            ? 'incorrect'
            : item.status === 'incorrect'
              ? 'skip'
              : 'correct';
        return { ...item, status: nextStatus };
      })
    );
  };

  const handleSelectPages = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    const remain = Math.max(0, MAX_SCAN_PAGES - pageImages.length);
    if (remain === 0) {
      alert(`한 번에 최대 ${MAX_SCAN_PAGES}장까지 스캔할 수 있습니다.`);
      return;
    }
    const targetFiles = files.slice(0, remain);
    try {
      const compressed = await Promise.all(
        targetFiles.map(async (file, idx) => ({
          id: `${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
          name: file.name,
          dataUrl: await compressImageForOcr(file)
        }))
      );
      setPageImages(prev => [...prev, ...compressed].slice(0, MAX_SCAN_PAGES));
      if (files.length > remain) {
        alert(`최대 ${MAX_SCAN_PAGES}장 제한으로 앞 ${remain}장만 추가되었습니다.`);
      }
    } catch (err) {
      alert(`이미지 준비 실패: ${err?.message || err}`);
    }
  };

  const handleRemovePage = (id) => {
    setPageImages(prev => prev.filter(p => p.id !== id));
  };

  const handleStartScan = async () => {
    if (pageImages.length === 0) {
      alert('먼저 채점된 문제집 사진을 1장 이상 선택하세요.');
      return;
    }
    setIsScanning(true);
    setScanSummary('');
    setScanProgress(`1 / ${pageImages.length}페이지 판독 준비 중...`);
    try {
      const result = await scanGradedWorkbookPages(
        pageImages.map(p => p.dataUrl),
        {
          workbook: effectiveWorkbook,
          subject,
          onProgress: ({ current, total, status }) => {
            if (status === 'scanning') {
              setScanProgress(`${current} / ${total}페이지 판독 중...`);
            } else {
              setScanProgress('');
            }
          }
        }
      );

      const errorPages = result.pageStats.filter(p => p.error);
      const nextMap = new Map(scanItems.map(it => [it.key, it]));
      result.items.forEach(it => {
        const key = String(it.displayNumber);
        nextMap.set(key, {
          key,
          problemNumber: it.problemNumber,
          displayNumber: it.displayNumber,
          status: it.status
        });
      });
      const merged = Array.from(nextMap.values()).sort((a, b) => compareKeys(a.key, b.key));
      setScanItems(merged);

      const cCount = result.items.filter(x => x.status === 'correct').length;
      const wCount = result.items.filter(x => x.status === 'incorrect').length;
      const errMsg = errorPages.length > 0 ? ` (실패 ${errorPages.length}장)` : '';
      setScanSummary(`총 ${result.items.length}문항 추출 (⭕ ${cCount} · ❌ ${wCount})${errMsg}`);
    } catch (err) {
      alert(`AI O/X 스캔 오류: ${err?.message || err}`);
    } finally {
      setIsScanning(false);
      setScanProgress('');
    }
  };

  const handleManualAdd = () => {
    const tokens = manualAddText.split(/[,\s]+/).map(t => t.trim()).filter(Boolean);
    if (tokens.length === 0) return;
    const nextMap = new Map(scanItems.map(it => [it.key, it]));
    let added = 0;
    tokens.forEach(tok => {
      const parsed = parseQnoToken(tok);
      if (parsed) {
        nextMap.set(parsed.key, parsed);
        added += 1;
      }
    });
    if (added === 0) {
      alert('예: 181, 182x, 2-073 형식으로 번호를 입력하세요.');
      return;
    }
    setScanItems(Array.from(nextMap.values()).sort((a, b) => compareKeys(a.key, b.key)));
    setManualAddText('');
  };

  const handleGenerateRange = () => {
    const s = parseInt(rangeStart, 10);
    const e = parseInt(rangeEnd, 10);
    if (!Number.isFinite(s) || !Number.isFinite(e) || s <= 0 || e < s) {
      alert('올바른 시작 번호와 끝 번호를 입력하세요. (예: 101 ~ 135)');
      return;
    }
    const count = e - s + 1;
    if (count > MAX_RANGE_COUNT) {
      alert(`한 번에 최대 ${MAX_RANGE_COUNT}문항까지 생성할 수 있습니다.`);
      return;
    }
    const generated = [];
    for (let n = s; n <= e; n++) {
      generated.push({
        key: String(n),
        problemNumber: n,
        displayNumber: String(n),
        status: 'correct'
      });
    }
    setRangeItems(generated);
  };

  const handleApplyWrongNumbers = () => {
    const tokens = wrongInputText.split(/[,\s]+/).map(t => t.trim()).filter(Boolean);
    if (tokens.length === 0) return;
    if (rangeItems.length === 0) {
      alert('먼저 시작~끝 번호로 그리드를 생성하세요.');
      return;
    }
    const wrongKeys = new Set();
    tokens.forEach(tok => {
      const parsed = parseQnoToken(tok);
      if (parsed) wrongKeys.add(parsed.key);
    });
    if (wrongKeys.size === 0) {
      alert('예: 14, 27, 39 처럼 틀린 번호를 입력하세요.');
      return;
    }
    setRangeItems(prev =>
      prev.map(item =>
        wrongKeys.has(item.key) ? { ...item, status: 'incorrect' } : item
      )
    );
    setWrongInputText('');
  };

  const handleSave = async () => {
    const targetStudent = !isAdmin && currentUser ? currentUser : selectedStudent;
    if (!targetStudent) {
      alert('저장할 학생을 선택하세요.');
      return;
    }
    if (!subject) {
      alert('과목을 선택하세요.');
      return;
    }
    if (!effectiveWorkbook) {
      alert('교재를 선택하거나 직접 입력하세요.');
      return;
    }
    const validItems = activeList
      .filter(it => it.status === 'correct' || it.status === 'incorrect')
      .map(it => ({
        problemNumber: it.problemNumber,
        customDisplayNumber: it.displayNumber,
        status: it.status,
        workbook: effectiveWorkbook,
        subject,
        chapter: chapter.trim(),
        sourceMode: mode === 'scan' ? 'page_scan' : 'range_input'
      }));

    if (validItems.length === 0) {
      alert('저장할 문항이 없습니다. 스캔하거나 번호 구간을 생성하세요.');
      return;
    }

    setIsSaving(true);
    try {
      await onSaveBatch(targetStudent, validItems, {
        workbook: effectiveWorkbook,
        subject,
        chapter: chapter.trim(),
        sourceMode: mode === 'scan' ? 'page_scan' : 'range_input'
      });
      const cCnt = validItems.filter(x => x.status === 'correct').length;
      const wCnt = validItems.filter(x => x.status === 'incorrect').length;
      alert(`✅ ${targetStudent} · ${effectiveWorkbook} (${subject}) ${validItems.length}문항(⭕ ${cCnt} / ❌ ${wCnt}) 저장 완료!\n옵시디언 번호 매칭으로 성장맵에 반영됩니다.`);
      onClose();
    } catch (err) {
      alert(`저장 실패: ${err?.message || err}`);
    } finally {
      setIsSaving(false);
    }
  };

  const renderChipGrid = (items, setter) => {
    if (items.length === 0) return null;
    return (
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(66px, 1fr))',
          gap: '7px',
          maxHeight: '240px',
          overflowY: 'auto',
          padding: '8px',
          backgroundColor: '#13141A',
          borderRadius: '10px',
          border: '1px solid #2D3344'
        }}
      >
        {items.map(it => {
          const isOk = it.status === 'correct';
          const isWrong = it.status === 'incorrect';
          const bg = isOk
            ? 'rgba(16, 185, 129, 0.16)'
            : isWrong
              ? 'rgba(239, 68, 68, 0.2)'
              : 'rgba(100, 116, 139, 0.12)';
          const border = isOk ? '#10B981' : isWrong ? '#EF4444' : '#475569';
          const color = isOk ? '#6EE7B7' : isWrong ? '#FCA5A5' : '#64748B';
          const icon = isOk ? '⭕' : isWrong ? '❌' : '제외';
          return (
            <button
              key={it.key}
              type="button"
              onClick={() => cycleItemStatus(setter, it.key)}
              style={{
                padding: '7px 4px',
                borderRadius: '8px',
                border: `1.5px solid ${border}`,
                backgroundColor: bg,
                color,
                fontSize: '12px',
                fontWeight: 'bold',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '2px',
                opacity: it.status === 'skip' ? 0.55 : 1,
                textDecoration: it.status === 'skip' ? 'line-through' : 'none'
              }}
            >
              <span style={{ color: it.status === 'skip' ? '#94A3B8' : '#FFFFFF', fontSize: '12.5px' }}>
                {it.displayNumber}
              </span>
              <span style={{ fontSize: '10.5px' }}>{icon}</span>
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <div
      className="modal-overlay"
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: 'rgba(0,0,0,0.86)',
        zIndex: 1050,
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        padding: '12px'
      }}
    >
      <div
        className="modal-content"
        style={{
          backgroundColor: '#1E1E24',
          borderRadius: '16px',
          padding: '20px',
          maxWidth: '560px',
          width: '100%',
          maxHeight: '92vh',
          overflowY: 'auto',
          border: '1px solid #10B981',
          color: '#FFFFFF',
          boxShadow: '0 10px 36px rgba(0,0,0,0.65)'
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
          <h3 style={{ margin: 0, fontSize: '17px', display: 'flex', alignItems: 'center', gap: '8px', color: '#FFFFFF' }}>
            <span>📚 문제집 O/X 일괄 수집</span>
          </h3>
          <button
            type="button"
            onClick={onClose}
            style={{ background: 'none', border: 'none', color: '#94A3B8', fontSize: '20px', cursor: 'pointer' }}
          >
            ✕
          </button>
        </div>
        <p style={{ fontSize: '12px', color: '#94A3B8', margin: '0 0 14px 0', lineHeight: '1.45' }}>
          채점된 페이지 사진 또는 번호 구간으로 ⭕/❌만 가볍게 수집합니다. 문제 번호는 옵시디언 DB와 매칭되어 성장맵에 자동 반영됩니다.
        </p>

        {/* Common Meta */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '14px' }}>
          {isAdmin && (
            <div>
              <div style={{ fontSize: '12px', color: '#CBD5E1', fontWeight: 'bold', marginBottom: '6px' }}>대상 학생</div>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                {allStudentNames.map(name => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => setSelectedStudent(name)}
                    style={{
                      padding: '5px 11px',
                      borderRadius: '14px',
                      border: selectedStudent === name ? '1.5px solid #10B981' : '1px solid #444',
                      backgroundColor: selectedStudent === name ? '#064E3B' : '#2A2C38',
                      color: selectedStudent === name ? '#6EE7B7' : '#94A3B8',
                      fontSize: '12px',
                      fontWeight: 'bold',
                      cursor: 'pointer'
                    }}
                  >
                    👤 {name}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <div style={{ fontSize: '12px', color: '#CBD5E1', fontWeight: 'bold', marginBottom: '6px' }}>과목</div>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              {SUBJECT_OPTIONS.map(opt => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setSubject(opt)}
                  style={{
                    padding: '5px 10px',
                    borderRadius: '10px',
                    border: subject === opt ? '1.5px solid #3B82F6' : '1px solid #3B4254',
                    backgroundColor: subject === opt ? '#1E3A5F' : '#14151B',
                    color: subject === opt ? '#93C5FD' : '#94A3B8',
                    fontSize: '12px',
                    fontWeight: 'bold',
                    cursor: 'pointer'
                  }}
                >
                  {opt}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div style={{ fontSize: '12px', color: '#CBD5E1', fontWeight: 'bold', marginBottom: '6px' }}>교재 (옵시디언 자동 매칭)</div>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              {WORKBOOK_PRESETS.map(opt => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setWorkbookPreset(opt)}
                  style={{
                    padding: '5px 10px',
                    borderRadius: '10px',
                    border: workbookPreset === opt ? '1.5px solid #10B981' : '1px solid #3B4254',
                    backgroundColor: workbookPreset === opt ? '#064E3B' : '#14151B',
                    color: workbookPreset === opt ? '#6EE7B7' : '#94A3B8',
                    fontSize: '12px',
                    fontWeight: 'bold',
                    cursor: 'pointer'
                  }}
                >
                  {opt}
                </button>
              ))}
            </div>
            {workbookPreset === '직접입력' && (
              <input
                type="text"
                placeholder="교재명 직접 입력 (예: 개념원리, 올림포스 등)"
                value={customWorkbook}
                onChange={(e) => setCustomWorkbook(e.target.value)}
                style={{
                  marginTop: '8px',
                  width: '100%',
                  padding: '9px 11px',
                  backgroundColor: '#14151B',
                  border: '1px solid #475569',
                  borderRadius: '8px',
                  color: '#FFFFFF',
                  fontSize: '12.5px',
                  boxSizing: 'border-box'
                }}
              />
            )}
          </div>

          <div>
            <div style={{ fontSize: '12px', color: '#CBD5E1', fontWeight: 'bold', marginBottom: '4px' }}>
              단원 / 메모 <span style={{ color: '#64748B', fontWeight: 'normal' }}>(선택 — 비워도 번호로 자동 판별)</span>
            </div>
            <input
              type="text"
              placeholder="예: 도함수의 활용, p.42~49"
              value={chapter}
              onChange={(e) => setChapter(e.target.value)}
              style={{
                width: '100%',
                padding: '9px 11px',
                backgroundColor: '#14151B',
                border: '1px solid #3B4254',
                borderRadius: '8px',
                color: '#FFFFFF',
                fontSize: '12.5px',
                boxSizing: 'border-box'
              }}
            />
          </div>
        </div>

        {/* Mode Tabs */}
        <div style={{ display: 'flex', gap: '8px', marginBottom: '12px' }}>
          <button
            type="button"
            onClick={() => setMode('scan')}
            style={{
              flex: 1,
              padding: '9px 8px',
              borderRadius: '10px',
              border: mode === 'scan' ? '2px solid #10B981' : '1px solid #334155',
              backgroundColor: mode === 'scan' ? 'rgba(16, 185, 129, 0.16)' : '#14151B',
              color: mode === 'scan' ? '#6EE7B7' : '#94A3B8',
              fontSize: '12.5px',
              fontWeight: 'bold',
              cursor: 'pointer'
            }}
          >
            📸 채점된 페이지 스캔
          </button>
          <button
            type="button"
            onClick={() => setMode('range')}
            style={{
              flex: 1,
              padding: '9px 8px',
              borderRadius: '10px',
              border: mode === 'range' ? '2px solid #3B82F6' : '1px solid #334155',
              backgroundColor: mode === 'range' ? 'rgba(59, 130, 246, 0.16)' : '#14151B',
              color: mode === 'range' ? '#93C5FD' : '#94A3B8',
              fontSize: '12.5px',
              fontWeight: 'bold',
              cursor: 'pointer'
            }}
          >
            ⚡ 번호 구간 빠른 O/X
          </button>
        </div>

        {mode === 'scan' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div
              style={{
                padding: '7px 10px',
                borderRadius: '8px',
                backgroundColor: 'rgba(16, 185, 129, 0.1)',
                border: '1px solid rgba(16, 185, 129, 0.35)',
                color: '#A7F3D0',
                fontSize: '11.5px',
                lineHeight: '1.4'
              }}
            >
              💡 사진은 O/X 추출용으로만 쓰이고 저장되지 않아 700문항도 가볍습니다 (1회 최대 {MAX_SCAN_PAGES}장).
            </div>

            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                padding: '12px',
                border: '2px dashed #475569',
                borderRadius: '10px',
                backgroundColor: '#14151B',
                color: '#93C5FD',
                fontSize: '13px',
                fontWeight: 'bold',
                cursor: 'pointer'
              }}
            >
              <span>📷 채점된 페이지 사진 추가 ({pageImages.length}/{MAX_SCAN_PAGES})</span>
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={handleSelectPages}
                style={{ display: 'none' }}
              />
            </label>

            {pageImages.length > 0 && (
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {pageImages.map((pg, idx) => (
                  <div
                    key={pg.id}
                    style={{
                      position: 'relative',
                      width: '62px',
                      height: '80px',
                      borderRadius: '8px',
                      overflow: 'hidden',
                      border: '1px solid #475569',
                      backgroundColor: '#000'
                    }}
                  >
                    <img
                      src={pg.dataUrl}
                      alt={`스캔 페이지 ${idx + 1}`}
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                    <span
                      style={{
                        position: 'absolute',
                        bottom: '2px',
                        left: '3px',
                        backgroundColor: 'rgba(0,0,0,0.72)',
                        color: '#fff',
                        fontSize: '9.5px',
                        padding: '1px 4px',
                        borderRadius: '4px'
                      }}
                    >
                      p{idx + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemovePage(pg.id)}
                      style={{
                        position: 'absolute',
                        top: '2px',
                        right: '2px',
                        width: '18px',
                        height: '18px',
                        borderRadius: '50%',
                        border: 'none',
                        backgroundColor: 'rgba(239,68,68,0.88)',
                        color: '#fff',
                        fontSize: '10px',
                        cursor: 'pointer',
                        padding: 0,
                        lineHeight: '18px'
                      }}
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={handleStartScan}
              disabled={isScanning || pageImages.length === 0}
              style={{
                width: '100%',
                padding: '11px',
                borderRadius: '10px',
                border: 'none',
                backgroundColor: isScanning || pageImages.length === 0 ? '#334155' : '#059669',
                color: '#FFFFFF',
                fontSize: '13.5px',
                fontWeight: 'bold',
                cursor: isScanning || pageImages.length === 0 ? 'not-allowed' : 'pointer'
              }}
            >
              {isScanning ? `⏳ ${scanProgress}` : '🔍 AI O/X 스캔 시작'}
            </button>

            {scanSummary && (
              <div style={{ fontSize: '12px', color: '#6EE7B7', fontWeight: 'bold' }}>
                {scanSummary} · 칩을 탭하면 ⭕ → ❌ → 제외 순으로 수정됩니다.
              </div>
            )}

            {renderChipGrid(scanItems, setScanItems)}

            <div style={{ display: 'flex', gap: '6px' }}>
              <input
                type="text"
                placeholder="+ 번호 수동 추가 (예: 181, 182x, 2-073)"
                value={manualAddText}
                onChange={(e) => setManualAddText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleManualAdd();
                  }
                }}
                style={{
                  flex: 1,
                  padding: '8px 10px',
                  borderRadius: '8px',
                  border: '1px solid #3B4254',
                  backgroundColor: '#14151B',
                  color: '#FFFFFF',
                  fontSize: '12px'
                }}
              />
              <button
                type="button"
                onClick={handleManualAdd}
                style={{
                  padding: '8px 12px',
                  borderRadius: '8px',
                  border: '1px solid #3B82F6',
                  backgroundColor: '#1E293B',
                  color: '#93C5FD',
                  fontSize: '12px',
                  fontWeight: 'bold',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap'
                }}
              >
                추가
              </button>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <input
                type="number"
                placeholder="시작 번호 (예: 101)"
                value={rangeStart}
                onChange={(e) => setRangeStart(e.target.value)}
                style={{
                  flex: 1,
                  padding: '9px 10px',
                  borderRadius: '8px',
                  border: '1px solid #3B4254',
                  backgroundColor: '#14151B',
                  color: '#FFFFFF',
                  fontSize: '13px'
                }}
              />
              <span style={{ color: '#94A3B8', fontWeight: 'bold' }}>~</span>
              <input
                type="number"
                placeholder="끝 번호 (예: 135)"
                value={rangeEnd}
                onChange={(e) => setRangeEnd(e.target.value)}
                style={{
                  flex: 1,
                  padding: '9px 10px',
                  borderRadius: '8px',
                  border: '1px solid #3B4254',
                  backgroundColor: '#14151B',
                  color: '#FFFFFF',
                  fontSize: '13px'
                }}
              />
              <button
                type="button"
                onClick={handleGenerateRange}
                style={{
                  padding: '9px 12px',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#2563EB',
                  color: '#FFFFFF',
                  fontSize: '12.5px',
                  fontWeight: 'bold',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap'
                }}
              >
                그리드 생성
              </button>
            </div>

            {rangeItems.length > 0 && (
              <>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <input
                    type="text"
                    placeholder="틀린 번호 일괄 입력 (예: 104, 117, 129)"
                    value={wrongInputText}
                    onChange={(e) => setWrongInputText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleApplyWrongNumbers();
                      }
                    }}
                    style={{
                      flex: 1,
                      padding: '8px 10px',
                      borderRadius: '8px',
                      border: '1px solid #EF4444',
                      backgroundColor: '#14151B',
                      color: '#FFFFFF',
                      fontSize: '12px'
                    }}
                  />
                  <button
                    type="button"
                    onClick={handleApplyWrongNumbers}
                    style={{
                      padding: '8px 12px',
                      borderRadius: '8px',
                      border: '1px solid #EF4444',
                      backgroundColor: 'rgba(239, 68, 68, 0.2)',
                      color: '#FCA5A5',
                      fontSize: '12px',
                      fontWeight: 'bold',
                      cursor: 'pointer',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    ❌ 일괄 표시
                  </button>
                </div>
                <div style={{ fontSize: '11.5px', color: '#94A3B8' }}>
                  기본값은 모두 ⭕ 맞음입니다. 칩을 탭해 ⭕ → ❌ → 제외 순으로 변경하세요.
                </div>
                {renderChipGrid(rangeItems, setRangeItems)}
              </>
            )}
          </div>
        )}

        {/* Footer Save Bar */}
        <div
          style={{
            marginTop: '16px',
            paddingTop: '12px',
            borderTop: '1px solid #2D3344',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px'
          }}
        >
          <div style={{ fontSize: '12.5px', color: '#CBD5E1', textAlign: 'center' }}>
            저장 대상: <strong style={{ color: '#FFFFFF' }}>총 {stats.valid}문항</strong> (
            <span style={{ color: '#6EE7B7' }}>⭕ {stats.correct}</span> ·{' '}
            <span style={{ color: '#FCA5A5' }}>❌ {stats.incorrect}</span>
            {stats.skipped > 0 ? ` · 제외 ${stats.skipped}` : ''})
          </div>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              onClick={onClose}
              style={{
                flex: 1,
                padding: '11px',
                borderRadius: '10px',
                border: '1px solid #475569',
                backgroundColor: '#2A2C38',
                color: '#CBD5E1',
                fontSize: '13.5px',
                fontWeight: 'bold',
                cursor: 'pointer'
              }}
            >
              닫기
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving || stats.valid === 0}
              style={{
                flex: 2,
                padding: '11px',
                borderRadius: '10px',
                border: 'none',
                backgroundColor: isSaving || stats.valid === 0 ? '#334155' : '#059669',
                color: '#FFFFFF',
                fontSize: '13.5px',
                fontWeight: 'bold',
                cursor: isSaving || stats.valid === 0 ? 'not-allowed' : 'pointer'
              }}
            >
              {isSaving ? '저장 중...' : `💾 ${stats.valid}문항 일괄 저장 (성장맵 연동)`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
