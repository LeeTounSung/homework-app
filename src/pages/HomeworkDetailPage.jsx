import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useHomework } from '../context/HomeworkContext';
import ViewModeToggle from '../components/ViewModeToggle';
import BulkPageUploadModal from '../components/BulkPageUploadModal';
import { autoGradeProblemSubmission, solveProblemWithAI, checkMathEquivalenceWithAI, normalizeKoreanMath, normalizeChoiceNumber, isValidImageUrl } from '../utils/gemini';

const formatGroupLabel = (label) => {
  if (!label || typeof label !== 'string') return label;
  
  const matches = [...label.matchAll(/\[([^\]]+)\]/g)].map(m => m[1]);
  if (matches.length >= 3) {
    const page = matches.find(m => m.startsWith('p.') || m.includes('p.'));
    const range = matches.find(m => m.startsWith('번호:') || /^\d+~\d+$/.test(m));
    const contentSegments = matches.filter(m => 
      m !== matches[0] && 
      m !== page && 
      m !== range
    );
    let title = contentSegments.length > 0 ? contentSegments[contentSegments.length - 1] : matches[0];
    const details = [];
    if (page) details.push(page);
    if (range) details.push(range.startsWith('번호:') ? `${range.replace('번호:', '')}번` : `${range}번`);
    
    if (details.length > 0) {
      title += ` (${details.join(', ')})`;
    }
    return title;
  }

  if (label.includes('번호:')) return label;
  return label.replace(/-?\[(\d+~\d+|\d+)\]$/, '-[번호:$1]');
};

