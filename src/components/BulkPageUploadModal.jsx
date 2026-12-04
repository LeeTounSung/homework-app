import React, { useState, useRef } from 'react';
import { extractWorkbookPageAnswers } from '../utils/gemini';

const compressPagePhoto = (file, maxDim = 1400, quality = 0.8) => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        let width = img.width;
        let height = img.height;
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
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => reject(new Error('이미지 변환 실패'));
      img.src = e.target.result;
    };
    reader.onerror = () => reject(new Error('파일 읽기 실패'));
    reader.readAsDataURL(file);
  });
};

export default function BulkPageUploadModal({
  isOpen,
  onClose,
  hw,
  aiConfig,
  evaluateProblemsBatch
}) {
  const [pages, setPages] = useState([]); // [{ id, dataUrl, name }]
  const [isRecognizing, setIsRecognizing] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [extractedItems, setExtractedItems] = useState(null); // [{ groupId, problemNumber, studentAnswer }]
  const [errorMsg, setErrorMsg] = useState('');
  const [savedDone, setSavedDone] = useState(false);

  const galleryInputRef = useRef(null);
  const cameraInputRef = useRef(null);

  if (!isOpen || !hw) return null;

  const handleFilesSelected = async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setErrorMsg('');
    try {
      const compressed = [];
      for (const f of files) {
        const dataUrl = await compressPagePhoto(f);
        compressed.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          dataUrl,
          name: f.name || '문제집 사진'
        });
      }
      setPages(prev => [...prev, ...compressed].slice(0, 10));
      setExtractedItems(null);
      setSavedDone(false);
    } catch (err) {
      setErrorMsg('사진을 불러오는 중 오류가 발생했습니다: ' + err.message);
    } finally {
      e.target.value = '';
    }
  };

  const handleRemovePage = (id) => {
    setPages(prev => prev.filter(p => p.id !== id));
    setExtractedItems(null);
    setSavedDone(false);
  };

  const buildProblemMetaList = () => {
    const list = [];
    (hw.problemGroups || []).forEach(group => {
      (group.problems || []).forEach(num => {
        list.push({
          groupId: group.groupId,
          problemNumber: parseInt(num, 10)
        });
      });
    });
    return list;
  };

  // 1단계: 자동필기 (사진 -> 번호별 순수 LaTeX 추출 후 각 문항 답칸에 일괄 입력)
  const handleAutoRecognize = async () => {
    if (pages.length === 0) {
      setErrorMsg('먼저 문제집 사진을 1장 이상 올려주세요.');
      return;
    }
    setIsRecognizing(true);
    setErrorMsg('');
    setExtractedItems(null);
    setSavedDone(false);

    try {
      const metaList = buildProblemMetaList();
      const expectedNums = metaList.map(m => m.problemNumber);
      const metaByNum = new Map(metaList.map(m => [m.problemNumber, m]));

      const foundMap = new Map();
      for (let i = 0; i < pages.length; i++) {
        setProgressText(`${i + 1}/${pages.length}쪽 사진에서 손글씨 답안을 LaTeX로 변환 중...`);
        const found = await extractWorkbookPageAnswers(aiConfig, pages[i].dataUrl, expectedNums);
        found.forEach(item => {
          if (metaByNum.has(item.num) && !foundMap.has(item.num)) {
            foundMap.set(item.num, {
              groupId: metaByNum.get(item.num).groupId,
              problemNumber: item.num,
              studentAnswer: item.answer
            });
          }
        });
      }

      const list = Array.from(foundMap.values()).sort((a, b) => a.problemNumber - b.problemNumber);
      if (list.length === 0) {
        setErrorMsg('사진에서 풀이가 적힌 문제 번호와 답안을 찾지 못했습니다. 번호와 답이 선명하게 보이도록 다시 찍어 올려주세요.');
        setIsRecognizing(false);
        setProgressText('');
        return;
      }

      setExtractedItems(list);
      setProgressText('인식된 LaTeX 답안을 각 문항에 일괄 입력 중...');

      const batchSubmit = list.map(it => ({
        groupId: it.groupId,
        problemNumber: it.problemNumber,
        gradeResult: 'submitted',
        studentAnswer: it.studentAnswer,
        aiFeedback: null,
        upsert: true
      }));

      const nowStr = new Date().toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      const workbookPagePhotos = pages.map((p, idx) => ({
        id: p.id,
        uploadedAt: nowStr,
        label: `문제집 ${idx + 1}쪽`,
        dataUrl: p.dataUrl
      }));

      await evaluateProblemsBatch(hw.id, batchSubmit, { workbookPagePhotos });
      setSavedDone(true);
    } catch (err) {
      console.error('Auto handwriting recognition error:', err);
      setErrorMsg(err.message || '자동필기 변환 중 오류가 발생했습니다.');
    } finally {
      setIsRecognizing(false);
      setProgressText('');
    }
  };

  // 인식된 LaTeX 답안을 학생이 직접 수정했을 때 다시 저장
  const handleSaveEditedAnswers = async () => {
    if (!extractedItems || extractedItems.length === 0) return;
    setIsRecognizing(true);
    setProgressText('수정한 답안을 반영 중...');
    try {
      const batchSubmit = extractedItems
        .filter(it => String(it.studentAnswer || '').trim() !== '')
        .map(it => ({
          groupId: it.groupId,
          problemNumber: it.problemNumber,
          gradeResult: 'submitted',
          studentAnswer: String(it.studentAnswer).trim(),
          aiFeedback: null,
          upsert: true
        }));
      await evaluateProblemsBatch(hw.id, batchSubmit);
      setSavedDone(true);
      onClose();
    } catch (err) {
      setErrorMsg(err.message || '답안 저장 중 오류가 발생했습니다.');
    } finally {
      setIsRecognizing(false);
      setProgressText('');
    }
  };

  const unsolvedNums = (() => {
    if (!extractedItems) return [];
    const foundSet = new Set(extractedItems.map(r => parseInt(r.problemNumber, 10)));
    const alreadySubmittedSet = new Set(
      (hw.submittedProblems || [])
        .filter(p => p && p.status && p.status !== 'unsubmitted')
        .map(p => parseInt(p.problemNumber, 10))
    );
    const allNums = [];
    (hw.problemGroups || []).forEach(g => {
      (g.problems || []).forEach(n => allNums.push(parseInt(n, 10)));
    });
    return allNums.filter(n => !foundSet.has(n) && !alreadySubmittedSet.has(n));
  })();

  const prevSavedPhotos = Array.isArray(hw.workbookPagePhotos) ? hw.workbookPagePhotos : [];

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        backgroundColor: 'rgba(0, 0, 0, 0.78)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px'
      }}
      onClick={() => !isRecognizing && onClose()}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '560px',
          maxHeight: '90vh',
          overflowY: 'auto',
          backgroundColor: '#141927',
          borderRadius: '16px',
          border: '1px solid rgba(56, 189, 248, 0.35)',
          padding: '20px',
          color: '#F8FAFC',
          boxShadow: '0 20px 50px rgba(0,0,0,0.6)'
        }}
      >
        {/* 헤더 */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: '17px', fontWeight: '800', color: '#38BDF8', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span>📸</span>
              <span>문제집 페이지 한번에 올리기</span>
            </h3>
            <p style={{ margin: '4px 0 0 0', fontSize: '12px', color: '#94A3B8' }}>
              문제집 사진을 올리고 <strong style={{ color: '#E2E8F0' }}>자동필기</strong>를 누르면 번호별 LaTeX 답안이 자동 입력됩니다. 입력 후 바깥의 <strong style={{ color: '#C084FC' }}>[✍️ 채점하기]</strong>로 채점하세요!
            </p>
          </div>
          <button
            type="button"
            disabled={isRecognizing}
            onClick={onClose}
            style={{
              background: 'none', border: 'none', color: '#94A3B8',
              fontSize: '20px', cursor: isRecognizing ? 'not-allowed' : 'pointer', padding: '4px 8px'
            }}
          >
            ✕
          </button>
        </div>

        {/* 사진 선택/촬영 버튼 */}
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handleFilesSelected}
          style={{ display: 'none' }}
        />
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*"
          multiple
          onChange={handleFilesSelected}
          style={{ display: 'none' }}
        />

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '14px' }}>
          <button
            type="button"
            disabled={isRecognizing}
            onClick={() => cameraInputRef.current?.click()}
            style={{
              padding: '12px',
              borderRadius: '10px',
              border: '1px solid rgba(56, 189, 248, 0.45)',
              backgroundColor: 'rgba(14, 165, 233, 0.16)',
              color: '#7DD3FC',
              fontWeight: '700',
              fontSize: '13.5px',
              cursor: isRecognizing ? 'not-allowed' : 'pointer'
            }}
          >
            📷 카메라로 바로 찍기
          </button>
          <button
            type="button"
            disabled={isRecognizing}
            onClick={() => galleryInputRef.current?.click()}
            style={{
              padding: '12px',
              borderRadius: '10px',
              border: '1px solid #334155',
              backgroundColor: '#1E293B',
              color: '#E2E8F0',
              fontWeight: '700',
              fontSize: '13.5px',
              cursor: isRecognizing ? 'not-allowed' : 'pointer'
            }}
          >
            🖼️ 갤러리에서 여러 장 선택
          </button>
        </div>

        {/* 업로드된 사진 미리보기 */}
        {pages.length > 0 && (
          <div style={{ marginBottom: '14px' }}>
            <div style={{ fontSize: '12px', color: '#94A3B8', marginBottom: '8px' }}>
              올린 문제집 사진 ({pages.length}장)
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(100px, 1fr))', gap: '8px' }}>
              {pages.map((p, idx) => (
                <div key={p.id} style={{ position: 'relative', borderRadius: '8px', overflow: 'hidden', border: '1px solid #334155', aspectRatio: '3 / 4', backgroundColor: '#0F172A' }}>
                  <img src={p.dataUrl} alt={`page-${idx + 1}`} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  <span style={{
                    position: 'absolute', left: '4px', top: '4px',
                    fontSize: '10px', fontWeight: '800', padding: '2px 6px', borderRadius: '6px',
                    backgroundColor: 'rgba(15,23,42,0.85)', color: '#38BDF8'
                  }}>
                    {idx + 1}쪽
                  </span>
                  {!isRecognizing && (
                    <button
                      type="button"
                      onClick={() => handleRemovePage(p.id)}
                      style={{
                        position: 'absolute', right: '4px', top: '4px',
                        width: '22px', height: '22px', borderRadius: '50%',
                        border: 'none', backgroundColor: 'rgba(239,68,68,0.9)', color: '#fff',
                        fontSize: '12px', fontWeight: 'bold', cursor: 'pointer', lineHeight: '22px', padding: 0
                      }}
                    >
                      ✕
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 자동필기 (순수 LaTeX 답안 일괄 입력) 버튼 */}
        <button
          type="button"
          disabled={isRecognizing || pages.length === 0}
          onClick={handleAutoRecognize}
          style={{
            width: '100%',
            padding: '13px',
            borderRadius: '10px',
            border: 'none',
            background: pages.length > 0 && !isRecognizing
              ? 'linear-gradient(90deg, #0284C7, #2563EB)'
              : '#1E293B',
            color: pages.length > 0 && !isRecognizing ? '#FFFFFF' : '#64748B',
            fontWeight: '800',
            fontSize: '14.5px',
            cursor: pages.length > 0 && !isRecognizing ? 'pointer' : 'not-allowed',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px'
          }}
        >
          {isRecognizing ? (
            <>
              <span className="spinner" style={{ width: '16px', height: '16px', border: '2px solid #fff', borderTop: '2px solid transparent', borderRadius: '50%', animation: 'spin 1s linear infinite' }} />
              <span>{progressText || '자동필기 변환 중...'}</span>
            </>
          ) : (
            <span>✍️ 자동필기 ({pages.length}장 → LaTeX 답안 일괄 입력)</span>
          )}
        </button>

        {/* 오류 메시지 */}
        {errorMsg && (
          <div style={{
            marginTop: '12px',
            padding: '10px 12px',
            borderRadius: '8px',
            backgroundColor: 'rgba(239,68,68,0.14)',
            border: '1px solid rgba(239,68,68,0.4)',
            color: '#FCA5A5',
            fontSize: '12.5px',
            lineHeight: 1.5
          }}>
            ⚠️ {errorMsg}
          </div>
        )}

        {/* 자동필기 인식 결과 (수정 가능 + 바깥 [채점하기] 안내) */}
        {extractedItems && extractedItems.length > 0 && (
          <div style={{
            marginTop: '16px',
            padding: '14px',
            borderRadius: '12px',
            backgroundColor: '#0F172A',
            border: '1px solid rgba(56, 189, 248, 0.4)'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '6px', marginBottom: '8px' }}>
              <div style={{ fontSize: '14px', fontWeight: '800', color: '#34D399' }}>
                ✅ {extractedItems.length}문항 LaTeX 답안 입력 완료!
              </div>
              <span style={{ fontSize: '11px', color: '#94A3B8' }}>
                오인식된 답은 아래에서 바로 수정 가능
              </span>
            </div>

            <div style={{
              marginBottom: '10px',
              padding: '8px 10px',
              borderRadius: '8px',
              backgroundColor: 'rgba(139,92,246,0.16)',
              border: '1px solid rgba(139,92,246,0.4)',
              fontSize: '12px',
              color: '#DDD6FE'
            }}>
              💡 이제 창을 닫고 숙제 상세 화면의 보라색 <strong>[✍️ 채점하기]</strong>를 누르면 <strong>liquid/d1.3-ultra</strong>가 정답표와 비교해 한 번에 채점합니다!
            </div>

            {unsolvedNums.length > 0 && (
              <div style={{
                marginBottom: '10px',
                padding: '9px 11px',
                borderRadius: '8px',
                backgroundColor: 'rgba(245,158,11,0.12)',
                border: '1px solid rgba(245,158,11,0.35)',
                fontSize: '12px',
                color: '#E2E8F0',
                lineHeight: 1.5
              }}>
                <div>
                  <strong style={{ color: '#FBBF24' }}>⬜ 못 푼 문제 (미풀이 {unsolvedNums.length}개):</strong>{' '}
                  {unsolvedNums.map(n => `${n}번`).join(', ')}
                </div>
                <button
                  type="button"
                  disabled={isRecognizing}
                  onClick={async () => {
                    const metaList = buildProblemMetaList();
                    const metaMap = new Map(metaList.map(m => [m.problemNumber, m]));
                    const markIncorrect = unsolvedNums
                      .map(num => {
                        const m = metaMap.get(num);
                        if (!m) return null;
                        return {
                          groupId: m.groupId,
                          problemNumber: num,
                          gradeResult: 'incorrect',
                          studentAnswer: '미풀이',
                          aiFeedback: '⬜ [미풀이 → 오답 처리] 문제집 페이지에 풀이가 작성되지 않아 오답으로 기록되었습니다.',
                          upsert: true
                        };
                      })
                      .filter(Boolean);
                    if (markIncorrect.length > 0) {
                      await evaluateProblemsBatch(hw.id, markIncorrect);
                      alert(`못 푼 ${markIncorrect.length}문항을 오답(❌ 틀림)으로 반영했습니다.`);
                    }
                  }}
                  style={{
                    marginTop: '7px',
                    padding: '5px 10px',
                    borderRadius: '7px',
                    border: '1px solid rgba(239,68,68,0.5)',
                    backgroundColor: 'rgba(239,68,68,0.18)',
                    color: '#FCA5A5',
                    fontSize: '11.5px',
                    fontWeight: '700',
                    cursor: 'pointer'
                  }}
                >
                  ❌ 못 푼 {unsolvedNums.length}문항도 오답(틀림)으로 일괄 처리
                </button>
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '220px', overflowY: 'auto' }}>
              {extractedItems.map((item, idx) => (
                <div
                  key={item.problemNumber}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    padding: '7px 10px',
                    borderRadius: '8px',
                    backgroundColor: '#141927',
                    border: '1px solid #263047',
                    fontSize: '12.5px'
                  }}
                >
                  <span style={{ fontWeight: '800', color: '#38BDF8', minWidth: '38px' }}>{item.problemNumber}번</span>
                  <input
                    type="text"
                    value={item.studentAnswer}
                    onChange={(e) => {
                      const val = e.target.value;
                      setExtractedItems(prev => prev.map((it, i) => i === idx ? { ...it, studentAnswer: val } : it));
                      setSavedDone(false);
                    }}
                    style={{
                      flex: 1,
                      padding: '5px 8px',
                      borderRadius: '6px',
                      border: '1px solid #334155',
                      backgroundColor: '#0F172A',
                      color: '#FFFFFF',
                      fontFamily: 'monospace',
                      fontSize: '13px'
                    }}
                  />
                </div>
              ))}
            </div>

            <button
              type="button"
              disabled={isRecognizing}
              onClick={handleSaveEditedAnswers}
              style={{
                width: '100%',
                marginTop: '12px',
                padding: '10px',
                borderRadius: '9px',
                border: 'none',
                backgroundColor: '#10B981',
                color: '#FFFFFF',
                fontWeight: '800',
                fontSize: '13.5px',
                cursor: 'pointer'
              }}
            >
              {savedDone ? '✅ 입력 완료 · 창 닫고 [✍️ 채점하기] 누르기' : '💾 수정한 답안 저장 후 닫기'}
            </button>
          </div>
        )}

        {/* 기존에 제출된 문제집 페이지 사진 보관함 */}
        {prevSavedPhotos.length > 0 && (
          <div style={{ marginTop: '16px', paddingTop: '12px', borderTop: '1px solid #1E293B' }}>
            <div style={{ fontSize: '12px', color: '#94A3B8', marginBottom: '8px' }}>
              📂 이 숙제에 제출된 문제집 사진 ({prevSavedPhotos.length}장)
            </div>
            <div style={{ display: 'flex', gap: '8px', overflowX: 'auto', paddingBottom: '4px' }}>
              {prevSavedPhotos.map((ph, idx) => (
                <a
                  key={ph.id || idx}
                  href={ph.dataUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ flexShrink: 0, width: '72px', textDecoration: 'none' }}
                >
                  <img
                    src={ph.dataUrl}
                    alt={ph.label || '제출 사진'}
                    style={{ width: '72px', height: '92px', objectFit: 'cover', borderRadius: '6px', border: '1px solid #334155', display: 'block' }}
                  />
                  <div style={{ fontSize: '10px', color: '#94A3B8', textAlign: 'center', marginTop: '2px' }}>
                    {ph.uploadedAt || ph.label}
                  </div>
                </a>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