export default function HomeworkDetailPage() {
  const navigate = useNavigate();
  const { id } = useParams();
  const { 
    getHomeworkById, 
    addProblemRange, 
    removeProblemGroup, 
    updateHomeworkInfo, 
    updateHomeworkAnswers,
    isAdmin, 
    deleteHomework,
    evaluateProblemsBatch,
    geminiApiKey,
    aiConfig,
    isAiConfigured
  } = useHomework();
  
  // Custom Modal States
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [startNum, setStartNum] = useState('');
  const [endNum, setEndNum] = useState('');
  
  const [deleteTarget, setDeleteTarget] = useState(null); // { groupId, label }

  // Answer Key Modal State
  const [isAnswerKeyModalOpen, setIsAnswerKeyModalOpen] = useState(false);
  const [editedAnswers, setEditedAnswers] = useState({});

  // Edit Info Modal State
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editStudent, setEditStudent] = useState('');
  const [editPdfUrl, setEditPdfUrl] = useState('');
  
  // Bulk AI Grading State
  const [isBulkAiGrading, setIsBulkAiGrading] = useState(false);
  const [bulkGradingProgress, setBulkGradingProgress] = useState({ current: 0, total: 0 });
  const [isBulkUploadModalOpen, setIsBulkUploadModalOpen] = useState(false);

  // Timer logic for Autonomous Online Tests
  const [timerStatus, setTimerStatus] = useState('idle'); // 'idle', 'running', 'paused'
  const [timeLeft, setTimeLeft] = useState(0);
  const [targetMinutes, setTargetMinutes] = useState('60');
  const [isAiSolving, setIsAiSolving] = useState(false);

  const hw = getHomeworkById(id);

  const registeredCount = useMemo(() => {
    const groups = hw?.problemGroups || [];
    const groupAnsCount = groups.reduce((acc, g) => {
      if (g?.answers && typeof g.answers === 'object') {
        return acc + Object.values(g.answers).filter(v => v !== null && v !== undefined && String(typeof v === 'object' ? v.answer ?? '' : v).trim() !== '').length;
      }
      return acc;
    }, 0);
    if (groupAnsCount > 0) return groupAnsCount;
    const ans = hw?.answers || hw?.answerKey;
    if (!ans) return 0;
    if (Array.isArray(ans)) {
      return ans.filter(item => item && (item.answer !== undefined ? String(item.answer).trim() : String(item).trim())).length;
    }
    if (typeof ans === 'object') {
      return Object.values(ans).filter(val => {
        if (!val) return false;
        if (typeof val === 'object' && val.answer !== undefined) return String(val.answer).trim() !== '';
        return String(val).trim() !== '';
      }).length;
    }
    return 0;
  }, [hw?.answers, hw?.answerKey, hw?.problemGroups]);

  useEffect(() => {
    if (hw && hw.isOnlineTest) {
      const savedState = localStorage.getItem(`timer_state_${hw.id}`);
      if (savedState) {
        try {
          const data = JSON.parse(savedState);
          if (data.status === 'paused') {
            setTimeLeft(data.timeLeft);
            setTimerStatus('paused');
          } else if (data.status === 'running') {
            const remaining = Math.max(0, Math.floor((data.endTime - Date.now()) / 1000));
            setTimeLeft(remaining);
            setTimerStatus('running');
          }
        } catch (e) {
          // ignore
        }
      } else {
        // Fallback for old storage key
        const oldEndTime = localStorage.getItem(`timer_end_${hw.id}`);
        if (oldEndTime) {
          const remaining = Math.max(0, Math.floor((parseInt(oldEndTime) - Date.now()) / 1000));
          setTimeLeft(remaining);
          setTimerStatus('running');
          localStorage.setItem(`timer_state_${hw.id}`, JSON.stringify({ status: 'running', endTime: parseInt(oldEndTime) }));
        }
      }
    }
  }, [hw]);

  useEffect(() => {
    let timer;
    if (timerStatus === 'running' && timeLeft > 0) {
      timer = setInterval(() => {
        setTimeLeft(prev => prev - 1);
      }, 1000);
    }
    return () => clearInterval(timer);
  }, [timerStatus, timeLeft]);

  if (!hw) return <div style={{color: 'white', padding: '20px'}}>숙제를 찾을 수 없습니다.</div>;

  const handleEditOpen = () => {
    setEditTitle(hw.title);
    setEditDesc(hw.description);
    setEditStudent(hw.studentName || '');
    setEditPdfUrl(hw.pdfUrl || '');
    setIsEditModalOpen(true);
  };

  const handleStartTimer = () => {
    const mins = parseInt(targetMinutes);
    if (!mins || mins <= 0) return alert('올바른 시간을 입력해주세요.');
    const endTime = Date.now() + mins * 60 * 1000;
    localStorage.setItem(`timer_state_${hw.id}`, JSON.stringify({ status: 'running', endTime }));
    setTimeLeft(mins * 60);
    setTimerStatus('running');
  };

  const handlePauseTimer = () => {
    localStorage.setItem(`timer_state_${hw.id}`, JSON.stringify({ status: 'paused', timeLeft }));
    setTimerStatus('paused');
  };

  const handleResumeTimer = () => {
    const endTime = Date.now() + timeLeft * 1000;
    localStorage.setItem(`timer_state_${hw.id}`, JSON.stringify({ status: 'running', endTime }));
    setTimerStatus('running');
  };

  const formatTime = (seconds) => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const handleEditSubmit = () => {
    updateHomeworkInfo(id, editTitle, editDesc, editStudent, editPdfUrl);
    setIsEditModalOpen(false);
  };

  const handleDeleteHomework = () => {
    if (window.confirm(`'${hw.title}' 숙제를 완전히 삭제하시겠습니까?\n이 작업은 되돌릴 수 없습니다.`)) {
      deleteHomework(id);
      navigate('/');
    }
  };

  const problemGroups = hw.problemGroups || [];
  const submittedProblems = hw.submittedProblems || [];
  
  const rawTotal = problemGroups.reduce((sum, group) => sum + group.problems.length, 0);
  const exemptCount = submittedProblems.filter(p => p.status === 'exempt').length;
  const totalQuestions = rawTotal - exemptCount;
  
  const actualSubmittedCount = submittedProblems.filter(p => p.status !== 'exempt').length;
  
  const progressPercent = totalQuestions > 0 ? (actualSubmittedCount / totalQuestions) * 100 : 0;

  const normalizeAnswer = (str) => {
    return normalizeKoreanMath(str);
  };

  const handleOpenAnswerKeyModal = () => {
    let initial = {};
    const ans = hw?.answers || hw?.answerKey;
    if (Array.isArray(ans)) {
      ans.forEach(item => {
        if (item && item.problemNumber !== undefined) {
          initial[item.problemNumber] = item.answer !== undefined ? item.answer : item;
        }
      });
    } else if (typeof ans === 'object' && ans !== null) {
      initial = { ...ans };
    }
    (hw?.problemGroups || []).forEach(grp => {
      if (grp?.answers && typeof grp.answers === 'object') {
        Object.entries(grp.answers).forEach(([k, v]) => {
          initial[`${grp.groupId}:${k}`] = (v && typeof v === 'object' && v.answer !== undefined) ? v.answer : v;
        });
      }
    });
    setEditedAnswers(initial);
    setIsAnswerKeyModalOpen(true);
  };

  const handleSaveAnswerKey = () => {
    updateHomeworkAnswers(hw.id, editedAnswers);
    setIsAnswerKeyModalOpen(false);
    alert('정답표가 성공적으로 저장되었습니다.');
  };

  const handleAutoSolveAnswers = async () => {
    if (!isAiConfigured && !geminiApiKey) {
      alert("우측 상단 관리자 설정에서 AI(Meta Muse Spark, DeepSeek, Gemini) API 키를 먼저 등록해주세요.");
      return;
    }

    const allProbs = [];
    (hw.problemGroups || []).forEach(grp => {
      (grp.problems || []).forEach(num => {
        allProbs.push(num);
      });
    });

    if (allProbs.length === 0) {
      alert("등록된 문항이 없습니다.");
      return;
    }

    if (!window.confirm(`총 ${allProbs.length}개 문항에 대해 AI가 문제를 직접 풀고 정답표를 자동으로 생성하시겠습니까?`)) {
      return;
    }

    setIsAiSolving(true);
    const newAnswers = { ...editedAnswers };
    let solvedCount = 0;

    try {
      for (const num of allProbs) {
        const details = (hw.problemDetails && (hw.problemDetails[num] || hw.problemDetails[String(num)])) || {};
        const statement = details.statement || '';
        let probImage = details.image || null;

        if (!probImage) {
          const sp = (hw.submittedProblems || []).find(p => p.problemNumber === num);
          if (sp && isValidImageUrl(sp.imageUrl)) probImage = sp.imageUrl;
        }

        const answer = await solveProblemWithAI(aiConfig || geminiApiKey, statement, probImage);
        if (answer) {
          newAnswers[num] = answer;
          solvedCount++;
        }
      }

      setEditedAnswers(newAnswers);
      alert(`총 ${solvedCount}개 문항의 정답을 AI로 자동 생성했습니다!\n입력된 정답을 검토하신 후 [💾 정답 저장]을 눌러주세요.`);
    } catch (err) {
      console.error("AI Auto-solve error:", err);
      alert(`AI 정답 자동 생성 중 오류가 발생했습니다: ${err.message}`);
    } finally {
      setIsAiSolving(false);
    }
  };

  const handleBulkAiGrade = async () => {
    // 💡 미채점(submitted) 또는 오답(incorrect, indeterminate) 문제 우선 선별
    let toGrade = (hw.submittedProblems || []).filter(
      p => p.status !== 'correct' && p.status !== 'exempt' && (isValidImageUrl(p.imageUrl) || (p.studentAnswer !== null && p.studentAnswer !== undefined && String(p.studentAnswer).trim() !== ''))
    );

    // 미채점/오답이 없으면 제출된 전체 문제를 대상으로 즉시 채점 실행
    if (toGrade.length === 0) {
      toGrade = (hw.submittedProblems || []).filter(
        p => p.status !== 'exempt' && (isValidImageUrl(p.imageUrl) || (p.studentAnswer !== null && p.studentAnswer !== undefined && String(p.studentAnswer).trim() !== ''))
      );
    }

    if (toGrade.length === 0) {
      alert("채점할 제출물이 없습니다. 먼저 문제를 풀고 답안(사진 또는 번호)을 제출해주세요.");
      return;
    }

    const registeredAnswers = hw.answers || hw.answerKey || {};

    setIsBulkAiGrading(true);
    setBulkGradingProgress({ current: 0, total: toGrade.length });

    let correctCount = 0;
    let incorrectCount = 0;
    let indeterminateCount = 0;
    let autoMatchedCount = 0;
    let errors = [];
    const batchEvaluations = [];

    try {
      for (let i = 0; i < toGrade.length; i++) {
        const p = toGrade[i];
        setBulkGradingProgress({ current: i + 1, total: toGrade.length });
        
        let label = '';
        let matchedGroup = null;
        if (hw.problemGroups) {
          matchedGroup = hw.problemGroups.find(grp => grp.groupId === p.groupId) || null;
          if (matchedGroup) label = matchedGroup.label;
        }

        let correctAns = null;
        const compositeKey = `${p.groupId}:${p.problemNumber}`;
        if (matchedGroup?.answers && (matchedGroup.answers[p.problemNumber] !== undefined || matchedGroup.answers[String(p.problemNumber)] !== undefined)) {
          const rawG = matchedGroup.answers[p.problemNumber] ?? matchedGroup.answers[String(p.problemNumber)];
          correctAns = (rawG && typeof rawG === 'object' && rawG.answer !== undefined) ? rawG.answer : rawG;
        } else if (Array.isArray(registeredAnswers)) {
          const item = registeredAnswers.find(a => a && (a.problemNumber === p.problemNumber || a.problemNumber === Number(p.problemNumber)));
          correctAns = item ? (typeof item === 'object' && item.answer !== undefined ? item.answer : item) : null;
        } else if (typeof registeredAnswers === 'object' && registeredAnswers !== null) {
          const raw = registeredAnswers[compositeKey] ?? registeredAnswers[p.problemNumber] ?? registeredAnswers[String(p.problemNumber)];
          correctAns = (raw && typeof raw === 'object' && raw.answer !== undefined) ? raw.answer : raw;
        }

        const hasCorrectAns = correctAns !== null && correctAns !== undefined && String(correctAns).trim() !== '';
        const hasTextAnswer = p.studentAnswer !== null && p.studentAnswer !== undefined && String(p.studentAnswer).trim() !== '';
        const hasImage = isValidImageUrl(p.imageUrl);

        // ══════════════════════════════════════════════════════════════════
        // [하이브리드 병행 채점 엔진 (Hybrid Parallel Grading Engine)]
        // 학생이 객관식 번호(①~⑤), 수식 텍스트, 손글씨 풀이 사진 중 어떤 형태로 제출했든
        // 누락 없이 지능적으로 감지하여 상호 보완적으로 정밀 채점합니다.
        // ══════════════════════════════════════════════════════════════════

        // ── 1. 객관식 번호 / 수식 텍스트 1차 검정 (정답표 존재 시 초고속 검정) ──
        let textMatchStatus = null; // 'correct' | 'incorrect' | null
        let textFeedback = '';

        if (hasCorrectAns && hasTextAnswer) {
          const normStudent = normalizeAnswer(p.studentAnswer);
          const normCorrect = normalizeAnswer(correctAns);
          const choiceStudent = normalizeChoiceNumber(p.studentAnswer);
          const choiceCorrect = normalizeChoiceNumber(correctAns);
          const isChoiceStudent = ['1', '2', '3', '4', '5'].includes(choiceStudent);
          const isChoiceCorrect = ['1', '2', '3', '4', '5'].includes(choiceCorrect);

          // 1-A. 객관식 번호 일치 검정 (1~5번 vs ①~⑤)
          if (isChoiceStudent && isChoiceCorrect) {
            if (choiceStudent === choiceCorrect) {
              textMatchStatus = 'correct';
              textFeedback = `⭕ [객관식 정답 판정]\n- 학생 선택: ${['①','②','③','④','⑤'][parseInt(choiceStudent)-1]} (${choiceStudent}번)\n- 공식 정답: ${['①','②','③','④','⑤'][parseInt(choiceCorrect)-1]} (${choiceCorrect}번)\n- 결과: 완벽히 일치합니다!`;
            } else {
              textMatchStatus = 'incorrect';
              textFeedback = `❌ [객관식 오답 판정]\n- 학생 선택: ${['①','②','③','④','⑤'][parseInt(choiceStudent)-1]} (${choiceStudent}번)\n- 공식 정답: ${['①','②','③','④','⑤'][parseInt(choiceCorrect)-1]} (${choiceCorrect}번)\n- 결과: 선택지가 다릅니다.`;
            }
          }
          // 1-B. 완전 일치 또는 한글 수학 표현 정규화 일치 (예: 3분의 10파이 vs 10\pi/3)
          else if (normStudent === normCorrect) {
            textMatchStatus = 'correct';
            textFeedback = `⭕ [정답표 고속 일치 판정]\n- 학생 답안: ${p.studentAnswer}\n- 공식 정답: ${correctAns}\n- 결과: 수학적 표기 완전 일치 (0ms)`;
          }
          // 1-C. AI 수식 동치 판정 (TypeSafe Jev 1.14 / Gemini / DeepSeek)
          else if (isAiConfigured || geminiApiKey) {
            try {
              const equivRes = await checkMathEquivalenceWithAI(aiConfig || geminiApiKey, correctAns, p.studentAnswer);
              const isWrong = equivRes.includes('❌') || equivRes.includes('오답') || equivRes.includes('DIFFERENT') || /\[채점 결과\]\s*❌/.test(equivRes);
              const isEquiv = (equivRes.includes('⭕') || equivRes.includes('EQUIVALENT') || /\[채점 결과\]\s*⭕/.test(equivRes)) && !isWrong;
              if (isEquiv) {
                textMatchStatus = 'correct';
                textFeedback = `⭕ [수학적 동치 판정 (AI)]\n- 학생 답안: ${p.studentAnswer}\n- 공식 정답: ${correctAns}\n\n${equivRes}`;
              } else {
                textMatchStatus = 'incorrect';
                textFeedback = `❌ [수학적 동치 판정 (AI)]\n- 학생 답안: ${p.studentAnswer}\n- 공식 정답: ${correctAns}\n\n${equivRes}`;
              }
            } catch (err) {
              console.warn('AI Equivalence check error, fallback:', err);
              textMatchStatus = 'incorrect';
              textFeedback = `❌ [정답표 불일치 / AI 판정 오류]\n- 학생 답안: ${p.studentAnswer}\n- 공식 정답: ${correctAns}\n- 참고: ${err.message}`;
            }
          } else {
            textMatchStatus = 'incorrect';
            textFeedback = `❌ [정답표 불일치]\n- 학생 답안: ${p.studentAnswer}\n- 공식 정답: ${correctAns}`;
          }
        }

        // ── 2. 병행 처리 결정 로직 ──
        // (1) 텍스트 답안이 이미 정답으로 확인된 경우
        if (textMatchStatus === 'correct') {
          let finalFeedback = textFeedback;
          if (hasImage) {
            finalFeedback += `\n\n📌 [제출 형태: 🔘 선택 답안 + 📸 풀이 사진 동시 제출 완료]`;
          }
          batchEvaluations.push({ groupId: p.groupId, problemNumber: p.problemNumber, gradeResult: 'correct', aiFeedback: finalFeedback });
          correctCount++;
          autoMatchedCount++;
          continue;
        }

        // (2) 텍스트 답안이 없거나, 텍스트 답안이 오답 판정되었으나 풀이 사진(hasImage)이 있는 경우:
        // ➔ 학생이 번호를 실수로 잘못 눌렀거나, 사진만 제출한 경우를 대비하여 사진 비전(Vision) 교차 검증 실행!
        if (hasImage) {
          if (!isAiConfigured && !geminiApiKey) {
            // AI 키가 없을 때는 텍스트 결과 그대로 반영
            if (textMatchStatus) {
              batchEvaluations.push({ groupId: p.groupId, problemNumber: p.problemNumber, gradeResult: textMatchStatus, aiFeedback: textFeedback });
              if (textMatchStatus === 'correct') correctCount++; else incorrectCount++;
              autoMatchedCount++;
            } else {
              errors.push(`${p.problemNumber}번: AI API 키 미설정 (사진 채점에는 OpenRouter/Gemini API 키가 필요합니다)`);
            }
            continue;
          }

          let desc = `${hw.studentName} 학생의 ${hw.title} ${label ? `[${label}] ` : ''}${p.problemNumber}번 문제 풀이입니다.`;
          if (hasCorrectAns) {
            desc += `\n[공식 정답]: ${correctAns}`;
            if (hasTextAnswer) {
              desc += `\n(참고: 학생이 앱에서 입력한 답안은 [${p.studentAnswer}]이지만, 사진 속 풀이의 최종 답안과 비교하여 확인해주세요)`;
            }
          }

          try {
            const visionFeedback = await autoGradeProblemSubmission(aiConfig || geminiApiKey, desc, p.imageUrl, '', hasCorrectAns ? correctAns : null);
            
            const isIndeterminate = visionFeedback.includes('채점 불가') || visionFeedback.includes('채점불가') || visionFeedback.includes('🔺') || visionFeedback.includes('확인 필요');
            const isWrong = visionFeedback.includes('❌') || visionFeedback.includes('오답') || visionFeedback.includes('틀렸습니다');
            const isRight = (visionFeedback.includes('⭕') || visionFeedback.includes('맞았습니다') || /\[채점 결과\]\s*⭕/.test(visionFeedback)) && !isWrong;

            let finalGradeStatus = 'incorrect';
            let combinedFeedback = '';

            if (isRight) {
              finalGradeStatus = 'correct';
              correctCount++;
              if (textMatchStatus === 'incorrect') {
                // 학생이 번호는 잘못 눌렀으나 풀이 사진에서 정답이 확인된 경우!
                combinedFeedback = `⭕ [비전 교차 검증 정답!]\n⚠️ 학생이 입력한 답안 [${p.studentAnswer}]은 불일치했으나, 첨부된 [풀이 사진]을 비전 AI가 정밀 분석한 결과 최종 답안이 공식 정답과 일치함을 확인하여 '정답'으로 인정되었습니다.\n\n${visionFeedback}`;
              } else {
                combinedFeedback = `⭕ [손글씨 비전 판독 정답]\n${visionFeedback}`;
              }
            } else if (isIndeterminate) {
              finalGradeStatus = 'indeterminate';
              indeterminateCount++;
              combinedFeedback = `🔺 [채점 확인 필요]\n${visionFeedback}`;
            } else {
              finalGradeStatus = 'incorrect';
              incorrectCount++;
              combinedFeedback = hasTextAnswer 
                ? `${textFeedback}\n\n[📸 첨부 사진 풀이 검토 결과]\n${visionFeedback}`
                : `❌ [손글씨 비전 채점 오답]\n${visionFeedback}`;
            }

            batchEvaluations.push({ groupId: p.groupId, problemNumber: p.problemNumber, gradeResult: finalGradeStatus, aiFeedback: combinedFeedback });
            continue;
          } catch (visionErr) {
            console.error(`Error in vision grading problem ${p.problemNumber}:`, visionErr);
            // 비전 에러 시 텍스트 결과로 폴백
            if (textMatchStatus) {
              batchEvaluations.push({ groupId: p.groupId, problemNumber: p.problemNumber, gradeResult: textMatchStatus, aiFeedback: textFeedback });
              if (textMatchStatus === 'correct') correctCount++; else incorrectCount++;
            } else {
              errors.push(`${p.problemNumber}번: ${visionErr.message}`);
            }
            continue;
          }
        }

        // (3) 사진이 없고 텍스트 답안만 있는데 오답(또는 정답표 미등록 시 AI 직접 판정 불가)인 경우
        if (textMatchStatus) {
          batchEvaluations.push({ groupId: p.groupId, problemNumber: p.problemNumber, gradeResult: textMatchStatus, aiFeedback: textFeedback });
          if (textMatchStatus === 'correct') correctCount++; else incorrectCount++;
          autoMatchedCount++;
          continue;
        }

        // (4) 정답표 미등록 + 사진 없음 + 텍스트만 있는 경우
        if (hasTextAnswer && !hasCorrectAns) {
          errors.push(`${p.problemNumber}번: 정답표가 등록되지 않아 텍스트 답안만으로는 채점할 수 없습니다.`);
          continue;
        }

        // (5) 사진도 없고 텍스트도 없는 경우
        errors.push(`${p.problemNumber}번: 제출된 답안이나 풀이 사진이 없습니다.`);
      }

      let cloudSaved = true;
      if (batchEvaluations.length > 0) {
        cloudSaved = await evaluateProblemsBatch(hw.id, batchEvaluations);
      }

      if (errors.length > 0 && correctCount === 0 && incorrectCount === 0 && indeterminateCount === 0) {
        alert(`❌ 채점 중 오류가 발생했습니다:\n\n${errors.slice(0, 3).join('\n')}\n\n관리자 설정에서 AI API 키 및 인터넷 연결을 확인해주세요.`);
      } else {
        let msg = `🎉 채점이 완료되었습니다!\n\n⭕ 맞음(연파랑): ${correctCount}개\n❌ 틀림(연빨강): ${incorrectCount}개`;
        if (indeterminateCount > 0) {
          msg += `\n🔺 확인필요/채점불가(연녹색): ${indeterminateCount}개`;
        }
        if (autoMatchedCount > 0) {
          msg += `\n⚡ (정답표 초고속 자동채점: ${autoMatchedCount}문항, 토큰 0개 소모)`;
        }
        if (!cloudSaved) {
          msg += `\n\n⚠️ 클라우드 서버 저장에 일시적 지연이 발생했습니다. 새로고침 전 잠시 후 다시 확인해주세요.`;
        }
        if (errors.length > 0) {
          msg += `\n(참고: ${errors.length}건 오류)`;
        }
        alert(msg);
      }
    } catch (err) {
      console.error("Bulk grading error:", err);
      alert(`채점 중 오류가 발생했습니다: ${err.message}`);
    } finally {
      setIsBulkAiGrading(false);
    }
  };

  const handleAddSubmit = () => {
    const s = parseInt(startNum, 10);
    const e = parseInt(endNum, 10);
    
    if (!newLabel) {
      alert("구분 라벨을 입력해주세요.");
      return;
    }
    if (isNaN(s) || isNaN(e)) {
      alert("번호를 올바르게 입력해주세요.");
      return;
    }
    if (s > e) {
      alert("시작 번호가 끝 번호보다 작거나 같아야 합니다.");
      return;
    }
    
    addProblemRange(id, newLabel, s, e);
    setIsAddModalOpen(false);
    setNewLabel('');
    setStartNum('');
    setEndNum('');
  };

  const confirmDelete = () => {
    if (deleteTarget) {
      removeProblemGroup(id, deleteTarget.groupId);
      setDeleteTarget(null);
    }
  };

  const getProblemStyle = (status, subProb = null) => {
    switch (status) {
      case 'correct': {
        const wasIncorrect = (subProb?.wrongCount > 0) || Boolean(subProb?.hasBeenIncorrect);
        if (wasIncorrect) {
          return { 
            bg: '#1E293B', 
            border: '#F59E0B', 
            borderWidth: '2.5px',
            text: '#FFFFFF', 
            label: '⭕ 틀림후 맞춤',
            labelColor: '#FBBF24'
          }; // 주황/골드 테두리 + 슬레이트 배경 (오답 후 재풀이 정답)
        }
        return { 
          bg: '#1E293B', 
          border: '#3B82F6', 
          borderWidth: '2.5px',
          text: '#FFFFFF', 
          label: '⭕ 맞음',
          labelColor: '#60A5FA'
        }; // 블루 테두리 + 슬레이트 배경
      }
      case 'incorrect':
        return { 
          bg: '#1E293B', 
          border: '#EF4444', 
          borderWidth: '2.5px',
          text: '#FFFFFF', 
          label: '❌ 틀림',
          labelColor: '#F87171'
        }; // 레드 테두리 + 슬레이트 배경
      case 'indeterminate':
      case 'unclear':
        return { 
          bg: '#1E293B', 
          border: '#10B981', 
          borderWidth: '2.5px',
          text: '#FFFFFF', 
          label: '🔺 확인',
          labelColor: '#34D399'
        }; // 그린 테두리 + 슬레이트 배경
      case 'exempt':
        return { 
          bg: '#16171C', 
          border: '#2A2C34', 
          borderWidth: '2px',
          text: '#555555', 
          opacity: 0.5, 
          label: '' 
        }; // 제외
      case 'submitted':
        return { 
          bg: '#1E293B', 
          border: '#3B82F6', 
          borderWidth: '2px',
          text: '#FFFFFF', 
          label: '제출',
          labelColor: '#93C5FD'
        }; // 블루 제출
      default:
        return { 
          bg: '#1A1B23', 
          border: '#334155', 
          borderWidth: '1.5px',
          text: '#94A3B8', 
          label: '' 
        }; // 미제출
    }
  };

  return (
    <div className="app-container">
      {/* Header */}
      <header className="header">
        <button className="back-btn" onClick={() => navigate('/')}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M15 18L9 12L15 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
        </button>
        <h1 className="header-title">숙제 상세</h1>
        <ViewModeToggle compact />
      </header>

      {/* Main Content */}
      <main className="content-list detail-content">
        <div className="detail-header" style={{ marginBottom: '24px' }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: '8px' }}>
            <h2 style={{ color: '#fff', fontSize: '20px', margin: 0 }}>{hw.title}</h2>
            <div style={{ display: 'flex', gap: '8px' }}>
              {isAdmin && (
                <button 
                  onClick={handleEditOpen}
                  style={{ 
                    background: 'none', border: '1px solid #444', color: '#FFD700', 
                    padding: '4px 8px', borderRadius: '4px', cursor: 'pointer', fontSize: '12px' 
                  }}
                >
                  ✏️ 편집
                </button>
              )}
              {isAdmin && (
                <button 
                  onClick={handleDeleteHomework}
                  style={{ 
                    background: 'none', border: '1px solid #F44336', color: '#F44336', 
                    padding: '4px 8px', borderRadius: '4px', cursor: 'pointer', fontSize: '12px' 
                  }}
                >
                  🗑️ 삭제
                </button>
              )}
            </div>
          </div>
          <p style={{ color: '#888', fontSize: '14px', marginBottom: '16px' }}>{hw.description}</p>
          
          {hw.pdfUrl && (
            <div style={{ marginBottom: '20px' }}>
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '14px' }}>
                {hw.pdfUrl.split(/[\s,]+/).filter(Boolean).map((rawUrl, idx) => {
                  let finalUrl = rawUrl.trim();
                  if (!finalUrl.startsWith('http://') && !finalUrl.startsWith('https://')) {
                    const base = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '') + '/';
                    finalUrl = `${base}${finalUrl.replace(/^\/+/, '')}`;
                  }
                  return (
                    <a
                      key={idx}
                      href={finalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      download
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '8px',
                        padding: '11px 20px',
                        backgroundColor: '#DC2626',
                        color: '#FFFFFF',
                        textDecoration: 'none',
                        borderRadius: '10px',
                        fontSize: '14px',
                        fontWeight: 'bold',
                        boxShadow: '0 3px 10px rgba(220, 38, 38, 0.45)',
                        cursor: 'pointer'
                      }}
                    >
                      <span style={{ fontSize: '16px' }}>📄</span>
                      <span>실전 PDF 시험지 열기 / 다운로드</span>
                      <span style={{ fontSize: '12px', opacity: 0.85 }}>↗</span>
                    </a>
                  );
                })}
              </div>

              {/* Embedded PDF Viewer on Homework Detail */}
              {(() => {
                const firstUrl = hw.pdfUrl.split(/[\s,]+/).filter(Boolean)[0]?.trim();
                if (!firstUrl) return null;
                let pdfSrc = firstUrl;
                if (!pdfSrc.startsWith('http://') && !pdfSrc.startsWith('https://')) {
                  const base = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '') + '/';
                  pdfSrc = `${base}${pdfSrc.replace(/^\/+/, '')}`;
                }
                return (
                  <div style={{
                    backgroundColor: '#1E222D',
                    borderRadius: '12px',
                    border: '1.5px solid #374151',
                    overflow: 'hidden',
                    marginBottom: '20px'
                  }}>
                    <div style={{
                      padding: '10px 14px',
                      backgroundColor: '#111319',
                      borderBottom: '1px solid #2D3345',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center'
                    }}>
                      <span style={{ fontSize: '13px', fontWeight: 'bold', color: '#93C5FD', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        📑 시험지 미리보기 (총 5페이지)
                      </span>
                      <a
                        href={pdfSrc}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ fontSize: '12px', color: '#60A5FA', textDecoration: 'underline' }}
                      >
                        새 창에서 크게 보기
                      </a>
                    </div>
                    <div style={{ height: '480px', width: '100%', position: 'relative' }}>
                      <iframe
                        src={pdfSrc}
                        title="PDF 시험지"
                        style={{ width: '100%', height: '100%', border: 'none' }}
                      />
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {hw.isOnlineTest ? (
            <div className="progress-info" style={{ backgroundColor: '#202129', padding: '16px', borderRadius: '12px', textAlign: 'center' }}>
              {timerStatus === 'idle' ? (
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' }}>
                  <div style={{ color: '#E0E0E0', fontSize: '14px' }}>목표 시험 시간(분)을 설정해주세요.</div>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <input 
                      type="number" 
                      value={targetMinutes} 
                      onChange={(e) => setTargetMinutes(e.target.value)}
                      style={{ width: '80px', padding: '8px', borderRadius: '4px', border: '1px solid #555', backgroundColor: '#333', color: '#fff', textAlign: 'center', fontSize: '16px' }}
                    />
                    <span style={{ color: '#888' }}>분</span>
                  </div>
                  <button 
                    onClick={handleStartTimer}
                    style={{ padding: '8px 24px', backgroundColor: '#4CAF50', color: '#fff', border: 'none', borderRadius: '8px', fontSize: '16px', cursor: 'pointer', fontWeight: 'bold' }}
                  >
                    ▶️ 타이머 시작
                  </button>
                </div>
              ) : (
                <>
                  <div style={{ color: '#E0E0E0', fontSize: '14px', marginBottom: '8px' }}>남은 시간 {timerStatus === 'paused' && <span style={{color: '#FF9800'}}>(일시정지됨)</span>}</div>
                  <div style={{ fontSize: '32px', fontWeight: 'bold', color: timeLeft > 60 ? '#4CAF50' : '#F44336', fontFamily: 'monospace' }}>
                    {formatTime(timeLeft)}
                  </div>
                  <div style={{ marginTop: '12px' }}>
                    {timerStatus === 'running' ? (
                      <button 
                        onClick={handlePauseTimer}
                        style={{ padding: '6px 16px', backgroundColor: '#FF9800', color: '#fff', border: 'none', borderRadius: '4px', fontSize: '14px', cursor: 'pointer', fontWeight: 'bold' }}
                      >
                        ⏸️ 일시정지
                      </button>
                    ) : (
                      <button 
                        onClick={handleResumeTimer}
                        style={{ padding: '6px 16px', backgroundColor: '#2196F3', color: '#fff', border: 'none', borderRadius: '4px', fontSize: '14px', cursor: 'pointer', fontWeight: 'bold' }}
                      >
                        ▶️ 계속하기
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="progress-info" style={{ backgroundColor: '#202129', padding: '16px', borderRadius: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', color: '#E0E0E0' }}>
                <span>진행률 {exemptCount > 0 && <span style={{fontSize: '12px', color: '#888'}}>(제외 {exemptCount}문제)</span>}</span>
                <span>{actualSubmittedCount} / {totalQuestions} ({Math.round(progressPercent)}%)</span>
              </div>
              <div className="progress-bar" style={{ width: '100%', height: '8px', backgroundColor: '#333', borderRadius: '4px', overflow: 'hidden' }}>
                <div className="progress-fill" style={{ width: `${progressPercent}%`, backgroundColor: '#FFD700', height: '100%' }}></div>
              </div>

              {/* AI Bulk Grading Action & Result Summary */}
              <div style={{ 
                marginTop: '16px', 
                paddingTop: '12px', 
                borderTop: '1px solid #333', 
                display: 'flex', 
                justifyContent: 'space-between', 
                alignItems: 'center', 
                flexWrap: 'wrap', 
                gap: '10px' 
              }}>
                <div style={{ fontSize: '13px', color: '#aaa' }}>
                  {submittedProblems.some(p => p.status === 'correct' || p.status === 'incorrect' || p.status === 'indeterminate') ? (
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                      <span style={{ color: '#90CAF9', fontWeight: 'bold' }}>
                        ⭕ 맞음: {submittedProblems.filter(p => p.status === 'correct' && !((p.wrongCount > 0) || p.hasBeenIncorrect)).length}개
                      </span>
                      {submittedProblems.filter(p => p.status === 'correct' && ((p.wrongCount > 0) || p.hasBeenIncorrect)).length > 0 && (
                        <>
                          <span style={{ color: '#666' }}>|</span>
                          <span style={{ color: '#FBBF24', fontWeight: 'bold' }}>
                            ⭕ 틀림후 맞춤: {submittedProblems.filter(p => p.status === 'correct' && ((p.wrongCount > 0) || p.hasBeenIncorrect)).length}개
                          </span>
                        </>
                      )}
                      <span style={{ color: '#666' }}>|</span>
                      <span style={{ color: '#EF9A9A', fontWeight: 'bold' }}>
                        ❌ 틀림: {submittedProblems.filter(p => p.status === 'incorrect').length}개
                      </span>
                      {submittedProblems.filter(p => p.status === 'indeterminate').length > 0 && (
                        <>
                          <span style={{ color: '#666' }}>|</span>
                          <span style={{ color: '#A5D6A7', fontWeight: 'bold' }}>
                            🔺 확인: {submittedProblems.filter(p => p.status === 'indeterminate').length}개
                          </span>
                        </>
                      )}
                      {Math.max(0, totalQuestions - actualSubmittedCount) > 0 && (
                        <>
                          <span style={{ color: '#666' }}>|</span>
                          <span style={{ color: '#FBBF24', fontWeight: 'bold' }}>
                            ⬜ 미풀이: {Math.max(0, totalQuestions - actualSubmittedCount)}개
                          </span>
                        </>
                      )}
                    </div>
                  ) : (
                    <span>💡 숙제를 제출한 후 [채점하기]를 누르면 채점됩니다.</span>
                  )}
                </div>

                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={handleOpenAnswerKeyModal}
                      style={{
                        padding: '9px 14px',
                        borderRadius: '8px',
                        border: '1px solid #4CAF50',
                        backgroundColor: '#1E2D24',
                        color: '#A5D6A7',
                        fontWeight: 'bold',
                        fontSize: '13px',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '5px',
                        transition: 'all 0.2s'
                      }}
                      title="mathkorea 운영자 전용: 각 문항의 정답을 미리 등록하거나 AI로 자동 생성합니다"
                    >
                      <span>📝 정답표</span>
                      {registeredCount > 0 && (
                        <span style={{
                          backgroundColor: '#4CAF50',
                          color: '#0e1e12',
                          fontSize: '11px',
                          fontWeight: 'bold',
                          borderRadius: '10px',
                          padding: '1px 7px',
                          marginLeft: '2px'
                        }}>
                          {registeredCount}문항
                        </span>
                      )}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleBulkAiGrade}
                    disabled={isBulkAiGrading || actualSubmittedCount === 0}
                    style={{
                      padding: '9px 16px',
                      borderRadius: '8px',
                      border: 'none',
                      backgroundColor: actualSubmittedCount > 0 ? '#673AB7' : '#333',
                      color: '#ffffff',
                      fontWeight: 'bold',
                      fontSize: '13px',
                      cursor: actualSubmittedCount > 0 && !isBulkAiGrading ? 'pointer' : 'not-allowed',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      boxShadow: actualSubmittedCount > 0 ? '0 3px 8px rgba(103, 58, 183, 0.4)' : 'none',
                      transition: 'all 0.2s'
                    }}
                  >
                    {isBulkAiGrading ? (
                      <>
                        <div className="spinner" style={{ width: '14px', height: '14px', border: '2px solid #fff', borderTop: '2px solid transparent', borderRadius: '50%', animation: 'spin 1s linear infinite' }}></div>
                        <span>채점 중 ({bulkGradingProgress.current}/{bulkGradingProgress.total})...</span>
                      </>
                    ) : (
                      <>
                        <span>✍️ 채점하기</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsBulkUploadModalOpen(true)}
                    style={{
                      padding: '9px 14px',
                      borderRadius: '8px',
                      border: '1px solid rgba(56, 189, 248, 0.5)',
                      background: 'linear-gradient(135deg, #0284C7, #0EA5E9)',
                      color: '#ffffff',
                      fontWeight: 'bold',
                      fontSize: '13px',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '5px',
                      boxShadow: '0 3px 8px rgba(14, 165, 233, 0.35)',
                      transition: 'all 0.2s'
                    }}
                    title="문제집 푼 페이지를 사진으로 한 번에 올려 liquid/d1.3-ultra로 자동 채점합니다"
                  >
                    <span>📸 한번에 올리기</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', marginTop: '24px' }}>
          <h3 style={{ color: '#fff', fontSize: '16px' }}>문항별 제출</h3>
        </div>
        
        {problemGroups.map(group => (
          <div key={group.groupId} style={{ marginBottom: '24px' }}>
            <div style={{ display: 'flex', alignItems: 'center', marginBottom: '12px', gap: '8px' }}>
              <div style={{ 
                backgroundColor: '#2A2C38', 
                border: '1px solid #3E4254',
                color: '#FFFFFF', 
                padding: '6px 14px', 
                borderRadius: '8px', 
                fontSize: '14px',
                fontWeight: 'bold',
                letterSpacing: '0.2px'
              }}>
                {formatGroupLabel(group.label)}
              </div>
              {isAdmin && (
                <button 
                  onClick={() => setDeleteTarget({ groupId: group.groupId, label: group.label })}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#888',
                    cursor: 'pointer',
                    fontSize: '12px',
                    padding: '4px 8px',
                    borderRadius: '12px',
                    backgroundColor: '#2A2A2A'
                  }}
                >
                  삭제
                </button>
              )}
            </div>
            
            <div className="problem-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '12px' }}>
              {group.problems.map(problemNum => {
                const subProb = submittedProblems.find(p => p.groupId === group.groupId && p.problemNumber === problemNum);
                const status = subProb ? subProb.status : 'unsubmitted';
                const style = getProblemStyle(status, subProb);
                
                return (
                  <button 
                    key={problemNum}
                    className={`problem-btn`}
                    onClick={() => navigate(`/upload/${hw.id}/${group.groupId}/${problemNum}`)}
                    style={{
                      aspectRatio: '1',
                      backgroundColor: style.bg,
                      border: `${style.borderWidth || '2px'} solid ${style.border}`,
                      borderRadius: '12px',
                      color: style.text,
                      fontSize: '18px',
                      fontWeight: 'bold',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'center',
                      alignItems: 'center',
                      cursor: 'pointer',
                      position: 'relative',
                      opacity: style.opacity || 1,
                      boxShadow: style.border !== '#333333' ? `0 0 8px ${style.border}55` : 'none',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    {status === 'exempt' ? (
                      <span style={{ textDecoration: 'line-through' }}>{problemNum}</span>
                    ) : (
                      <span>{problemNum}</span>
                    )}
                    {style.label ? (
                      <span style={{ fontSize: '11px', marginTop: '2px', fontWeight: 'bold', color: style.labelColor || '#000' }}>
                        {style.label}
                      </span>
                    ) : (status === 'unsubmitted' && actualSubmittedCount > 0) ? (
                      <span style={{ fontSize: '10.5px', marginTop: '2px', fontWeight: '700', color: '#94A3B8' }}>
                        ⬜ 미풀이
                      </span>
                    ) : null}
                    {status === 'submitted' && (
                      <div style={{ position: 'absolute', top: '4px', right: '4px', width: '8px', height: '8px', backgroundColor: '#3B82F6', borderRadius: '50%' }}></div>
                    )}
                    {/* 오답 횟수 또는 재도전 횟수 표시 */}
                    {(subProb?.wrongCount > 0 || subProb?.attempts > 1) && (status === 'correct' || status === 'incorrect' || status === 'indeterminate') && (
                      <div style={{ 
                        position: 'absolute', bottom: '3px', right: '5px', 
                        fontSize: '10px',
                        fontWeight: '600',
                        color: status === 'incorrect' ? '#F87171' : (subProb?.wrongCount > 0 ? '#FBBF24' : '#94A3B8'),
                        backgroundColor: 'rgba(0, 0, 0, 0.45)',
                        padding: '1px 5px',
                        borderRadius: '4px',
                        lineHeight: '1.2'
                      }}>
                        {subProb?.wrongCount > 0 ? `오답 ${subProb.wrongCount}회` : `${subProb.attempts}회차`}
                      </div>
                    )}
                  </button>
                )
              })}
            </div>
          </div>
        ))}
        
        {/* 범위 추가 버튼 */}
        {isAdmin && (
          <button 
            onClick={() => setIsAddModalOpen(true)}
            style={{
              width: '100%',
              padding: '16px',
              backgroundColor: 'transparent',
              border: '1px dashed #555',
              borderRadius: '12px',
              color: '#888',
              fontSize: '14px',
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'center',
              cursor: 'pointer',
              marginTop: '8px'
            }}
          >
            + 새로운 문제 범위 추가
          </button>
        )}
      </main>

      {/* Add Range Modal */}
      {isAddModalOpen && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.7)', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 1000
        }}>
          <div style={{
            backgroundColor: '#202129', padding: '24px', borderRadius: '16px', width: '90%', maxWidth: '400px'
          }}>
            <h3 style={{ color: '#fff', marginBottom: '16px' }}>새로운 문제 범위 추가</h3>
            
            <div style={{ marginBottom: '12px' }}>
              <label style={{ color: '#888', fontSize: '12px', display: 'block', marginBottom: '4px' }}>구분 라벨 (예: 1ch, 심화문제)</label>
              <input 
                type="text" 
                value={newLabel} 
                onChange={e => setNewLabel(e.target.value)}
                style={{ width: '100%', padding: '12px', borderRadius: '8px', border: '1px solid #333', backgroundColor: '#1A1B23', color: '#fff' }}
              />
            </div>
            
            <div style={{ display: 'flex', gap: '12px', marginBottom: '24px' }}>
              <div style={{ flex: 1 }}>
                <label style={{ color: '#888', fontSize: '12px', display: 'block', marginBottom: '4px' }}>시작 번호</label>
                <input 
                  type="number" 
                  value={startNum} 
                  onChange={e => setStartNum(e.target.value)}
                  style={{ width: '100%', padding: '12px', borderRadius: '8px', border: '1px solid #333', backgroundColor: '#1A1B23', color: '#fff' }}
                />
              </div>
              <div style={{ flex: 1 }}>
                <label style={{ color: '#888', fontSize: '12px', display: 'block', marginBottom: '4px' }}>끝 번호</label>
                <input 
                  type="number" 
                  value={endNum} 
                  onChange={e => setEndNum(e.target.value)}
                  style={{ width: '100%', padding: '12px', borderRadius: '8px', border: '1px solid #333', backgroundColor: '#1A1B23', color: '#fff' }}
                />
              </div>
            </div>
            
            <div style={{ display: 'flex', gap: '12px' }}>
              <button 
                onClick={() => setIsAddModalOpen(false)}
                style={{ flex: 1, padding: '12px', borderRadius: '8px', border: 'none', backgroundColor: '#333', color: '#fff', cursor: 'pointer' }}
              >
                취소
              </button>
              <button 
                onClick={handleAddSubmit}
                style={{ flex: 1, padding: '12px', borderRadius: '8px', border: 'none', backgroundColor: '#FFD700', color: '#000', fontWeight: 'bold', cursor: 'pointer' }}
              >
                추가하기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirm Modal */}
      {deleteTarget && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.7)', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 1000
        }}>
          <div style={{
            backgroundColor: '#202129', padding: '24px', borderRadius: '16px', width: '90%', maxWidth: '320px', textAlign: 'center'
          }}>
            <h3 style={{ color: '#fff', marginBottom: '12px' }}>그룹 삭제</h3>
            <p style={{ color: '#888', fontSize: '14px', marginBottom: '24px' }}>
              '{deleteTarget.label}' 그룹을 삭제하시겠습니까?<br/>제출된 사진도 모두 삭제됩니다.
            </p>
            
            <div style={{ display: 'flex', gap: '12px' }}>
              <button 
                onClick={() => setDeleteTarget(null)}
                style={{ flex: 1, padding: '12px', borderRadius: '8px', border: 'none', backgroundColor: '#333', color: '#fff', cursor: 'pointer' }}
              >
                취소
              </button>
              <button 
                onClick={confirmDelete}
                style={{ flex: 1, padding: '12px', borderRadius: '8px', border: 'none', backgroundColor: '#F44336', color: '#fff', fontWeight: 'bold', cursor: 'pointer' }}
              >
                삭제하기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Info Modal */}
      {isEditModalOpen && (
        <div className="modal-overlay">
          <div className="modal-content">
            <h3 style={{ marginTop: 0, marginBottom: '20px', color: '#FFD700' }}>정보 수정</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
              <div>
                <label style={{ display: 'block', marginBottom: '5px', fontSize: '14px', color: '#aaa' }}>학생 이름 (또는 그룹명)</label>
                <input 
                  type="text" 
                  value={editStudent} 
                  onChange={(e) => setEditStudent(e.target.value)}
                  className="modal-input"
                />
              </div>
              <div>
                <label style={{ display: 'block', marginBottom: '5px', fontSize: '14px', color: '#aaa' }}>숙제 제목</label>
                <input 
                  type="text" 
                  value={editTitle} 
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="modal-input"
                />
              </div>
              <div>
                <label style={{ display: 'block', marginBottom: '5px', fontSize: '14px', color: '#aaa' }}>설명</label>
                <textarea 
                  value={editDesc} 
                  onChange={(e) => setEditDesc(e.target.value)}
                  className="modal-input"
                  style={{ minHeight: '80px', resize: 'vertical' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', marginBottom: '5px', fontSize: '14px', color: '#aaa' }}>PDF 링크 (URL)</label>
                <input 
                  type="text" 
                  value={editPdfUrl} 
                  onChange={(e) => setEditPdfUrl(e.target.value)}
                  className="modal-input"
                  placeholder="예: https://link1... https://link2... (여러 개일 경우 띄어쓰기로 구분)"
                />
              </div>
            </div>
            
            <div className="modal-buttons" style={{ marginTop: '20px' }}>
              <button className="modal-btn cancel" onClick={() => setIsEditModalOpen(false)}>취소</button>
              <button className="modal-btn confirm" onClick={handleEditSubmit}>저장하기</button>
            </div>
          </div>
        </div>
      )}

      {/* Answer Key Modal */}
      {isAnswerKeyModalOpen && (
        <div className="modal-overlay" style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.7)', zIndex: 1000,
          display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '16px'
        }}>
          <div className="modal-content" style={{
            backgroundColor: '#1E1E24', borderRadius: '14px', padding: '24px',
            maxWidth: '480px', width: '100%', maxHeight: '80vh', overflowY: 'auto',
            border: '1px solid #444', color: '#fff'
          }}>
            <h3 style={{ margin: '0 0 8px 0', color: '#81C784', fontSize: '17px' }}>
              📝 과제 정답표 관리 (mathkorea 운영자)
            </h3>
            <p style={{ fontSize: '12px', color: '#aaa', margin: '0 0 16px 0', lineHeight: '1.4' }}>
              각 문항의 정답(객관식 선지 번호, 단답형 숫자, 서술형 LaTeX 수식)을 등록합니다. 아래 <b>[🤖 AI 정답 자동 생성]</b>을 누르면 AI가 자동으로 풀어서 입력합니다.
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', marginBottom: '20px' }}>
              {problemGroups.map(grp => (
                <div key={grp.groupId}>
                  <div style={{ fontSize: '13px', fontWeight: 'bold', color: '#90CAF9', marginBottom: '8px' }}>
                    {formatGroupLabel(grp.label)}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {grp.problems.map(num => {
                      const compositeKey = `${grp.groupId}:${num}`;
                      const useComposite = problemGroups.length > 1 || editedAnswers[compositeKey] !== undefined;
                      const ansKey = useComposite ? compositeKey : num;
                      const val = String(editedAnswers[compositeKey] ?? editedAnswers[num] ?? '');
                      const isLatex = val.includes('\\') || val.includes('^') || val.includes('_') || val.includes('{') || (val.includes('/') && val.length > 2);
                      return (
                        <div key={`${grp.groupId}_${num}`} style={{ backgroundColor: '#262834', padding: '8px 12px', borderRadius: '8px', border: '1px solid #3E4254' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <span style={{ fontSize: '14px', fontWeight: 'bold', width: '42px', color: '#81C784' }}>
                              {num}번:
                            </span>
                            <input
                              type="text"
                              placeholder="정답 (객관식 1~5, 단답형, 또는 LaTeX 수식)"
                              value={val}
                              onChange={(e) => setEditedAnswers({ ...editedAnswers, [ansKey]: e.target.value })}
                              style={{
                                flex: 1,
                                padding: '7px 10px',
                                borderRadius: '6px',
                                border: '1px solid #555',
                                backgroundColor: '#16161A',
                                color: '#fff',
                                fontSize: '13px'
                              }}
                            />
                          </div>
                          {isLatex && (
                            <div style={{ marginTop: '4px', paddingLeft: '50px', fontSize: '11px', color: '#90CAF9' }}>
                              📐 수식(LaTeX): <code>${val}$</code>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={handleAutoSolveAnswers}
                disabled={isAiSolving}
                style={{
                  padding: '8px 14px',
                  borderRadius: '8px',
                  border: '1px solid #7E57C2',
                  backgroundColor: '#261C38',
                  color: '#D1C4E9',
                  fontWeight: 'bold',
                  cursor: isAiSolving ? 'not-allowed' : 'pointer',
                  fontSize: '13px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  transition: 'all 0.2s'
                }}
                title="AI가 문제 본문/이미지를 분석하여 정답을 자동으로 도출합니다"
              >
                {isAiSolving ? '🤖 AI 정답 푸는 중...' : '🤖 AI 정답 자동 생성'}
              </button>

              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => setIsAnswerKeyModalOpen(false)}
                  style={{
                    padding: '8px 16px', borderRadius: '8px', border: '1px solid #555',
                    backgroundColor: '#333', color: '#ccc', cursor: 'pointer', fontSize: '13px'
                  }}
                >
                  닫기
                </button>
                <button
                  type="button"
                  onClick={handleSaveAnswerKey}
                  style={{
                    padding: '8px 18px', borderRadius: '8px', border: 'none',
                    backgroundColor: '#FFD700', color: '#000', fontWeight: 'bold',
                    cursor: 'pointer', fontSize: '13px'
                  }}
                >
                  💾 정답 저장
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <BulkPageUploadModal
        isOpen={isBulkUploadModalOpen}
        onClose={() => setIsBulkUploadModalOpen(false)}
        hw={hw}
        aiConfig={aiConfig}
        evaluateProblemsBatch={evaluateProblemsBatch}
      />

    </div>
  );
}
