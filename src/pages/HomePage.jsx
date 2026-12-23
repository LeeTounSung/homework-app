import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useHomework } from '../context/HomeworkContext';
import { analyzeStudentProgress } from '../utils/gemini';
import AdmissionBanner from '../components/AdmissionBanner';
import ViewModeToggle from '../components/ViewModeToggle';
import StudyTimer from '../components/StudyTimer';
import MathLearning from '../components/MathLearning';
import MathGrowthMap from '../components/MathGrowthMap';
import SelfStudyBulkModal from '../components/SelfStudyBulkModal';

const formatDriveImageUrl = (url) => {
  if (!url || typeof url !== 'string') return url;
  if (url.startsWith('data:image')) return url;

  if (url.includes('drive.google.com') || url.includes('googleusercontent.com')) {
    const match = url.match(/[?&]id=([a-zA-Z0-9_-]+)/) ||
                  url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) ||
                  url.match(/\/d\/([a-zA-Z0-9_-]+)/) ||
                  url.match(/\/open\?id=([a-zA-Z0-9_-]+)/);
    if (match && match[1]) {
      const fileId = match[1];
      return `https://lh3.googleusercontent.com/d/${fileId}`;
    }
  }
  return url;
};

const formatHomeworkCardDesc = (hw) => {
  if (!hw) return '';
  const desc = hw.description || '';
  
  // 1. Cut off everything from 🎯 or 선별 난이도 onwards
  let clean = desc.split(/🎯|선별\s*난이도/)[0].trim();
  
  if (clean && clean.includes('진도 단원')) {
    // If it has something like "(p.12) 1~4", format as "(p.12) 번호: 1~4"
    clean = clean.replace(/(\(p\.?[0-9]+\))\s*([0-9]+~[0-9]+)/, '$1 번호: $2');
    return clean;
  }

  // 2. If problemGroups exists, construct the original layout
  if (hw.problemGroups && hw.problemGroups.length > 0) {
    const firstGroup = hw.problemGroups[0];
    const label = firstGroup.label || '';
    const parts = label.match(/\[([^\]]+)\]/g);
    if (parts && parts.length >= 2) {
      const cleanParts = parts.map(p => p.replace(/[\[\]]/g, ''));
      let subject = '공통수학1';
      if (desc.includes('공통수학2')) subject = '공통수학2';
      else if (desc.includes('대수') || (hw.title || '').includes('대수')) subject = '대수';
      else if (desc.includes('수학(상)')) subject = '수학(상)';
      else if (desc.includes('수학(하)')) subject = '수학(하)';
      else if (desc.includes('수학1')) subject = '수학1';
      else if (desc.includes('수학2')) subject = '수학2';
      else if (desc.includes('미적분')) subject = '미적분';
      else if (desc.includes('기하')) subject = '기하';
      else if (desc.includes('확률과통계')) subject = '확률과통계';

      let textbook = cleanParts[0] || '교재';
      let chapter = cleanParts[1] || '단원';
      let page = cleanParts[2] || '';
      let numRange = cleanParts[3] || '';
      if (numRange && !numRange.startsWith('번호:')) numRange = `번호: ${numRange}`;
      return `📖 진도 단원: ${subject} > ${chapter} 📚 교재: ${textbook} (${page}) ${numRange}`.trim();
    }
  }

  return clean || desc;
};

const StatusIndicator = ({ hw }) => {
  if (hw.evaluation && hw.evaluation.type === 'check') {
    return (
      <div className="status-indicator">
        <div className="check-icon">✓</div>
      </div>
    );
  }

  if (hw.evaluation && hw.evaluation.type === 'stars') {
    return (
      <div className="status-indicator stars">
        {Array.from({ length: hw.evaluation.value }).map((_, i) => (
          <span key={i}>★</span>
        ))}
      </div>
    );
  }

  const rawTotal = hw.problemGroups ? hw.problemGroups.reduce((sum, group) => sum + group.problems.length, 0) : 0;
  
  // Calculate how many are exempt
  const exemptCount = hw.submittedProblems ? hw.submittedProblems.filter(p => p.status === 'exempt').length : 0;
  const total = rawTotal - exemptCount;
  
  // Submitted count excludes exempt
  const submittedCount = hw.submittedProblems ? hw.submittedProblems.filter(p => p && p.status !== 'exempt' && p.status !== 'unsubmitted').length : 0;
  
  if (total > 0) {
    const percent = Math.round((submittedCount / total) * 100);
    return (
      <div className="status-indicator progress-container" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' }}>
        <span className="progress-text" style={{ fontSize: '13px', color: '#888' }}>{submittedCount}/{total} ({percent}%)</span>
        <div className="progress-bar" style={{ width: '80px', height: '4px', backgroundColor: '#333', borderRadius: '2px', overflow: 'hidden' }}>
          <div className="progress-fill" style={{ width: `${percent}%`, backgroundColor: '#FFD700', height: '100%' }}></div>
        </div>
      </div>
    );
  } else if (rawTotal > 0 && total === 0) {
    // All problems are exempt
    return <div className="status-indicator"><span style={{ color: '#888', fontSize: '13px' }}>전체 제외됨</span></div>;
  }

  return null;
};

export default function HomePage() {
  const navigate = useNavigate();
  const { data, isLoading, createHomework, createTest, updateTestInfo, deleteHomework, currentUser, isAdmin, login, logout, geminiApiKey, aiConfig, isAiConfigured, schedules, addSchedule, updateSchedule, deleteSchedule, promoBanners, mainBannerImage, addSelfStudyProblem, addSelfStudyProblemsBatch, deleteSelfStudyProblem, updateSelfStudyProblem, registeredStudents, isDesktopMode } = useHomework();

  const [activeTab, setActiveTabState] = useState(() => {
    try {
      return localStorage.getItem('homework_app_active_tab') || 'homework';
    } catch {
      return 'homework';
    }
  });

  const setActiveTab = (tabId) => {
    setActiveTabState(tabId);
    try {
      localStorage.setItem('homework_app_active_tab', tabId);
    } catch (e) {}
  };
  const [incorrectViewMode, setIncorrectViewMode] = useState('history'); // 'history' | 'current' | 'bookmark' | 'selfStudy'
  const [zoomPromoImage, setZoomPromoImage] = useState(null);

  // Self-Study Problem State & Modals (숙제 외 문제 보관함)
  const [isSelfStudyModalOpen, setIsSelfStudyModalOpen] = useState(false);
  const [isSelfStudyBulkModalOpen, setIsSelfStudyBulkModalOpen] = useState(false);
  const [showBulkCorrectCards, setShowBulkCorrectCards] = useState(false);
  const [selfStudyStudent, setSelfStudyStudent] = useState('');
  const [selfStudyWorkbook, setSelfStudyWorkbook] = useState('');
  const [selfStudyChapter, setSelfStudyChapter] = useState('');
  const [selfStudyProblemNumber, setSelfStudyProblemNumber] = useState('');
  const [selfStudyImage, setSelfStudyImage] = useState(null);
  const [selfStudyMemo, setSelfStudyMemo] = useState('');
  const [isSavingSelfStudy, setIsSavingSelfStudy] = useState(false);

  // Self-Study Detail Modal (문제 보관함 상세 확인 모달)
  const [selectedSelfStudyProblem, setSelectedSelfStudyProblem] = useState(null);
  const [editMemoText, setEditMemoText] = useState('');
  const [isEditingMemo, setIsEditingMemo] = useState(false);

  // ==========================
  // School Materials State & Modals (학교 제공 자료실)
  // ==========================
  const [schoolMaterials, setSchoolMaterials] = useState(() => {
    try {
      const saved = localStorage.getItem('homework_app_school_materials_v3');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (e) {}
    return [];
  });

  useEffect(() => {
    // 레거시 중복 키(v1, v2) 정리하여 localStorage 5MB 용량 초과(설정 초기화 증상) 방지
    try {
      localStorage.removeItem('homework_app_school_materials_v2');
      localStorage.removeItem('homework_app_school_materials_v1');
    } catch (e) {}

    const fetchPublicSchoolMaterials = async () => {
      try {
        const base = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '') + '/';
        const res = await fetch(`${base}schoolMaterials.json?t=${Date.now()}`);
        const publicList = res.ok ? await res.json() : [];

        // 구글 시트 클라우드(type=school)에서도 실시간 추가분 병합
        let cloudList = [];
        try {
          const cloudRes = await fetch('https://script.google.com/macros/s/AKfycbxHghqHrqQMU_lBa8tTlXqT0IYKuuSNT7J-apCXuZS8h7Aw0wwz81xPc1qOHm6jHfKP/exec?type=school');
          if (cloudRes.ok) {
            const cloudJson = await cloudRes.json();
            if (cloudJson && cloudJson.ok && Array.isArray(cloudJson.items)) {
              cloudList = cloudJson.items;
            }
          }
        } catch (e) {}

        const combinedRemote = [...cloudList, ...(Array.isArray(publicList) ? publicList : [])];
        if (combinedRemote.length === 0) return;

        let deletedIds = [];
        try {
          const rawDel = localStorage.getItem('homework_app_deleted_school_ids_v1');
          if (rawDel) deletedIds = JSON.parse(rawDel);
        } catch (e) {}
        const deletedSet = new Set(Array.isArray(deletedIds) ? deletedIds : []);

        setSchoolMaterials(prev => {
          const remoteMap = new Map(combinedRemote.filter(p => p && !deletedSet.has(p.id)).map(p => [String(p.id), p]));
          const updatedPrev = prev.map(item => {
            const r = remoteMap.get(String(item.id));
            return r ? (item.locallyEdited ? { ...r, ...item } : { ...item, ...r }) : item;
          });
          const existingIds = new Set(updatedPrev.map(item => String(item.id)));
          const newItems = combinedRemote.filter(p => p && !deletedSet.has(p.id) && !existingIds.has(String(p.id)));
          const merged = [...newItems, ...updatedPrev];
          try {
            localStorage.setItem('homework_app_school_materials_v3', JSON.stringify(merged));
          } catch (e) {
            console.warn('schoolMaterials localStorage quota warning:', e);
          }
          return merged;
        });
      } catch (e) {
        console.warn('schoolMaterials fetch skipped:', e);
      }
    };
    fetchPublicSchoolMaterials();
  }, []);

  const [schoolCategoryFilter, setSchoolCategoryFilter] = useState('전체'); // '전체' | '📄 프린트/유인물' | '📚 부교재' | '💎 맞춤 정리·변형' | '📝 기출/예상'
  const [schoolSubjectFilter, setSchoolSubjectFilter] = useState('전체');
  const [schoolSearch, setSchoolSearch] = useState('');
  const miniappIframeRef = useRef(null);

  const isMdOrMiniappUrl = (url) => {
    const u = String(url || '').trim().toLowerCase();
    return u.includes('miniapp.html') || /\.md(\?.*)?$/.test(u);
  };

  const isMathNoteMaterial = (item) => {
    if (!item) return false;
    const rawPdf = String(item.pdfUrl || '').trim();
    if (rawPdf) {
      return isMdOrMiniappUrl(rawPdf);
    }
    return item.category === '💎 맞춤 정리·변형' && Boolean((item.memo || '').trim());
  };

  const getSchoolPreviewText = (item) => {
    const raw = String(item?.memo || '').trim();
    if (!raw) return '';
    if (!isMathNoteMaterial(item)) return raw;
    return raw
      .replace(/^---[\s\S]*?---\s*/, '')
      .replace(/```tikz[\s\S]*?```/gi, '[그래프]')
      .replace(/<details[\s\S]*?<\/details>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[#>*_`~|]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 90);
  };
  const [mathArchiveItems, setMathArchiveItems] = useState(() => {
    try {
      const raw = localStorage.getItem('homework_app_math_archive_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (e) {}
    return [];
  });
  const [mathArchiveSearch, setMathArchiveSearch] = useState('');
  const [mathArchiveSubjectFilter, setMathArchiveSubjectFilter] = useState('전체');
  const [mathArchiveUnitFilter, setMathArchiveUnitFilter] = useState('전체');
  const [mathArchiveLevelFilter, setMathArchiveLevelFilter] = useState('전체');
  const [mathArchiveGradeFilter, setMathArchiveGradeFilter] = useState('전체');
  const [showAddArchiveForm, setShowAddArchiveForm] = useState(false);
  const [newArchiveTitle, setNewArchiveTitle] = useState('');
  const [newArchiveUrl, setNewArchiveUrl] = useState('');
  const [newArchiveSubject, setNewArchiveSubject] = useState('공통수학1');
  const [newArchiveUnit, setNewArchiveUnit] = useState('전범위');
  const [newArchiveLevel, setNewArchiveLevel] = useState('공통 교재');
  const [newArchiveGrade, setNewArchiveGrade] = useState('');
  const [newArchiveMemo, setNewArchiveMemo] = useState('');
  const [newArchiveTargets, setNewArchiveTargets] = useState('');

  const ARCHIVE_SYNC_URL = 'https://script.google.com/macros/s/AKfycbxHghqHrqQMU_lBa8tTlXqT0IYKuuSNT7J-apCXuZS8h7Aw0wwz81xPc1qOHm6jHfKP/exec';

  const extractArchiveGrade = (item) => {
    const explicit = String(item?.grade || '').trim();
    if (explicit && explicit !== '전체') return explicit;
    if (item?.memo) {
      const m = String(item.memo).match(/학년\s*:\s*([^\n|]+)/);
      if (m && m[1] && m[1].trim() !== '전체') return m[1].trim();
    }
    const text = `${item?.title || ''} ${item?.subject || ''}`;
    if (/중1|중학교\s*1학년/.test(text)) return '중1';
    if (/중2|중학교\s*2학년/.test(text)) return '중2';
    if (/중3|중학교\s*3학년/.test(text)) return '중3';
    if (/고1|1학년|공통수학/.test(text)) return '고1';
    if (/고2|2학년|대수|미적분1|수학\s*Ⅰ|수학\s*Ⅱ|수학1|수학2/.test(text)) return '고2';
    if (/고3|3학년|수능|미적분2|확률과\s*통계|기하/.test(text)) return '고3';
    return '';
  };

  const extractArchiveTargets = (item) => {
    let raw = String(item?.student || '').trim();
    if (!raw && item?.memo) {
      const m = String(item.memo).match(/대상\s*:\s*([^\n|]+)/);
      if (m && m[1]) raw = m[1].trim();
    }
    if (!raw || raw === '전체' || raw === '공통') return [];
    return raw.split(/[,，、]+/).map(s => s.trim()).filter(Boolean);
  };

  const isArchiveVisibleToUser = (item) => {
    if (isAdmin) return true;
    const targets = extractArchiveTargets(item);
    if (targets.length === 0) return true; // 빈칸/공통 -> 전체 공개
    const u = (currentUser || '').trim();
    return Boolean(u) && targets.includes(u);
  };

  const resolveArchiveDriveLinks = (rawUrl) => {
    const trimmed = (rawUrl || '').trim();
    if (!trimmed) return { viewHref: '', downloadHref: '', isDrive: false };
    if (trimmed.includes('drive.google.com')) {
      const match =
        trimmed.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) ||
        trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/) ||
        trimmed.match(/\/d\/([a-zA-Z0-9_-]+)/);
      if (match && match[1]) {
        const fileId = match[1];
        return {
          viewHref: `https://drive.google.com/file/d/${fileId}/preview`,
          downloadHref: `https://drive.google.com/uc?export=download&id=${fileId}`,
          isDrive: true
        };
      }
    }
    const base = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '') + '/';
    const resolved = (trimmed.startsWith('http://') || trimmed.startsWith('https://'))
      ? trimmed
      : `${base}${trimmed.replace(/^\/+/, '')}`;
    return { viewHref: resolved, downloadHref: resolved, isDrive: false };
  };

  useEffect(() => {
    const fetchMathArchive = async () => {
      const mergedMap = new Map();
      // 1. 구글 시트(MathArchive 탭) 실시간 클라우드 자료
      try {
        const cloudRes = await fetch(`${ARCHIVE_SYNC_URL}?type=archive`);
        if (cloudRes.ok) {
          const cloudJson = await cloudRes.json();
          if (cloudJson && cloudJson.ok && Array.isArray(cloudJson.items)) {
            cloudJson.items.forEach(item => {
              if (item && item.title) mergedMap.set(String(item.id), { ...item, fromCloud: true });
            });
          }
        }
      } catch (e) {
        console.warn('Cloud MathArchive fetch skipped:', e);
      }
      // 2. 기존 정적 public/mathArchive.json 보조 병합
      try {
        const base = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '') + '/';
        const res = await fetch(`${base}mathArchive.json?t=${Date.now()}`);
        if (res.ok) {
          const list = await res.json();
          if (Array.isArray(list)) {
            list.forEach(item => {
              if (item && item.title && !mergedMap.has(String(item.id))) {
                mergedMap.set(String(item.id), item);
              }
            });
          }
        }
      } catch (e) {
        console.warn('mathArchive.json fetch skipped:', e);
      }
      const nextList = Array.from(mergedMap.values());
      if (nextList.length > 0) {
        setMathArchiveItems(nextList);
        try {
          localStorage.setItem('homework_app_math_archive_v1', JSON.stringify(nextList));
        } catch (e) {}
      }
    };
    fetchMathArchive();
  }, []);

  const handleAddArchiveItem = (e) => {
    e.preventDefault();
    const title = newArchiveTitle.trim();
    const pdfUrl = newArchiveUrl.trim();
    if (!title || !pdfUrl) {
      alert('자료명과 구글 드라이브(또는 PDF) 링크를 모두 입력해 주세요.');
      return;
    }
    const targetStr = newArchiveTargets.trim();
    const gradeStr = newArchiveGrade.trim();
    const rawMemo = newArchiveMemo.trim();
    const metaParts = [];
    if (targetStr) metaParts.push(`대상:${targetStr}`);
    if (gradeStr) metaParts.push(`학년:${gradeStr}`);
    if (rawMemo) metaParts.push(rawMemo);
    const encodedMemo = metaParts.join(' | ');
    const newItem = {
      id: `arc-${Date.now()}`,
      student: targetStr || '공통',
      grade: gradeStr || '',
      subject: newArchiveSubject,
      unit: newArchiveUnit.trim() || '전범위',
      level: newArchiveLevel,
      title,
      pdfUrl,
      memo: encodedMemo,
      createdAt: new Date().toISOString().slice(0, 10),
      fromCloud: true
    };
    const next = [newItem, ...mathArchiveItems];
    setMathArchiveItems(next);
    try {
      localStorage.setItem('homework_app_math_archive_v1', JSON.stringify(next));
    } catch (err) {}
    fetch(ARCHIVE_SYNC_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ type: 'archive', action: 'add', ...newItem })
    }).catch(() => {});
    setNewArchiveTitle('');
    setNewArchiveUrl('');
    setNewArchiveMemo('');
    setNewArchiveTargets('');
    setNewArchiveGrade('');
    setShowAddArchiveForm(false);
  };

  const handleDeleteArchiveItem = (id, e) => {
    e.stopPropagation();
    if (!window.confirm('이 수학자료를 삭제할까요? (구글 시트에서도 삭제됩니다)')) return;
    const next = mathArchiveItems.filter(it => String(it.id) !== String(id));
    setMathArchiveItems(next);
    try {
      localStorage.setItem('homework_app_math_archive_v1', JSON.stringify(next));
    } catch (err) {}
    fetch(ARCHIVE_SYNC_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ type: 'archive', action: 'delete', id })
    }).catch(() => {});
  };

  const [isSchoolModalOpen, setIsSchoolModalOpen] = useState(false);
  const [schoolTitle, setSchoolTitle] = useState('');
  const [schoolSubject, setSchoolSubject] = useState('공통수학1');
  const [schoolCategory, setSchoolCategory] = useState('📄 프린트/유인물');
  const [schoolTargetStudents, setSchoolTargetStudents] = useState('');
  const [schoolPdfUrl, setSchoolPdfUrl] = useState('');
  const [schoolImage, setSchoolImage] = useState(null);
  const [schoolMemo, setSchoolMemo] = useState('');
  const [isSavingSchool, setIsSavingSchool] = useState(false);
  const [selectedSchoolMaterial, setSelectedSchoolMaterial] = useState(null); // 확대/상세 뷰어 모달

  useEffect(() => {
    if (!selectedSchoolMaterial || !isMathNoteMaterial(selectedSchoolMaterial)) return;
    const rawUrl = String(selectedSchoolMaterial.pdfUrl || '').trim();
    if (isMdOrMiniappUrl(rawUrl)) return;
    const pushDoc = () => {
      try {
        miniappIframeRef.current?.contentWindow?.postMessage(
          {
            type: 'RENDER_MATH_DOC',
            title: selectedSchoolMaterial.title || '맞춤 정리 · 변형 학습지',
            body: selectedSchoolMaterial.memo || ''
          },
          '*'
        );
      } catch (e) {}
    };
    const onMsg = (ev) => {
      if (ev?.data?.type === 'MINIAPP_READY') pushDoc();
    };
    window.addEventListener('message', onMsg);
    return () => {
      window.removeEventListener('message', onMsg);
    };
  }, [selectedSchoolMaterial]);

  const saveSchoolMaterialsList = (list) => {
    setSchoolMaterials(list);
    try {
      localStorage.setItem('homework_app_school_materials_v3', JSON.stringify(list));
    } catch (e) {
      console.error('Failed to save school materials (quota):', e);
      alert('⚠️ 브라우저 저장 공간이 부족합니다. 오래된 사진 자료를 일부 정리하거나 PDF 링크로 등록해 주세요.');
    }
  };

  const compressSchoolImage = (file) => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          const maxDim = 1200;
          let width = img.width;
          let height = img.height;
          if (width > maxDim || height > maxDim) {
            if (width > height) {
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
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', 0.82));
        };
        img.onerror = reject;
        img.src = e.target.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  };

  const handleAddSchoolMaterial = async (e) => {
    e.preventDefault();
    if (!schoolTitle.trim()) {
      alert('자료 제목을 입력해주세요.');
      return;
    }
    setIsSavingSchool(true);
    try {
      const now = new Date();
      const dateStr = `${now.getFullYear()}. ${(now.getMonth() + 1).toString().padStart(2, '0')}. ${now.getDate().toString().padStart(2, '0')} ${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;
      
      const targetOwner = isAdmin
        ? (schoolTargetStudents.trim() || '공통')
        : (currentUser || '공통');
      const newMaterial = {
        id: Date.now(),
        studentName: targetOwner,
        title: schoolTitle.trim(),
        subject: schoolSubject,
        category: (!isAdmin && schoolCategory === '💎 맞춤 정리·변형') ? '📄 프린트/유인물' : schoolCategory,
        pdfUrl: schoolPdfUrl.trim(),
        imageUrl: schoolImage || '',
        memo: schoolMemo.trim(),
        createdAt: dateStr
      };

      const updated = [newMaterial, ...schoolMaterials];
      saveSchoolMaterialsList(updated);
      fetch('https://script.google.com/macros/s/AKfycbxHghqHrqQMU_lBa8tTlXqT0IYKuuSNT7J-apCXuZS8h7Aw0wwz81xPc1qOHm6jHfKP/exec', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          type: 'school',
          action: 'add',
          id: newMaterial.id,
          studentName: newMaterial.studentName,
          title: newMaterial.title,
          subject: newMaterial.subject,
          category: newMaterial.category,
          pdfUrl: newMaterial.pdfUrl || '',
          memo: newMaterial.memo,
          createdAt: newMaterial.createdAt
        })
      }).catch(() => {});
      setIsSchoolModalOpen(false);
      setSchoolTitle('');
      setSchoolTargetStudents('');
      setSchoolPdfUrl('');
      setSchoolImage(null);
      setSchoolMemo('');
      alert('학교 자료가 성공적으로 등록되었습니다!');
    } catch (err) {
      alert('학교 자료 등록 중 오류가 발생했습니다: ' + err.message);
    } finally {
      setIsSavingSchool(false);
    }
  };

  const handleDeleteSchoolMaterial = (id) => {
    if (window.confirm('이 학교 자료를 삭제하시겠습니까?')) {
      try {
        const rawDel = localStorage.getItem('homework_app_deleted_school_ids_v1');
        const delArr = rawDel ? JSON.parse(rawDel) : [];
        if (Array.isArray(delArr) && !delArr.includes(id)) {
          localStorage.setItem('homework_app_deleted_school_ids_v1', JSON.stringify([...delArr, id]));
        }
      } catch (e) {}
      const updated = schoolMaterials.filter(m => String(m.id) !== String(id));
      saveSchoolMaterialsList(updated);
      fetch('https://script.google.com/macros/s/AKfycbxHghqHrqQMU_lBa8tTlXqT0IYKuuSNT7J-apCXuZS8h7Aw0wwz81xPc1qOHm6jHfKP/exec', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ type: 'school', action: 'delete', id })
      }).catch(() => {});
      if (selectedSchoolMaterial?.id === id) {
        setSelectedSchoolMaterial(null);
      }
    }
  };

  const filteredSchoolMaterials = schoolMaterials.filter(item => {
    const matchesCategory = schoolCategoryFilter === '전체' || item.category === schoolCategoryFilter;
    if (!matchesCategory) return false;
    if (isAdmin) return true;
    const rawTarget = String(item.studentName || '').trim();
    if (!rawTarget || rawTarget === '공통' || rawTarget === '전체' || rawTarget === '원장샘') return true;
    if (!currentUser) return false;
    const targets = rawTarget.split(/[,，、]+/).map(s => s.trim()).filter(Boolean);
    return targets.includes(currentUser.trim());
  });

  const compressSelfStudyImage = (file) => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          const maxDim = 1200;
          let width = img.width;
          let height = img.height;
          if (width > maxDim || height > maxDim) {
            if (width > height) {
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
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', 0.82));
        };
        img.onerror = () => resolve(e.target.result);
        img.src = e.target.result;
      };
      reader.onerror = (err) => reject(err);
      reader.readAsDataURL(file);
    });
  };

  const handleSelfStudyImageFile = async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      const compressed = await compressSelfStudyImage(file);
      setSelfStudyImage(compressed);
    } catch (err) {
      console.error(err);
      alert('이미지를 불러오는데 실패했습니다.');
    }
  };

  const handleSaveSelfStudyProblem = async () => {
    const targetStudent = selfStudyStudent || (!isAdmin && currentUser ? currentUser : '');
    if (!targetStudent) {
      alert('먼저 관리자 대시보드에서 학생을 등록하거나 선택해주세요.');
      return;
    }
    const finalWorkbook = selfStudyWorkbook.trim() || '자율학습';
    const finalChapter = selfStudyChapter.trim() || '단원 미지정';
    const finalProbNum = selfStudyProblemNumber.trim() || '1';

    if (!selfStudyImage && !selfStudyMemo.trim()) {
      alert('문제 사진을 첨부하거나 메모 내용을 입력해주세요.');
      return;
    }

    setIsSavingSelfStudy(true);
    try {
      await addSelfStudyProblem(targetStudent, {
        workbook: finalWorkbook,
        chapter: finalChapter,
        problemNumber: finalProbNum,
        imageUrl: selfStudyImage,
        memo: selfStudyMemo.trim(),
        status: 'incorrect'
      });
      alert('문제 보관함에 성공적으로 등록되었습니다!');
      setIsSelfStudyModalOpen(false);
      setSelfStudyWorkbook('');
      setSelfStudyChapter('');
      setSelfStudyImage(null);
      setSelfStudyMemo('');
      setSelfStudyProblemNumber('');
      setIncorrectViewMode('selfStudy');
    } catch (err) {
      console.error(err);
      alert(`등록 중 오류가 발생했습니다: ${err.message}`);
    } finally {
      setIsSavingSelfStudy(false);
    }
  };

  // Schedule State & Modals (과외용 학생별 주차별 진도표)
  const [isScheduleModalOpen, setIsScheduleModalOpen] = useState(false);
  const [editScheduleId, setEditScheduleId] = useState(null);
  const [selectedScheduleStudent, setSelectedScheduleStudent] = useState(null);
  const [scheduleFilter, setScheduleFilter] = useState('all'); // 'all' | 'current' | 'completed' | 'upcoming'
  const [scheduleViewMode, setScheduleViewMode] = useState('compact'); // 'compact' | 'detailed'
  
  const allStudentNames = React.useMemo(() => {
    const names = new Set(registeredStudents || []);
    const excluded = new Set(['전체', '공통', '원장샘', 'mathkorea', 'admin', '선생님']);
    data.forEach(section => {
      section.homeworks.forEach(hw => {
        if (hw.studentName && !excluded.has(hw.studentName)) names.add(hw.studentName);
      });
    });
    if (schedules) {
      schedules.forEach(s => {
        if (s.studentName && !excluded.has(s.studentName)) names.add(s.studentName);
      });
    }
    return Array.from(names);
  }, [data, schedules, registeredStudents]);

  const activeScheduleStudent = isAdmin 
    ? (selectedScheduleStudent && allStudentNames.includes(selectedScheduleStudent) ? selectedScheduleStudent : (allStudentNames[0] || ''))
    : currentUser;

  const [scheduleForm, setScheduleForm] = useState({
    week: '1주차',
    period: '',
    subject: '공통수학1',
    studentName: '',
    chapter: '',
    topic: '',
    status: 'current'
  });

  const openAddScheduleModal = (defaultSubj = '공통수학1') => {
    if (!activeScheduleStudent) {
      alert('먼저 관리자 대시보드 → [학생 등록/관리]에서 학생을 등록해주세요.');
      return;
    }
    const cleanSubj = typeof defaultSubj === 'string' ? defaultSubj : '공통수학1';
    setEditScheduleId(null);
    const studentSchedules = schedules ? schedules.filter(s => s.studentName === activeScheduleStudent) : [];
    const nextWeekNum = studentSchedules.length + 1;
    setScheduleForm({
      week: `${nextWeekNum}주차`,
      period: '',
      subject: cleanSubj || '공통수학1',
      studentName: activeScheduleStudent,
      chapter: '',
      topic: '',
      status: 'upcoming'
    });
    setIsScheduleModalOpen(true);
  };

  const openEditScheduleModal = (s) => {
    setEditScheduleId(s.id);
    setScheduleForm({
      week: s.week || '1주차',
      period: s.period || '',
      subject: s.subject || '공통수학1',
      studentName: s.studentName || activeScheduleStudent,
      chapter: s.chapter || '',
      topic: s.topic || '',
      status: s.status || 'current'
    });
    setIsScheduleModalOpen(true);
  };

  const handleSaveSchedule = () => {
    if (!scheduleForm.chapter && !scheduleForm.topic) {
      alert('예상 단원명을 입력해주세요.');
      return;
    }
    if (editScheduleId) {
      updateSchedule(editScheduleId, scheduleForm);
    } else {
      addSchedule({ ...scheduleForm, studentName: activeScheduleStudent });
    }
    setIsScheduleModalOpen(false);
  };

  // Filtered schedules computation (Student specific!)
  const filteredSchedules = React.useMemo(() => {
    if (!schedules) return [];
    return schedules.filter(s => {
      if (s.studentName !== activeScheduleStudent) return false;
      if (scheduleFilter === 'current') return s.status === 'current';
      if (scheduleFilter === 'completed') return s.status === 'completed';
      if (scheduleFilter === 'upcoming') return s.status === 'upcoming';
      return true;
    });
  }, [schedules, scheduleFilter, activeScheduleStudent]);

  // Group filtered schedules by Subject (과목 하나에 그안에 주차별 예상 단원 구성)
  const schedulesBySubject = React.useMemo(() => {
    const groups = {};
    filteredSchedules.forEach(s => {
      const subj = s.subject || '공통수학1';
      if (!groups[subj]) groups[subj] = [];
      groups[subj].push(s);
    });
    return groups;
  }, [filteredSchedules]);

  // Edit Test Modal State
  const [isEditTestModalOpen, setIsEditTestModalOpen] = useState(false);
  const [editTestId, setEditTestId] = useState(null);
  const [editTestStudent, setEditTestStudent] = useState('');
  const [editTestTitle, setEditTestTitle] = useState('');
  const [editTestScore, setEditTestScore] = useState('');
  const [editTestComment, setEditTestComment] = useState('');

  // AI Analytics Modal State
  const [isAiModalOpen, setIsAiModalOpen] = useState(false);
  const [aiStudentName, setAiStudentName] = useState('');
  const [aiCustomDetails, setAiCustomDetails] = useState('');
  const [aiFeedbackText, setAiFeedbackText] = useState('');
  const [isAiLoading, setIsAiLoading] = useState(false);

  // Login Modal State
  const [isLoginModalOpen, setIsLoginModalOpen] = useState(false);
  const [loginName, setLoginName] = useState('');
  const [loginError, setLoginError] = useState('');

  const openEditTestModal = (test) => {
    setEditTestId(test.id);
    setEditTestStudent(test.studentName);
    setEditTestTitle(test.title);
    setEditTestScore(test.score);
    setEditTestComment(test.comment || '');
    setIsEditTestModalOpen(true);
  };

  const handleEditTestSubmit = () => {
    if (!editTestStudent || !editTestTitle) {
      alert("학생 이름과 시험명은 필수입니다.");
      return;
    }
    updateTestInfo(editTestId, editTestTitle, editTestStudent, editTestScore, editTestComment);
    setIsEditTestModalOpen(false);
  };

  const handleLoginSubmit = (targetName) => {
    const rawTarget = typeof targetName === 'string' ? targetName : loginName;
    if (!rawTarget || !rawTarget.trim()) {
      setLoginError('이름 또는 아이디를 입력해주세요.');
      return;
    }
    const result = login(rawTarget.trim());
    if (result && !result.success) {
      setLoginError(result.message || '등록되지 않은 사용자입니다.');
      return;
    }
    setIsLoginModalOpen(false);
    setLoginName('');
    setLoginError('');
  };

  const handleAiAnalyzeStudentOpen = (studentName) => {
    if (!isAiConfigured && !geminiApiKey) {
      alert('AI API 키가 설정되지 않았습니다. 관리자 페이지 환경 설정에서 키를 먼저 입력해주세요.');
      return;
    }
    setAiStudentName(studentName);
    setIsAiModalOpen(true);
    setAiFeedbackText('');
    setAiCustomDetails('');
    setIsAiLoading(false);
  };

  const handleAiAnalyzeStudentExecute = async () => {
    if (!aiStudentName) return;
    setIsAiLoading(true);
    setAiFeedbackText('');

    try {
      // Gather student tests
      const studentTests = [];
      filteredData.forEach(section => {
        section.homeworks.forEach(hw => {
          if (hw.studentName === aiStudentName && (hw.type === 'test' || hw.isOnlineTest)) {
            studentTests.push({
              title: hw.title,
              date: section.date,
              score: hw.score || (hw.submittedProblems ? '온라인 제출 완료' : '미응시'),
              comment: hw.comment || ''
            });
          }
        });
      });

      // Gather student incorrect problems
      const studentIncorrect = incorrectByStudent.find(s => s.studentName === aiStudentName);
      
      const feedback = await analyzeStudentProgress(aiConfig || geminiApiKey, aiStudentName, studentTests, studentIncorrect ? studentIncorrect.problems : [], aiCustomDetails);
      setAiFeedbackText(feedback);
    } catch (error) {
      console.error(error);
      setAiFeedbackText(`AI 분석 중 오류가 발생했습니다: ${error.message}`);
    } finally {
      setIsAiLoading(false);
    }
  };

  // Filter homeworks by active tab and search/role
  const filteredData = React.useMemo(() => {
    return data.map(section => ({
      ...section,
      homeworks: section.homeworks.filter(hw => {
        // Tab filtering
        if (activeTab === 'test') {
          if (hw.type !== 'test' && !hw.isOnlineTest) return false;
        } else if (activeTab === 'homework') {
          if (hw.type === 'test') return false;
        }
        
        // Student Role filtering
        if (!isAdmin && currentUser) {
          const normCurrent = String(currentUser).trim().replace(/이$/, '');
          const normHw = String(hw.studentName || '').trim();
          return normHw === '전체' || normHw === '공통' || normHw === '원장샘' || normHw === String(currentUser).trim() || normHw === normCurrent || (normHw && normCurrent && normHw.includes(normCurrent));
        }
        return true;
      })
    })).filter(section => section.homeworks.length > 0);
  }, [data, currentUser, isAdmin, activeTab]);

  // Compute incorrect & difficult problems grouped by student and chapter subheaders
  const selfStudyWorkbookSummary = React.useMemo(() => {
    const agg = new Map();
    const targetData = isAdmin ? data : filteredData;

    targetData.forEach(section => {
      (section.homeworks || []).forEach(hw => {
        if (!isAdmin && currentUser) {
          const normCurrent = String(currentUser).trim().replace(/이$/, '');
          const normHw = String(hw.studentName || '').trim();
          const matches = normHw === String(currentUser).trim() || normHw === normCurrent || (normHw && normCurrent && normHw.includes(normCurrent));
          if (!matches) return;
        }
        (hw.submittedProblems || []).forEach(p => {
          const isSelf = p.isSelfStudy || hw.isSelfStudy;
          if (!isSelf) return;
          const wb = String(p.workbook || '자율학습').trim() || '자율학습';
          const sj = String(p.subject || '').trim();
          const key = `${hw.studentName}::${sj}::${wb}`;
          if (!agg.has(key)) {
            agg.set(key, {
              studentName: hw.studentName,
              subject: sj,
              workbook: wb,
              total: 0,
              correct: 0,
              incorrect: 0
            });
          }
          const entry = agg.get(key);
          entry.total += 1;
          if (p.status === 'correct') entry.correct += 1;
          else if (p.status === 'incorrect') entry.incorrect += 1;
        });
      });
    });

    return Array.from(agg.values()).sort((a, b) => b.total - a.total);
  }, [data, currentUser, isAdmin, filteredData]);

  const incorrectByStudent = React.useMemo(() => {
    const map = {};
    const targetData = isAdmin ? data : filteredData;
    
    targetData.forEach(section => {
      section.homeworks.forEach(hw => {
        if (!isAdmin && currentUser) {
          const normCurrent = String(currentUser).trim().replace(/이$/, '');
          const normHw = String(hw.studentName || '').trim();
          const matches = normHw === String(currentUser).trim() || normHw === normCurrent || (normHw && normCurrent && normHw.includes(normCurrent));
          if (!matches) return;
        }
        
        const targetProblems = (hw.submittedProblems || []).filter(p => {
          const isSelf = p.isSelfStudy || hw.isSelfStudy;
          const isBulkOcrOrRange = p.sourceMode === 'page_scan' || p.sourceMode === 'range_input';
          if (incorrectViewMode === 'current') {
            return p.status === 'incorrect';
          } else if (incorrectViewMode === 'bookmark') {
            return p.isBookmarked && !isSelf;
          } else if (incorrectViewMode === 'selfStudy') {
            if (!isSelf) return false;
            if (!showBulkCorrectCards && isBulkOcrOrRange && p.status === 'correct' && !p.imageUrl && !p.memo) {
              return false;
            }
            return true;
          } else {
            // 'all' / history: 대량 수집된 단순 맞음 항목은 복습함 오염 방지를 위해 제외
            if (isSelf && isBulkOcrOrRange && p.status === 'correct' && !p.hasBeenIncorrect && !p.imageUrl && !p.memo) {
              return false;
            }
            return p.status === 'incorrect' || p.hasBeenIncorrect || (p.attempts > 1) || p.isBookmarked || isSelf || (p.history && p.history.some(h => h.status === 'incorrect'));
          }
        });

        if (targetProblems.length > 0) {
          if (!map[hw.studentName]) map[hw.studentName] = [];
          
          targetProblems.forEach(p => {
            const group = hw.problemGroups?.find(g => g.groupId === p.groupId);
            const isSelf = p.isSelfStudy || hw.isSelfStudy;
            let groupLabel = group ? group.label : (hw.title || '기본');
            if (isSelf) {
              groupLabel = p.workbook
                ? `[자율학습] ${p.workbook}${p.subject ? ' · ' + p.subject : ''}${p.chapter ? ' - ' + p.chapter : ''}`
                : (group?.label || '[자율학습] 숙제 외 보관');
            }

            map[hw.studentName].push({
              hwId: hw.id,
              groupId: p.groupId,
              hwTitle: hw.title,
              label: groupLabel,
              problemNumber: p.problemNumber,
              customDisplayNumber: p.customDisplayNumber || p.problemNumber,
              status: p.status,
              attempts: p.attempts || 1,
              imageUrl: p.imageUrl,
              aiFeedback: p.aiFeedback,
              isBookmarked: p.isBookmarked || false,
              isSelfStudy: isSelf,
              workbook: p.workbook || '',
              subject: p.subject || '',
              chapter: p.chapter || '',
              memo: p.memo || '',
              sourceMode: p.sourceMode || '',
              hasBeenIncorrect: Boolean(p.hasBeenIncorrect),
              history: p.history || []
            });
          });
        }
      });
    });
    
    return Object.entries(map).map(([name, problems]) => {
      const subHeaderMap = {};
      problems.forEach(p => {
        // Group by group label (e.g. 공통수학1, 공통수학2) or homework title
        const subKey = p.label || p.hwTitle;
        if (!subHeaderMap[subKey]) {
          subHeaderMap[subKey] = {
            subHeader: subKey,
            hwId: p.hwId,
            groupId: p.groupId,
            hwTitle: p.hwTitle,
            label: p.label,
            items: []
          };
        }
        subHeaderMap[subKey].items.push(p);
      });

      return {
        studentName: name,
        totalCount: problems.length,
        unresolvedCount: problems.filter(p => p.status === 'incorrect').length,
        resolvedCount: problems.filter(p => p.status === 'correct').length,
        bookmarkedCount: problems.filter(p => p.isBookmarked).length,
        problems,
        groupedSections: Object.values(subHeaderMap)
      };
    });
  }, [data, currentUser, isAdmin, filteredData, incorrectViewMode, showBulkCorrectCards]);

  const handleReassign = (studentData) => {
    const now = new Date();
    const createdAt = `${now.getMonth() + 1}/${now.getDate()} ${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;
    const dateStr = `${now.getMonth() + 1}월 ${now.getDate()}일 생성`;
    
    // Group incorrect problems by their original hwTitle and label
    const groupsMap = {};
    studentData.problems.forEach(p => {
      const groupKey = p.label ? `${p.hwTitle} [${p.label}]` : p.hwTitle;
      if (!groupsMap[groupKey]) {
        groupsMap[groupKey] = [];
      }
      groupsMap[groupKey].push(p.problemNumber);
    });

    const newGroups = Object.entries(groupsMap).map(([label, problems], idx) => ({
      groupId: 'g' + Date.now() + idx,
      label: label,
      problems: problems,
      startNum: Math.min(...problems),
      endNum: Math.max(...problems)
    }));

    createHomework(dateStr, studentData.studentName, '오답 노트 (재도전)', '틀린 문제들만 모아놓은 숙제입니다.', createdAt, newGroups);
    alert(`${studentData.studentName} 학생의 오답 노트가 새 숙제로 출제되었습니다!`);
  };

  const handleReassignSection = (studentName, sectionData) => {
    const now = new Date();
    const createdAt = `${now.getMonth() + 1}/${now.getDate()} ${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;
    const dateStr = `${now.getMonth() + 1}월 ${now.getDate()}일 생성`;

    const problems = sectionData.items.map(p => p.problemNumber).sort((a,b) => a-b);
    const newGroups = [{
      groupId: 'g' + Date.now(),
      label: sectionData.label || sectionData.subHeader,
      problems: problems,
      startNum: Math.min(...problems),
      endNum: Math.max(...problems)
    }];

    createHomework(dateStr, studentName, `오답 재도전 (${sectionData.subHeader})`, `${sectionData.subHeader} 단원에서 틀렸던 문제 모음입니다.`, createdAt, newGroups);
    alert(`${studentName} 학생의 [${sectionData.subHeader}] 오답 문제가 새 숙제로 출제되었습니다!`);
  };

  const exportToCSV = () => {
    const BOM = "\uFEFF";
    let csvContent = BOM + "날짜 (제출마감일),학생 이름,과목 및 제목 (출처),문제 범위 (단원명),문제 번호,상태,시도 횟수,AI 피드백\n";

    data.forEach(section => {
      section.homeworks.forEach(hw => {
        const title = (hw.title || "").replace(/,/g, " ");
        const student = (hw.studentName || "").replace(/,/g, " ");
        const date = (section.date || "").replace(/,/g, " ");
        
        const subMap = {};
        if (hw.submittedProblems) {
          hw.submittedProblems.forEach(sp => {
            subMap[sp.problemNumber] = sp;
          });
        }

        if (hw.type === 'test') {
          // Export test as a single row
          const score = hw.score || '';
          const comment = (hw.comment || "").replace(/,/g, " ");
          csvContent += `${date},${student},${title},[테스트 평가],-,테스트 점수: ${score},-,${comment}\n`;
        } else if (hw.problemGroups) {
          hw.problemGroups.forEach(group => {
            const label = (group.label || "").replace(/,/g, " ");
            group.problems.forEach(pNum => {
              const sp = subMap[pNum];
              let status = '미제출';
              let attempts = 0;
              let hasFeedback = '없음';

              if (sp) {
                if (sp.status === 'exempt') status = '제외됨';
                else if (sp.status === 'correct') status = '정답(O)';
                else if (sp.status === 'incorrect') status = '오답(X)';
                else if (sp.status === 'pending') status = '채점대기';
                else status = sp.status;

                attempts = sp.attempts || (sp.status === 'exempt' ? 0 : 1);
                hasFeedback = sp.aiFeedback ? '있음' : '없음';
              }

              csvContent += `${date},${student},${title},${label},${pNum},${status},${attempts},${hasFeedback}\n`;
            });
          });
        }
      });
    });

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.setAttribute("href", url);
    link.setAttribute("download", `숙제_통합데이터_${new Date().toISOString().slice(0,10)}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  if (isLoading) {
    return (
      <div className="app-container" style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', backgroundColor: '#111' }}>
        <div style={{ color: '#FFD700', fontSize: '18px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '16px' }}>
          <div className="spinner" style={{ width: '40px', height: '40px', border: '4px solid #333', borderTop: '4px solid #FFD700', borderRadius: '50%', animation: 'spin 1s linear infinite' }}></div>
          <style>{`@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }`}</style>
          데이터를 불러오는 중...
        </div>
      </div>
    );
  }

  const navTabs = [
    { id: 'homework', label: '숙제', fullLabel: '숙제 과제 관리', icon: '📝' },
    { id: 'incorrect', label: '학습', fullLabel: '단원별 학습·오답', icon: '📚' },
    { id: 'test', label: '시험', fullLabel: '온라인·정기 시험', icon: '⏱️' },
    // { id: 'schedule', label: '일정', fullLabel: '수업 일정 안내', icon: '📅' }, // 미사용 비활성화 (필요 시 주석 해제)
    { id: 'statistics', label: '성적', fullLabel: '성적·누적 통계', icon: '📊' },
    { id: 'school', label: '학교', fullLabel: '학교', icon: '🏫' },
    { id: 'timer', label: '타이머', fullLabel: '스터디 타이머', icon: '⏰' }
  ];
  const desktopOnlyTabs = [
    { id: 'mathArchive', label: '수학자료', fullLabel: '수학자료', icon: '📁' },
    { id: 'mathLearning', label: '수학학습', fullLabel: '수학학습', icon: '🎬' }
  ];
  const allNavTabs = [...navTabs, ...desktopOnlyTabs];
  const currentTabMeta = allNavTabs.find(t => t.id === activeTab) || navTabs[0];
  const isLearningGroupTab = activeTab === 'incorrect' || activeTab === 'mathArchive' || activeTab === 'mathLearning';
  const mobileLearningSubTabs = [
    { id: 'mathLearning', label: '수학영상', icon: '🎬' },
    { id: 'mathArchive', label: '수학 자료', icon: '📁' },
    { id: 'incorrect', label: '문제 보관함', icon: '📚' }
  ];

  const handleAuthButtonClick = () => {
    if (currentUser) {
      if (window.confirm('로그아웃 하시겠습니까?')) {
        logout();
      }
    } else {
      setLoginError('');
      setIsLoginModalOpen(true);
    }
  };

  return (
    <div className={isDesktopMode ? 'desktop-dashboard-shell' : 'app-container'}>
      {isDesktopMode && (
        <aside className="desktop-sidebar">
          <div>
            <div className="desktop-brand">
              <div style={{
                width: '36px', height: '36px', borderRadius: '10px',
                background: 'linear-gradient(135deg, #2563EB 0%, #7C3AED 100%)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: '18px', flexShrink: 0, boxShadow: '0 4px 12px rgba(37,99,235,0.35)'
              }}>
                📐
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: '15px', fontWeight: '800', color: '#FFFFFF', letterSpacing: '-0.2px' }}>
                  수학 학습 매니저
                </div>
                <div style={{ fontSize: '11px', color: '#60A5FA', fontWeight: '600' }}>
                  Desktop Dashboard
                </div>
              </div>
            </div>

            {/* User Profile Box */}
            <button
              type="button"
              onClick={handleAuthButtonClick}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px',
                padding: '11px 12px',
                marginBottom: '18px',
                backgroundColor: '#1B2234',
                border: '1px solid #2D3854',
                borderRadius: '12px',
                color: '#FFFFFF',
                cursor: 'pointer',
                textAlign: 'left'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '9px', minWidth: 0 }}>
                <div style={{
                  width: '30px', height: '30px', borderRadius: '50%',
                  backgroundColor: currentUser ? '#2563EB' : '#334155',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: '13px', fontWeight: 'bold', color: '#FFD700', flexShrink: 0
                }}>
                  {currentUser ? currentUser.charAt(0) : '🔑'}
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '13.5px', fontWeight: '700', color: '#F8FAFC', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {currentUser ? `${currentUser} 님` : '학생 / 관리자 로그인'}
                  </div>
                  <div style={{ fontSize: '11px', color: currentUser ? '#93C5FD' : '#94A3B8' }}>
                    {currentUser ? (isAdmin ? '관리자 계정 (클릭 시 로그아웃)' : '학습 계정 접속 중') : '클릭하여 로그인'}
                  </div>
                </div>
              </div>
            </button>

            <div style={{ fontSize: '11px', fontWeight: '700', color: '#64748B', padding: '0 8px 8px', letterSpacing: '0.5px' }}>
              학습 메뉴
            </div>
            <nav className="desktop-nav-list">
              {navTabs.map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  className={`desktop-nav-btn ${activeTab === tab.id ? 'active' : ''}`}
                  onClick={() => setActiveTab(tab.id)}
                >
                  <span style={{ fontSize: '17px', width: '22px', textAlign: 'center' }}>{tab.icon}</span>
                  <span>{tab.fullLabel}</span>
                </button>
              ))}
            </nav>

            <div style={{ fontSize: '11px', fontWeight: '700', color: '#60A5FA', padding: '16px 8px 8px', letterSpacing: '0.5px', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span>PC 전용 메뉴</span>
            </div>
            <nav className="desktop-nav-list">
              {desktopOnlyTabs.map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  className={`desktop-nav-btn ${activeTab === tab.id ? 'active' : ''}`}
                  onClick={() => setActiveTab(tab.id)}
                >
                  <span style={{ fontSize: '17px', width: '22px', textAlign: 'center' }}>{tab.icon}</span>
                  <span>{tab.fullLabel}</span>
                </button>
              ))}
            </nav>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', paddingTop: '16px', borderTop: '1px solid #1F283A' }}>
            {isAdmin && (
              <button
                type="button"
                onClick={() => navigate('/admin')}
                style={{
                  width: '100%',
                  backgroundColor: '#FFD700',
                  color: '#000000',
                  fontWeight: '800',
                  padding: '10px 14px',
                  borderRadius: '10px',
                  fontSize: '13px',
                  border: 'none',
                  cursor: 'pointer',
                  boxShadow: '0 2px 10px rgba(255, 215, 0, 0.3)'
                }}
              >
                👑 관리자 대시보드 열기
              </button>
            )}
            <ViewModeToggle fullWidth />
          </div>
        </aside>
      )}

      <div className={isDesktopMode ? 'desktop-main-scroll' : ''} style={isDesktopMode ? undefined : { display: 'contents' }}>
        {isDesktopMode ? (
          <header className="desktop-topbar">
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <span style={{ fontSize: '22px' }}>{currentTabMeta.icon}</span>
              <div>
                <h1 style={{ fontSize: '19px', fontWeight: '800', color: '#FFFFFF', margin: 0 }}>
                  {currentTabMeta.fullLabel}
                </h1>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => navigate('/teacher')}
                  style={{
                    backgroundColor: '#1E293B',
                    color: '#FFD700',
                    border: '1px solid rgba(255,215,0,0.4)',
                    padding: '7px 12px',
                    borderRadius: '16px',
                    fontSize: '12.5px',
                    fontWeight: '700',
                    cursor: 'pointer'
                  }}
                >
                  📋 평가 대기열
                </button>
              )}
              <ViewModeToggle />
            </div>
          </header>
        ) : (
          /* Mobile Header */
          <header className="header" style={{ width: '100%', boxSizing: 'border-box', padding: '14px 12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
            <button 
              className="back-btn" 
              onClick={handleAuthButtonClick}
              style={{ 
                width: 'auto',
                flexShrink: 0,
                display: 'flex', 
                alignItems: 'center', 
                gap: '5px', 
                padding: '6px 8px', 
                backgroundColor: '#1E2028',
                border: '1px solid #333',
                borderRadius: '16px',
                fontSize: 'clamp(11px, 3vw, 12.5px)',
                fontWeight: 'bold',
                color: '#fff',
                whiteSpace: 'nowrap',
                cursor: 'pointer'
              }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                 <path d="M12 12C14.21 12 16 10.21 16 8C16 5.79 14.21 4 12 4C9.79 4 8 5.79 8 8C8 10.21 9.79 12 12 12ZM12 14C9.33 14 4 15.34 4 18V20H20V18C20 15.34 14.67 14 12 14Z" fill="#FFD700"/>
              </svg>
              {currentUser ? `${currentUser} 님` : '로그인'}
            </button>

            <div className="header-tabs" style={{ display: 'flex', flex: 1, minWidth: 0, justifyContent: 'space-around', alignItems: 'center', maxWidth: '420px', margin: '0 auto', gap: '2px' }}>
              {navTabs.map(tab => {
                const isActive = tab.id === 'incorrect' ? isLearningGroupTab : activeTab === tab.id;
                return (
                  <h1 
                    key={tab.id}
                    className="header-title" 
                    style={{ 
                      color: isActive ? '#FFD700' : '#888', 
                      fontWeight: isActive ? 'bold' : 'normal',
                      cursor: 'pointer',
                      margin: 0,
                      padding: '4px 2px',
                      borderBottom: isActive ? '2.5px solid #FFD700' : '2.5px solid transparent',
                      whiteSpace: 'nowrap',
                      fontSize: 'clamp(12.5px, 3.5vw, 15.5px)',
                      transition: 'all 0.2s'
                    }}
                    onClick={() => setActiveTab(tab.id)}
                  >
                    {tab.label}
                  </h1>
                );
              })}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexShrink: 0 }}>
              <ViewModeToggle compact />
              {isAdmin && (
                <button 
                  className="new-hw-btn" 
                  style={{ 
                    backgroundColor: '#FFD700', 
                    color: '#000000', 
                    fontWeight: 'bold',
                    padding: '6px 9px',
                    borderRadius: '8px',
                    fontSize: '12px',
                    whiteSpace: 'nowrap',
                    border: 'none',
                    cursor: 'pointer',
                    boxShadow: '0 2px 8px rgba(255, 215, 0, 0.4)'
                  }} 
                  onClick={() => navigate('/admin')}
                >
                  👑 관리자
                </button>
              )}
            </div>
          </header>
        )}

      {/* Main Content */}
      <main className={isDesktopMode ? 'desktop-content-body' : 'content-list'}>
        {currentUser && !isDesktopMode && isLearningGroupTab && (
          <nav
            aria-label="학습 하위 메뉴"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              gap: '6px',
              padding: '6px',
              marginBottom: '16px',
              backgroundColor: '#141927',
              border: '1px solid #263047',
              borderRadius: '12px'
            }}
          >
            {mobileLearningSubTabs.map(subTab => {
              const isSubActive = activeTab === subTab.id;
              return (
                <button
                  key={subTab.id}
                  type="button"
                  onClick={() => setActiveTab(subTab.id)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '5px',
                    padding: '9px 6px',
                    borderRadius: '9px',
                    border: isSubActive ? '1.5px solid #FFD700' : '1px solid #263047',
                    backgroundColor: isSubActive ? 'rgba(255, 215, 0, 0.14)' : '#1B2234',
                    color: isSubActive ? '#FFD700' : '#CBD5E1',
                    fontSize: 'clamp(11.5px, 3vw, 13px)',
                    fontWeight: isSubActive ? '800' : '600',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    transition: 'all 0.2s'
                  }}
                >
                  <span style={{ fontSize: '14px', flexShrink: 0 }}>{subTab.icon}</span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{subTab.label}</span>
                </button>
              );
            })}
          </nav>
        )}
        {!currentUser ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', padding: '10px 0 40px 0' }}>
            {/* Blank Blue Box / Image Banner Frame */}
            <div style={{
              width: '100%',
              boxSizing: 'border-box',
              backgroundColor: '#181A22',
              border: '1px solid rgba(59, 130, 246, 0.4)',
              borderRadius: '16px',
              minHeight: '140px',
              boxShadow: '0 6px 20px rgba(0,0,0,0.4)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: (mainBannerImage || (promoBanners && promoBanners.find(b => b.imageUrl))) ? '6px' : '14px',
              overflow: 'hidden'
            }}>
              {(mainBannerImage || (promoBanners && promoBanners.find(b => b.imageUrl)?.imageUrl)) ? (
                <div 
                  style={{ width: '100%', borderRadius: '12px', overflow: 'hidden', cursor: 'pointer' }}
                  onClick={() => setZoomPromoImage(formatDriveImageUrl(mainBannerImage || promoBanners.find(b => b.imageUrl)?.imageUrl))}
                >
                  <img 
                    src={formatDriveImageUrl(mainBannerImage || promoBanners.find(b => b.imageUrl)?.imageUrl)} 
                    alt="홍보/성과 이미지"
                    referrerPolicy="no-referrer"
                    style={{ width: '100%', height: 'auto', display: 'block', borderRadius: '10px' }}
                  />
                </div>
              ) : (
                <AdmissionBanner />
              )}
            </div>

            {/* Feature Cards Section */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '4px' }}>
                <span style={{ fontSize: '18px' }}>📢</span>
                <h3 style={{ color: '#ffffff', fontSize: '17px', margin: 0, fontWeight: 'bold' }}>
                  수업 및 학습 시스템
                </h3>
              </div>

              {/* 3 Core Feature Cards */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
                <div style={{ backgroundColor: '#1E2028', border: '1px solid #2d303e', borderRadius: '12px', padding: '16px' }}>
                  <div style={{ fontSize: '24px', marginBottom: '8px' }}>🤖</div>
                  <h4 style={{ color: '#81C784', margin: '0 0 6px 0', fontSize: '14px' }}>AI 손글씨 자동인식 및 첨삭</h4>
                  <p style={{ color: '#999', margin: 0, fontSize: '12px', lineHeight: 1.4 }}>
                    학생의 손글씨 풀이를 AI가 정밀 분석하여 계산 실수와 논리 오류를 실시간 교정
                  </p>
                </div>

                <div style={{ backgroundColor: '#1E2028', border: '1px solid #2d303e', borderRadius: '12px', padding: '16px' }}>
                  <div style={{ fontSize: '24px', marginBottom: '8px' }}>📊</div>
                  <h4 style={{ color: '#FFB74D', margin: '0 0 6px 0', fontSize: '14px' }}>주차별 진도 & 오답 누적 관리</h4>
                  <p style={{ color: '#999', margin: 0, fontSize: '12px', lineHeight: 1.4 }}>
                    틀린 문제들을 단원별로 자동 누적 보관하여 시험 직전 완벽 복습 제공
                  </p>
                </div>

                <div style={{ backgroundColor: '#1E2028', border: '1px solid #2d303e', borderRadius: '12px', padding: '16px' }}>
                  <div style={{ fontSize: '24px', marginBottom: '8px' }}>👨‍👩‍👧</div>
                  <h4 style={{ color: '#64B5F6', margin: '0 0 6px 0', fontSize: '14px' }}>부모의 학생 상태 확인</h4>
                  <p style={{ color: '#999', margin: 0, fontSize: '12px', lineHeight: 1.4 }}>
                    자녀의 주차별 진도 현황, 숙제 제출 및 오답노트, 단원별 시험 성적을 실시간으로 투명하게 확인
                  </p>
                </div>
              </div>
            </div>
          </div>
        ) : activeTab === 'incorrect' ? (
          // --- 오답 & 복습 보관함 탭 (단원별 직관적 그리드) ---
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '16px', flexWrap: 'wrap', gap: '12px' }}>
              <div>
                <h2 style={{ color: '#FFFFFF', fontSize: '18px', margin: '0 0 6px 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  📚 단원별 학습 보관함
                </h2>
                <p style={{ color: '#94A3B8', fontSize: '13px', margin: 0 }}>
                  숙제 오답은 물론, 혼자 공부하며 수집한 숙제 외 문제까지 단원별로 누적 보관되어 언제든 복습할 수 있습니다.
                </p>
              </div>

              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => {
                    setSelfStudyStudent(!isAdmin && currentUser ? currentUser : (allStudentNames[0] || ''));
                    setSelfStudyWorkbook('');
                    setSelfStudyChapter('');
                    setSelfStudyImage(null);
                    setSelfStudyMemo('');
                    setSelfStudyProblemNumber('');
                    setIsSelfStudyModalOpen(true);
                  }}
                  style={{
                    padding: '8px 14px',
                    borderRadius: '10px',
                    border: '1px solid #3B82F6',
                    backgroundColor: '#2563EB',
                    color: '#FFFFFF',
                    fontWeight: 'bold',
                    fontSize: '13px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    boxShadow: '0 2px 10px rgba(37, 99, 235, 0.35)',
                    whiteSpace: 'nowrap'
                  }}
                >
                  <span>➕ 숙제 외 문제 등록</span>
                </button>

                <button
                  type="button"
                  onClick={() => setIsSelfStudyBulkModalOpen(true)}
                  style={{
                    padding: '8px 14px',
                    borderRadius: '10px',
                    border: '1px solid #10B981',
                    backgroundColor: '#059669',
                    color: '#FFFFFF',
                    fontWeight: 'bold',
                    fontSize: '13px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    boxShadow: '0 2px 10px rgba(16, 185, 129, 0.35)',
                    whiteSpace: 'nowrap'
                  }}
                >
                  <span>📚 문제집 일괄 수집</span>
                </button>
              </div>
            </div>

            {/* Filter Toggle: 전체 복습함 vs 미해결 오답 vs 어려웠던 문제 vs 숙제 외 자율학습 */}
            <div style={{ display: 'flex', gap: '8px', marginBottom: '20px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => setIncorrectViewMode('history')}
                style={{
                  flex: 1,
                  minWidth: '100px',
                  padding: '9px 10px',
                  borderRadius: '10px',
                  border: incorrectViewMode === 'history' ? '2px solid #1E88E5' : '1px solid #333',
                  backgroundColor: incorrectViewMode === 'history' ? '#142742' : '#1E2028',
                  color: incorrectViewMode === 'history' ? '#90CAF9' : '#888',
                  fontWeight: 'bold',
                  fontSize: '13px',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '5px',
                  transition: 'all 0.2s'
                }}
              >
                <span>📚 단원별 전체</span>
              </button>

              <button
                type="button"
                onClick={() => setIncorrectViewMode('current')}
                style={{
                  flex: 1,
                  minWidth: '100px',
                  padding: '9px 10px',
                  borderRadius: '10px',
                  border: incorrectViewMode === 'current' ? '2px solid #E53935' : '1px solid #333',
                  backgroundColor: incorrectViewMode === 'current' ? '#3B1A1E' : '#1E2028',
                  color: incorrectViewMode === 'current' ? '#FF8A80' : '#888',
                  fontWeight: 'bold',
                  fontSize: '13px',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '5px',
                  transition: 'all 0.2s'
                }}
              >
                <span>🚨 미해결 오답</span>
              </button>

              <button
                type="button"
                onClick={() => setIncorrectViewMode('bookmark')}
                style={{
                  flex: 1,
                  minWidth: '100px',
                  padding: '9px 10px',
                  borderRadius: '10px',
                  border: incorrectViewMode === 'bookmark' ? '2px solid #3B82F6' : '1px solid #334155',
                  backgroundColor: incorrectViewMode === 'bookmark' ? 'rgba(37, 99, 235, 0.2)' : '#1E293B',
                  color: incorrectViewMode === 'bookmark' ? '#93C5FD' : '#94A3B8',
                  fontWeight: 'bold',
                  fontSize: '13px',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '5px',
                  transition: 'all 0.2s'
                }}
              >
                <span>⭐️ 보관한 숙제</span>
              </button>

              <button
                type="button"
                onClick={() => setIncorrectViewMode('selfStudy')}
                style={{
                  flex: 1,
                  minWidth: '100px',
                  padding: '9px 10px',
                  borderRadius: '10px',
                  border: incorrectViewMode === 'selfStudy' ? '2px solid #FF9800' : '1px solid #333',
                  backgroundColor: incorrectViewMode === 'selfStudy' ? '#382512' : '#1E2028',
                  color: incorrectViewMode === 'selfStudy' ? '#FFB74D' : '#888',
                  fontWeight: 'bold',
                  fontSize: '13px',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '5px',
                  transition: 'all 0.2s'
                }}
              >
                <span>📖 숙제 외 문제</span>
              </button>
            </div>

            {incorrectViewMode === 'selfStudy' && selfStudyWorkbookSummary.length > 0 && (
              <div style={{
                marginBottom: '18px',
                padding: '12px 14px',
                borderRadius: '12px',
                backgroundColor: '#161B26',
                border: '1px solid #334155',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px'
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                  <div style={{ fontSize: '13px', fontWeight: 'bold', color: '#E2E8F0' }}>
                    📊 수집된 문제집 현황
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowBulkCorrectCards(prev => !prev)}
                    style={{
                      padding: '4px 10px',
                      borderRadius: '8px',
                      border: showBulkCorrectCards ? '1px solid #10B981' : '1px solid #475569',
                      backgroundColor: showBulkCorrectCards ? 'rgba(16, 185, 129, 0.16)' : '#1E293B',
                      color: showBulkCorrectCards ? '#6EE7B7' : '#CBD5E1',
                      fontSize: '11.5px',
                      fontWeight: 'bold',
                      cursor: 'pointer'
                    }}
                  >
                    {showBulkCorrectCards ? '오답/첨부만 보기' : '맞은 문제도 카드로 보기'}
                  </button>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {selfStudyWorkbookSummary.map((row, sIdx) => (
                    <div
                      key={sIdx}
                      style={{
                        padding: '7px 11px',
                        borderRadius: '10px',
                        backgroundColor: '#0F172A',
                        border: '1px solid #2A364F',
                        fontSize: '12px',
                        color: '#CBD5E1',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        flexWrap: 'wrap'
                      }}
                    >
                      <strong style={{ color: '#93C5FD' }}>
                        📘 {row.workbook}{row.subject ? ` · ${row.subject}` : ''}
                      </strong>
                      {isAdmin && <span style={{ color: '#94A3B8' }}>({row.studentName})</span>}
                      <span>| 총 {row.total}문항</span>
                      <span style={{ color: '#6EE7B7', fontWeight: 'bold' }}>⭕ {row.correct}</span>
                      <span style={{ color: '#FCA5A5', fontWeight: 'bold' }}>❌ {row.incorrect}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {incorrectByStudent.length > 0 ? (
              <div style={{ marginBottom: '32px' }}>
                {incorrectByStudent.map((studentData, idx) => (
                  <div key={idx} style={{ marginBottom: '30px' }}>
                    {/* Student Title if Admin or multiple students */}
                    {isAdmin && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '16px', paddingBottom: '8px', borderBottom: '1px solid #2A2D3A' }}>
                        <span style={{ fontSize: '15px', fontWeight: 'bold', color: '#FFFFFF' }}>
                          👤 <span style={{ color: '#60A5FA' }}>{studentData.studentName}</span> 학생
                        </span>
                        <span style={{ fontSize: '12px', color: '#94A3B8' }}>
                          (누적 {studentData.totalCount}문제 · 미해결 {studentData.unresolvedCount})
                        </span>
                      </div>
                    )}

                    {/* Chapter Sections (공통수학1, 공통수학2, ...) */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
                      {studentData.groupedSections.map((sec, secIdx) => (
                        <div key={secIdx}>
                          {/* Chapter Badge */}
                          <div style={{ display: 'flex', alignItems: 'center', marginBottom: '12px', gap: '8px' }}>
                            <div style={{ 
                              backgroundColor: '#1E293B', 
                              border: '1px solid #3B82F6',
                              color: '#93C5FD', 
                              padding: '4px 12px', 
                              borderRadius: '12px', 
                              fontSize: '12px', 
                              fontWeight: 'bold' 
                            }}>
                              {sec.subHeader}
                            </div>
                            <span style={{ fontSize: '12px', color: '#666' }}>
                              {sec.items.length}문제
                            </span>
                          </div>

                          {/* 4-Column Problem Squares Grid (Exact homework grid style) */}
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '12px' }}>
                            {sec.items.map((prob, pIdx) => {
                              const isSelf = prob.isSelfStudy;
                              const isCorrect = prob.status === 'correct';
                              const isIndeterminate = prob.status === 'indeterminate' || prob.status === 'unclear';
                              const isIncorrect = prob.status === 'incorrect';
                              
                              let borderColor = '#EF4444';
                              let labelText = '❌ 틀림';
                              let labelColor = '#FCA5A5';
                              let bgColor = '#1E293B';
                              let textColor = '#FFFFFF';

                              if (isSelf) {
                                if (isCorrect) {
                                  borderColor = '#3B82F6';
                                  labelText = '⭕ 해결';
                                  labelColor = '#93C5FD';
                                  bgColor = 'rgba(59, 130, 246, 0.18)';
                                } else {
                                  borderColor = '#0284C7';
                                  labelText = prob.workbook ? prob.workbook : '📖 자율';
                                  labelColor = '#7DD3FC';
                                  bgColor = 'rgba(2, 132, 199, 0.16)';
                                }
                              } else if (isCorrect) {
                                const wasIncorrect = (prob.wrongCount > 0) || Boolean(prob.hasBeenIncorrect);
                                if (wasIncorrect) {
                                  borderColor = '#F59E0B';
                                  labelText = '⭕ 틀림후 맞춤';
                                  labelColor = '#FDE68A';
                                  bgColor = 'rgba(245, 158, 11, 0.18)';
                                } else {
                                  borderColor = '#3B82F6';
                                  labelText = '⭕ 맞음';
                                  labelColor = '#93C5FD';
                                  bgColor = 'rgba(59, 130, 246, 0.18)';
                                }
                              } else if (isIndeterminate) {
                                borderColor = '#10B981';
                                labelText = '🔺 확인';
                                labelColor = '#6EE7B7';
                                bgColor = 'rgba(16, 185, 129, 0.16)';
                              } else if (prob.isBookmarked && !isIncorrect) {
                                borderColor = '#3B82F6';
                                labelText = '⭐️ 보관';
                                labelColor = '#93C5FD';
                                bgColor = 'rgba(37, 99, 235, 0.22)';
                              } else if (isIncorrect) {
                                borderColor = '#EF4444';
                                labelText = '❌ 틀림';
                                labelColor = '#FCA5A5';
                                bgColor = 'rgba(239, 68, 68, 0.15)';
                              }

                              return (
                                <button
                                  key={pIdx}
                                  onClick={() => {
                                    if (isSelf) {
                                      setSelectedSelfStudyProblem(prob);
                                      setEditMemoText(prob.memo || '');
                                      setIsEditingMemo(false);
                                    } else {
                                      navigate(`/upload/${prob.hwId}/${prob.groupId}/${prob.problemNumber}`);
                                    }
                                  }}
                                  style={{
                                    aspectRatio: '1',
                                    backgroundColor: bgColor,
                                    border: `2px solid ${borderColor}`,
                                    borderRadius: '12px',
                                    color: textColor,
                                    fontSize: '18px',
                                    fontWeight: 'bold',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    justifyContent: 'center',
                                    alignItems: 'center',
                                    cursor: 'pointer',
                                    position: 'relative',
                                    boxShadow: `0 2px 8px ${borderColor}33`,
                                    transition: 'transform 0.15s ease'
                                  }}
                                  onMouseOver={(e) => e.currentTarget.style.transform = 'scale(1.05)'}
                                  onMouseOut={(e) => e.currentTarget.style.transform = 'scale(1)'}
                                >
                                  {isSelf ? (
                                    <span style={{ position: 'absolute', top: '3px', left: '5px', fontSize: '11px' }}>📖</span>
                                  ) : prob.isBookmarked ? (
                                    <span style={{ position: 'absolute', top: '3px', left: '5px', fontSize: '11px', color: '#60A5FA' }}>⭐️</span>
                                  ) : null}
                                  <span style={{ fontSize: (prob.customDisplayNumber && String(prob.customDisplayNumber).length > 4) ? '13px' : '18px' }}>
                                    {prob.customDisplayNumber || prob.problemNumber}
                                  </span>
                                  <span style={{ fontSize: '10px', marginTop: '2px', fontWeight: 'bold', color: labelColor }}>
                                    {labelText}
                                  </span>
                                  {(prob.wrongCount > 0 || prob.attempts > 1) && (
                                    <div style={{ 
                                      position: 'absolute', bottom: '3px', right: '5px', 
                                      fontSize: '10px', color: labelColor, fontWeight: 'bold' 
                                    }}>
                                      {prob.wrongCount > 0 ? `오답 ${prob.wrongCount}회` : `${prob.attempts}회차`}
                                    </div>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div style={{ color: '#888', textAlign: 'center', marginTop: '50px' }}>
                {incorrectViewMode === 'current' 
                  ? '🎉 현재 미해결된 오답이 없습니다!' 
                  : (incorrectViewMode === 'bookmark' 
                      ? '⭐️ 보관된 숙제 문제가 없습니다.' 
                      : (incorrectViewMode === 'selfStudy'
                          ? (selfStudyWorkbookSummary.length > 0
                              ? '🎉 수집된 문제집 문항 중 미해결 오답이 없습니다! (위 현황판에서 맞은 문제도 펼쳐볼 수 있습니다)'
                              : '📖 등록된 숙제 외 자율학습 문제가 없습니다. 위 [➕ 숙제 외 문제 등록] 또는 [📚 문제집 일괄 수집] 버튼을 눌러 문제를 수집해보세요!')
                          : '기록된 문제가 없습니다.'))}
              </div>
            )}
          </div>
        ) : activeTab === 'test' ? (
          // --- 테스트 관리 탭 ---
          filteredData.length === 0 ? (
            <div style={{ color: '#888', textAlign: 'center', marginTop: '50px' }}>
              등록된 테스트 기록이 없습니다.
            </div>
          ) : (
            filteredData.map((section, index) => (
              <div key={index}>
                <div className="date-section">
                  <h2 className="date-title">{section.date}</h2>
                </div>
                
                <div className="hw-card-grid">
                {section.homeworks.map(test => {
                  if (test.type === 'test') {
                    return (
                      <div 
                        key={test.id} 
                        className="homework-card" 
                        onClick={() => {
                          if (isAdmin) openEditTestModal(test);
                        }}
                        style={{ 
                          borderLeft: '4px solid #4CAF50', 
                          padding: '12px 16px', 
                          cursor: isAdmin ? 'pointer' : 'default',
                          minHeight: 'unset' 
                        }}
                      >
                        <div className="card-header" style={{ marginBottom: 0 }}>
                          <div className="sender-receiver">
                            <div className="profile-container" style={{ width: '32px', height: '32px' }}>
                              <div className="profile-pic" style={{ backgroundColor: '#1E293B', border: '1px solid #3B82F6', color: '#FFFFFF', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '14px', fontWeight: 'bold' }}>
                                {test.studentName.charAt(0)}
                              </div>
                            </div>
                            <div className="names">
                              <span style={{ fontSize: '15px', color: '#fff' }}>{test.studentName}</span>
                              <span style={{ fontSize: '13px', color: '#888', display: 'block', marginTop: '2px' }}>{test.title}</span>
                            </div>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                            <div style={{ fontSize: '20px', fontWeight: 'bold', color: '#4CAF50' }}>
                              {test.score}점
                            </div>
                            {isAdmin && (
                              <button 
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (window.confirm(`'${test.title}' 테스트 기록을 삭제하시겠습니까?`)) {
                                    deleteHomework(test.id);
                                  }
                                }}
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
                        <div className="card-content" style={{ marginTop: '12px' }}>
                          <div style={{ 
                            padding: '12px', 
                            backgroundColor: '#1A1B23', 
                            borderRadius: '8px', 
                            color: test.comment ? '#ccc' : '#555', 
                            fontSize: '13px',
                            whiteSpace: 'pre-wrap' 
                          }}>
                            {test.comment ? test.comment : "클릭하여 시험문제 틀린 것 분석 및 코멘트를 남겨주세요."}
                          </div>
                        </div>
                      </div>
                    );
                  } else {
                    return (
                      <div 
                        key={test.id} 
                        className="homework-card" 
                        onClick={() => navigate(`/detail/${test.id}`)}
                      >
                        <div className="card-header">
                          <div className="sender-receiver">
                            <div className="profile-container">
                              <div className="profile-pic" style={{ backgroundColor: '#1E293B', border: '1.5px solid #3B82F6', color: '#FFFFFF', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '18px', fontWeight: 'bold' }}>
                                {test.studentName.charAt(0)}
                              </div>
                              <div className="red-dot"></div>
                            </div>
                            <div className="names">
                              <span style={{ fontSize: '16px', color: '#fff', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                {test.studentName}
                                <span style={{ backgroundColor: '#E91E63', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontSize: '11px', fontWeight: 'bold' }}>
                                  ⏱️ 온라인 시험 {test.timeLimit && `(${test.timeLimit}분)`}
                                </span>
                              </span>
                              <span style={{ fontSize: '14px', color: '#888', display: 'block', marginTop: '2px' }}>{test.title}</span>
                            </div>
                          </div>
                          <StatusIndicator hw={test} />
                        </div>
                        
                        <div className="card-content">
                          <p className="hw-desc">{test.description}</p>
                        </div>
                      </div>
                    );
                  }
                })}
                </div>
              </div>
            ))
          )
        ) : activeTab === 'statistics' ? (
          // --- 성적 통계 탭 (상단 수학 역량 성장 맵 + 한 줄 4열 요약 바 + 정오답 현황표) ---
          filteredData.length === 0 ? (
            <div style={{ padding: '0 12px' }}>
              <MathGrowthMap
                currentUser={currentUser}
                isAdmin={isAdmin}
                stats={{ totalCorrect: 0, totalIncorrect: 0, totalUnsolved: 0, accuracy: 0 }}
              />
              <div style={{ color: '#888', textAlign: 'center', marginTop: '36px' }}>
                등록된 성적 기록이 없습니다.
              </div>
            </div>
          ) : (
            <div style={{ padding: '0 12px' }}>
              {/* 최상단: 가로형 수학 역량 성장 맵 + 바로 아래 한 줄 컴팩트 요약 바 */}
              {(() => {
                let totalCorrect = 0;
                let totalIncorrect = 0;
                let totalUnsolved = 0;
                let totalSubmitted = 0;

                filteredData.forEach(section => {
                  section.homeworks.forEach(hw => {
                    const sub = hw.submittedProblems || [];
                    const hwCorrect = sub.filter(p => p.status === 'correct').length;
                    const hwIncorrect = sub.filter(p => p.status === 'incorrect').length;
                    const hwExempt = sub.filter(p => p.status === 'exempt').length;
                    const hwActualSub = sub.filter(p => p.status !== 'exempt' && p.status !== 'unsubmitted').length;
                    totalCorrect += hwCorrect;
                    totalIncorrect += hwIncorrect;
                    totalSubmitted += sub.filter(p => p.status === 'submitted').length;
                    if (hw.problemGroups) {
                      const hwTotal = hw.problemGroups.reduce((sum, g) => sum + (g.problems ? g.problems.length : 0), 0);
                      if (hwCorrect + hwIncorrect > 0) {
                        totalUnsolved += Math.max(0, hwTotal - hwExempt - hwActualSub);
                      }
                    }
                  });
                });

                const gradedTotal = totalCorrect + totalIncorrect + totalUnsolved;
                const accuracy = gradedTotal > 0 ? Math.round((totalCorrect / gradedTotal) * 100) : 0;

                return (
                  <>
                    <MathGrowthMap
                      currentUser={currentUser}
                      isAdmin={isAdmin}
                      stats={{ totalCorrect, totalIncorrect, totalUnsolved, accuracy }}
                    />
                    <div style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                      gap: '6px',
                      marginBottom: '14px'
                    }}>
                      <div style={{
                        backgroundColor: '#1E2028',
                        border: '1px solid rgba(76, 175, 80, 0.3)',
                        borderRadius: '10px',
                        padding: '7px 4px',
                        textAlign: 'center',
                        whiteSpace: 'nowrap'
                      }}>
                        <div style={{ fontSize: '10px', color: '#81C784', marginBottom: '2px', fontWeight: 'bold' }}>⭕ 맞음</div>
                        <div style={{ fontSize: '15px', fontWeight: 'bold', color: '#4CAF50' }}>{totalCorrect}<span style={{ fontSize: '10px', fontWeight: 'normal', color: '#888' }}>개</span></div>
                      </div>
                      <div style={{
                        backgroundColor: '#1E2028',
                        border: '1px solid rgba(244, 67, 54, 0.3)',
                        borderRadius: '10px',
                        padding: '7px 4px',
                        textAlign: 'center',
                        whiteSpace: 'nowrap'
                      }}>
                        <div style={{ fontSize: '10px', color: '#E57373', marginBottom: '2px', fontWeight: 'bold' }}>❌ 틀림</div>
                        <div style={{ fontSize: '15px', fontWeight: 'bold', color: '#EF5350' }}>{totalIncorrect}<span style={{ fontSize: '10px', fontWeight: 'normal', color: '#888' }}>개</span></div>
                      </div>
                      <div style={{
                        backgroundColor: '#1E2028',
                        border: '1px solid rgba(245, 158, 11, 0.35)',
                        borderRadius: '10px',
                        padding: '7px 4px',
                        textAlign: 'center',
                        whiteSpace: 'nowrap'
                      }}>
                        <div style={{ fontSize: '10px', color: '#FBBF24', marginBottom: '2px', fontWeight: 'bold' }}>⬜ 미풀이</div>
                        <div style={{ fontSize: '15px', fontWeight: 'bold', color: '#F59E0B' }}>{totalUnsolved}<span style={{ fontSize: '10px', fontWeight: 'normal', color: '#888' }}>개</span></div>
                      </div>
                      <div style={{
                        backgroundColor: '#1E2028',
                        border: '1px solid rgba(255, 215, 0, 0.35)',
                        borderRadius: '10px',
                        padding: '7px 4px',
                        textAlign: 'center',
                        whiteSpace: 'nowrap'
                      }}>
                        <div style={{ fontSize: '10px', color: '#FFD700', marginBottom: '2px', fontWeight: 'bold' }}>🎯 정답률</div>
                        <div style={{ fontSize: '15px', fontWeight: 'bold', color: '#FFD700' }}>{gradedTotal > 0 ? `${accuracy}%` : (totalSubmitted > 0 ? '대기' : '미응시')}</div>
                      </div>
                    </div>
                  </>
                );
              })()}

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                <h2 style={{ fontSize: '16px', color: '#FFD700', margin: 0, display: 'flex', alignItems: 'center', gap: '6px' }}>
                  📊 성적 및 정오답 현황표
                </h2>
              </div>

              {/* 1행 3열 (3셀) 메인 테이블 */}
              <div style={{ backgroundColor: '#1A1B23', borderRadius: '12px', border: '1px solid #333', overflow: 'hidden' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13.5px', color: '#ddd', textAlign: 'left', tableLayout: 'fixed' }}>
                  <thead>
                    <tr style={{ backgroundColor: '#252631', borderBottom: '2px solid #3b4252' }}>
                      <th style={{ padding: '12px 10px', fontWeight: 'bold', width: '42%', color: '#FFD700' }}>이름</th>
                      <th style={{ padding: '12px 6px', fontWeight: 'bold', width: '25%', textAlign: 'center', color: '#90CAF9' }}>날짜</th>
                      <th style={{ padding: '12px 10px', fontWeight: 'bold', width: '33%', textAlign: 'center', color: '#A5D6A7' }}>맞은것 / 틀린것</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredData.map(section => 
                      section.homeworks.map(test => {
                        const rawTotal = test.problemGroups ? test.problemGroups.reduce((sum, group) => sum + (group.problems ? group.problems.length : 0), 0) : 0;
                        const subList = test.submittedProblems || [];
                        const correctCount = subList.filter(p => p.status === 'correct').length;
                        const incorrectCount = subList.filter(p => p.status === 'incorrect').length;
                        const submittedCount = subList.filter(p => p.status === 'submitted').length;
                        const hasGrading = correctCount > 0 || incorrectCount > 0;
                        
                        return (
                          <tr key={test.id} style={{ borderBottom: '1px solid #2A2C38' }}>
                            {/* 1열: 이름 (학생 이름 + 과제명 + AI 버튼) */}
                            <td style={{ padding: '12px 10px', verticalAlign: 'middle' }}>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                  <span style={{ fontWeight: 'bold', fontSize: '14px', color: '#fff' }}>
                                    {test.studentName}
                                  </span>
                                  <button 
                                    onClick={() => handleAiAnalyzeStudentOpen(test.studentName)}
                                    title="AI 성적 분석"
                                    style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '14px', padding: 0, lineHeight: 1 }}
                                  >
                                    🤖
                                  </button>
                                  {isAdmin && (
                                    <span style={{ display: 'inline-flex', gap: '4px', marginLeft: 'auto' }}>
                                      {test.type === 'test' && (
                                        <button
                                          onClick={() => {
                                            setEditTestStudent(test.studentName);
                                            setEditTestTitle(test.title);
                                            setEditTestScore(test.score || '');
                                            setEditTestComment(test.comment || '');
                                            setEditTestId(test.id);
                                            setIsEditTestModalOpen(true);
                                          }}
                                          style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '12px', padding: '0 2px' }}
                                          title="수정"
                                        >
                                          ✏️
                                        </button>
                                      )}
                                      <button
                                        onClick={() => {
                                          if (window.confirm(`${test.studentName} 학생의 [${test.title}] 기록을 정말 삭제하시겠습니까?`)) {
                                            deleteHomework(test.id);
                                          }
                                        }}
                                        style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '12px', padding: '0 2px' }}
                                        title="삭제"
                                      >
                                        🗑️
                                      </button>
                                    </span>
                                  )}
                                </div>
                                <div 
                                  onClick={() => navigate(`/detail/${test.id}`)}
                                  style={{ 
                                    fontSize: '11.5px', 
                                    color: '#9E9E9E', 
                                    cursor: 'pointer', 
                                    overflow: 'hidden', 
                                    textOverflow: 'ellipsis', 
                                    whiteSpace: 'nowrap'
                                  }}
                                  title={test.title}
                                >
                                  {test.title}
                                </div>
                              </div>
                            </td>

                            {/* 2열: 날짜 */}
                            <td style={{ padding: '12px 6px', textAlign: 'center', verticalAlign: 'middle', whiteSpace: 'nowrap' }}>
                              <span style={{ 
                                display: 'inline-block',
                                backgroundColor: '#212430', 
                                color: '#B0BEC5', 
                                padding: '3px 6px', 
                                borderRadius: '6px', 
                                fontSize: '11.5px',
                                border: '1px solid #333'
                              }}>
                                {section.date ? section.date.replace('까지', '').trim() : '-'}
                              </span>
                            </td>

                            {/* 3열: 맞은 것 / 틀린 것 개수 */}
                            <td style={{ padding: '12px 10px', textAlign: 'center', verticalAlign: 'middle' }}>
                              {test.type === 'test' ? (
                                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '2px' }}>
                                  <span style={{ 
                                    backgroundColor: 'rgba(76, 175, 80, 0.15)', 
                                    color: '#4CAF50', 
                                    border: '1px solid rgba(76, 175, 80, 0.4)', 
                                    padding: '2px 8px', 
                                    borderRadius: '10px', 
                                    fontSize: '12px', 
                                    fontWeight: 'bold' 
                                  }}>
                                    🏆 {test.score ? `${test.score}점` : '미입력'}
                                  </span>
                                  {test.comment && (
                                    <span style={{ fontSize: '10.5px', color: '#888', maxWidth: '100px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                      {test.comment}
                                    </span>
                                  )}
                                </div>
                              ) : hasGrading ? (
                                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3px' }}>
                                  <div style={{ display: 'flex', justifyContent: 'center', gap: '4px', flexWrap: 'wrap' }}>
                                    <span style={{ 
                                      backgroundColor: 'rgba(76, 175, 80, 0.15)', 
                                      color: '#4CAF50', 
                                      border: '1px solid rgba(76, 175, 80, 0.4)', 
                                      padding: '2px 6px', 
                                      borderRadius: '8px', 
                                      fontSize: '11.5px', 
                                      fontWeight: 'bold',
                                      whiteSpace: 'nowrap'
                                    }}>
                                      ⭕ 맞음 {correctCount}개
                                    </span>
                                    <span style={{ 
                                      backgroundColor: 'rgba(244, 67, 54, 0.15)', 
                                      color: '#EF5350', 
                                      border: '1px solid rgba(244, 67, 54, 0.4)', 
                                      padding: '2px 6px', 
                                      borderRadius: '8px', 
                                      fontSize: '11.5px', 
                                      fontWeight: 'bold',
                                      whiteSpace: 'nowrap'
                                    }}>
                                      ❌ 틀림 {incorrectCount}개
                                    </span>
                                    {(() => {
                                      const exemptCnt = (test.submittedProblems || []).filter(p => p.status === 'exempt').length;
                                      const actualSubCnt = (test.submittedProblems || []).filter(p => p.status !== 'exempt' && p.status !== 'unsubmitted').length;
                                      const unsolvedCnt = Math.max(0, rawTotal - exemptCnt - actualSubCnt);
                                      return unsolvedCnt > 0 ? (
                                        <span style={{
                                          backgroundColor: 'rgba(245, 158, 11, 0.15)',
                                          color: '#FBBF24',
                                          border: '1px solid rgba(245, 158, 11, 0.4)',
                                          padding: '2px 6px',
                                          borderRadius: '8px',
                                          fontSize: '11.5px',
                                          fontWeight: 'bold',
                                          whiteSpace: 'nowrap'
                                        }}>
                                          ⬜ 미풀이 {unsolvedCnt}개
                                        </span>
                                      ) : null;
                                    })()}
                                  </div>
                                  {rawTotal > 0 && (
                                    <span style={{ fontSize: '10.5px', color: '#78909C' }}>
                                      (채점 {correctCount + incorrectCount}/{rawTotal}문항)
                                    </span>
                                  )}
                                </div>
                              ) : submittedCount > 0 ? (
                                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '2px' }}>
                                  <span style={{ 
                                    backgroundColor: 'rgba(33, 150, 243, 0.15)', 
                                    color: '#42A5F5', 
                                    border: '1px solid rgba(33, 150, 243, 0.4)', 
                                    padding: '2px 8px', 
                                    borderRadius: '10px', 
                                    fontSize: '11.5px', 
                                    fontWeight: 'bold',
                                    whiteSpace: 'nowrap'
                                  }}>
                                    📝 채점 대기 ({submittedCount}개)
                                  </span>
                                  <span style={{ fontSize: '10px', color: '#78909C' }}>풀이 제출 완료</span>
                                </div>
                              ) : (
                                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '2px' }}>
                                  <span style={{ 
                                    backgroundColor: 'rgba(158, 158, 158, 0.1)', 
                                    color: '#9E9E9E', 
                                    border: '1px solid rgba(158, 158, 158, 0.25)', 
                                    padding: '2px 8px', 
                                    borderRadius: '10px', 
                                    fontSize: '11.5px',
                                    whiteSpace: 'nowrap'
                                  }}>
                                    ⏳ 미제출 {rawTotal > 0 ? `(${rawTotal}문항)` : ''}
                                  </span>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )
        ) : activeTab === 'schedule' ? (
          // --- 과외용 학생별 주차별 진도표 탭 ---
          <div>
            {/* Student Selector if Admin */}
            {isAdmin && allStudentNames.length > 0 && (
              <div style={{ display: 'flex', gap: '8px', overflowX: 'auto', paddingBottom: '8px', marginBottom: '16px' }}>
                {allStudentNames.map(name => {
                  const isSelected = activeScheduleStudent === name;
                  return (
                    <button
                      key={name}
                      onClick={() => setSelectedScheduleStudent(name)}
                      style={{
                        padding: '6px 14px',
                        borderRadius: '20px',
                        border: isSelected ? '1.5px solid #FFD700' : '1px solid #444',
                        backgroundColor: isSelected ? '#333' : '#1A1B23',
                        color: isSelected ? '#FFD700' : '#888',
                        fontWeight: 'bold',
                        fontSize: '13px',
                        cursor: 'pointer',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      👤 {name} 학생
                    </button>
                  );
                })}
              </div>
            )}

            {/* Header Title */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
              <div>
                <h2 style={{ color: '#FFD700', fontSize: '18px', margin: '0 0 6px 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  {activeScheduleStudent ? `📋 ${activeScheduleStudent} 학생의 주차별 진도표` : '📋 등록된 학생이 없습니다'}
                </h2>
                <p style={{ color: '#888', fontSize: '13px', margin: 0 }}>
                  {activeScheduleStudent ? '현재 나가고 있는 주차별 진도 현황입니다.' : '관리자 대시보드에서 새 학생을 등록하면 주차별 진도를 관리할 수 있습니다.'}
                </p>
              </div>

              {isAdmin && (
                <button
                  type="button"
                  onClick={openAddScheduleModal}
                  style={{
                    backgroundColor: '#FFD700',
                    color: '#000',
                    fontWeight: 'bold',
                    padding: '8px 14px',
                    borderRadius: '8px',
                    border: 'none',
                    cursor: 'pointer',
                    fontSize: '13px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px'
                  }}
                >
                  ➕ 진도 등록
                </button>
              )}
            </div>

            {/* Filter chips */}
            <div style={{ display: 'flex', gap: '8px', marginBottom: '20px', overflowX: 'auto', paddingBottom: '4px' }}>
              <button
                type="button"
                onClick={() => setScheduleFilter('all')}
                style={{
                  padding: '7px 12px',
                  borderRadius: '20px',
                  border: scheduleFilter === 'all' ? '1.5px solid #FFD700' : '1px solid #333',
                  backgroundColor: scheduleFilter === 'all' ? '#333' : '#1A1B23',
                  color: scheduleFilter === 'all' ? '#FFD700' : '#888',
                  fontSize: '12px',
                  fontWeight: 'bold',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap'
                }}
              >
                전체 주차 ({filteredSchedules.length})
              </button>

              <button
                type="button"
                onClick={() => setScheduleFilter('current')}
                style={{
                  padding: '7px 12px',
                  borderRadius: '20px',
                  border: scheduleFilter === 'current' ? '1.5px solid #FFD700' : '1px solid #333',
                  backgroundColor: scheduleFilter === 'current' ? '#3A3215' : '#1A1B23',
                  color: scheduleFilter === 'current' ? '#FFD700' : '#888',
                  fontSize: '12px',
                  fontWeight: 'bold',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap'
                }}
              >
                🔥 이번 주 진도
              </button>

              <button
                type="button"
                onClick={() => setScheduleFilter('completed')}
                style={{
                  padding: '7px 12px',
                  borderRadius: '20px',
                  border: scheduleFilter === 'completed' ? '1.5px solid #4CAF50' : '1px solid #333',
                  backgroundColor: scheduleFilter === 'completed' ? '#1A3320' : '#1A1B23',
                  color: scheduleFilter === 'completed' ? '#A5D6A7' : '#888',
                  fontSize: '12px',
                  fontWeight: 'bold',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap'
                }}
              >
                ✅ 완료
              </button>

              <button
                type="button"
                onClick={() => setScheduleFilter('upcoming')}
                style={{
                  padding: '7px 12px',
                  borderRadius: '20px',
                  border: scheduleFilter === 'upcoming' ? '1.5px solid #64B5F6' : '1px solid #333',
                  backgroundColor: scheduleFilter === 'upcoming' ? '#142742' : '#1A1B23',
                  color: scheduleFilter === 'upcoming' ? '#90CAF9' : '#888',
                  fontSize: '12px',
                  fontWeight: 'bold',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap'
                }}
              >
                ⏳ 예정
              </button>
            </div>

            {/* Subject-based Schedule Containers (과목 하나에 그안에 주차별 예상 단원) */}
            {Object.keys(schedulesBySubject).length === 0 ? (
              <div style={{ color: '#888', textAlign: 'center', marginTop: '50px' }}>
                등록된 진도 계획이 없습니다.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', marginBottom: '40px' }}>
                {Object.entries(schedulesBySubject).map(([subjName, subjItems]) => {
                  const currentItem = subjItems.find(s => s.status === 'current');

                  return (
                    <div
                      key={subjName}
                      className="homework-card"
                      style={{
                        backgroundColor: '#181A22',
                        border: '1.5px solid #2D303E',
                        borderRadius: '16px',
                        padding: '16px 18px',
                        marginBottom: 0,
                        boxShadow: '0 4px 16px rgba(0,0,0,0.35)'
                      }}
                    >
                      {/* 과목 헤더 */}
                      <div style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        paddingBottom: '12px',
                        borderBottom: '1px solid #282A36',
                        marginBottom: '12px',
                        flexWrap: 'wrap',
                        gap: '8px'
                      }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ fontSize: '18px' }}>📘</span>
                          <h3 style={{ color: '#FFD700', fontSize: '16px', margin: 0, fontWeight: 'bold' }}>
                            {subjName}
                          </h3>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          {currentItem && (
                            <span style={{
                              backgroundColor: '#3A3215',
                              color: '#FFD700',
                              border: '1px solid #FFD700',
                              fontSize: '11px',
                              fontWeight: 'bold',
                              padding: '2px 8px',
                              borderRadius: '10px'
                            }}>
                              🔥 이번 주: {currentItem.week}
                            </span>
                          )}
                          <span style={{
                            backgroundColor: '#222533',
                            color: '#90CAF9',
                            fontSize: '11px',
                            fontWeight: 'bold',
                            padding: '2px 8px',
                            borderRadius: '10px'
                          }}>
                            총 {subjItems.length}주차 진도
                          </span>
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => openAddScheduleModal(subjName)}
                              style={{
                                backgroundColor: '#252838',
                                color: '#FFD700',
                                border: '1px solid #FFD700',
                                borderRadius: '8px',
                                padding: '2px 8px',
                                fontSize: '11px',
                                fontWeight: 'bold',
                                cursor: 'pointer'
                              }}
                            >
                              ➕ 주차 추가
                            </button>
                          )}
                        </div>
                      </div>

                      {/* 과목 내부: 주차별 예상 진도 단원 목록 */}
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        {subjItems.map(s => {
                          const isCurrent = s.status === 'current';
                          const isCompleted = s.status === 'completed';
                          const statusBg = isCurrent ? '#3A3215' : (isCompleted ? '#1A3320' : '#222533');
                          const statusCol = isCurrent ? '#FFD700' : (isCompleted ? '#A5D6A7' : '#888');
                          const statusBorder = isCurrent ? '#FFD700' : (isCompleted ? '#4CAF50' : '#333');
                          const statusText = isCurrent ? '🔥 이번 주' : (isCompleted ? '✅ 완료' : '⏳ 예정');

                          return (
                            <div
                              key={s.id}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                padding: '10px 14px',
                                backgroundColor: isCurrent ? '#232532' : '#1C1D26',
                                borderRadius: '10px',
                                borderLeft: isCurrent ? '4px solid #FFD700' : (isCompleted ? '4px solid #4CAF50' : '4px solid #444'),
                                border: `1px solid ${isCurrent ? 'rgba(255, 215, 0, 0.35)' : '#282A36'}`,
                                gap: '10px',
                                flexWrap: 'wrap'
                              }}
                            >
                              {/* 좌측: 주차 + 기간 */}
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: '110px' }}>
                                <span style={{
                                  backgroundColor: isCurrent ? '#FFD700' : '#2A2C3A',
                                  color: isCurrent ? '#000' : '#FFD700',
                                  fontWeight: 'bold',
                                  fontSize: '11.5px',
                                  padding: '2px 7px',
                                  borderRadius: '6px',
                                  whiteSpace: 'nowrap'
                                }}>
                                  {s.week}
                                </span>
                                {s.period && (
                                  <span style={{ color: '#888', fontSize: '11px', whiteSpace: 'nowrap' }}>
                                    {s.period}
                                  </span>
                                )}
                              </div>

                              {/* 중앙: 예상 단원 */}
                              <div style={{ flex: 1, minWidth: '160px' }}>
                                <div style={{
                                  color: isCurrent ? '#ffffff' : '#e0e0e0',
                                  fontWeight: 'bold',
                                  fontSize: '13px',
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '6px'
                                }}>
                                  <span style={{ color: isCurrent ? '#FFD700' : '#888', fontSize: '11px' }}>📖</span>
                                  <span>{s.chapter || s.topic}</span>
                                </div>
                                {s.topic && s.topic !== s.chapter && !s.topic.startsWith('1회차') && (
                                  <div style={{ color: '#888', fontSize: '11px', marginTop: '2px', paddingLeft: '18px' }}>
                                    {s.topic}
                                  </div>
                                )}
                              </div>

                              {/* 우측: 상태 + 관리자 버튼 */}
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <span style={{
                                  backgroundColor: statusBg,
                                  color: statusCol,
                                  border: `1px solid ${statusBorder}`,
                                  padding: '2px 7px',
                                  borderRadius: '8px',
                                  fontSize: '10.5px',
                                  fontWeight: 'bold',
                                  whiteSpace: 'nowrap'
                                }}>
                                  {statusText}
                                </span>

                                {isAdmin && (
                                  <div style={{ display: 'flex', gap: '4px' }}>
                                    <button
                                      type="button"
                                      onClick={() => openEditScheduleModal(s)}
                                      style={{ background: 'none', border: '1px solid #4CAF50', color: '#81C784', borderRadius: '4px', padding: '1px 5px', fontSize: '10px', cursor: 'pointer' }}
                                    >
                                      ✏️
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (window.confirm(`'${s.week}' 진도를 삭제하시겠습니까?`)) {
                                          deleteSchedule(s.id);
                                        }
                                      }}
                                      style={{ background: 'none', border: '1px solid #E53935', color: '#EF9A9A', borderRadius: '4px', padding: '1px 5px', fontSize: '10px', cursor: 'pointer' }}
                                    >
                                      🗑️
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : activeTab === 'school' ? (
          // --- 🏫 학교 제공 자료실 탭 ---
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '16px', flexWrap: 'wrap', gap: '12px' }}>
              <div>
                <h2 style={{ color: '#FFD700', fontSize: '18px', margin: '0 0 6px 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  🏫 학교 자료 · 💎 맞춤 정리·변형
                </h2>
                <p style={{ color: '#94A3B8', fontSize: '13px', margin: 0 }}>
                  학교 프린트·부교재와 학생별 단원 핵심정리·고난도·복습 변형 맞춤 자료를 수식·그래프 뷰어로 바로 열람할 수 있습니다.
                </p>
              </div>

              {(isAdmin || schoolCategoryFilter !== '💎 맞춤 정리·변형') && (
              <button
                type="button"
                onClick={() => {
                  setSchoolTitle('');
                  setSchoolSubject('공통수학1');
                  setSchoolCategory(isAdmin && schoolCategoryFilter === '💎 맞춤 정리·변형' ? '💎 맞춤 정리·변형' : '📄 프린트/유인물');
                  setSchoolImage(null);
                  setSchoolMemo('');
                  setIsSchoolModalOpen(true);
                }}
                style={{
                  padding: '9px 16px',
                  borderRadius: '10px',
                  border: '1px solid #F59E0B',
                  backgroundColor: '#D97706',
                  color: '#FFFFFF',
                  fontWeight: 'bold',
                  fontSize: '13.5px',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  boxShadow: '0 2px 10px rgba(217, 119, 6, 0.4)',
                  whiteSpace: 'nowrap'
                }}
              >
                <span>{isAdmin && schoolCategoryFilter === '💎 맞춤 정리·변형' ? '➕ 맞춤 정리·변형 등록' : '➕ 학교 자료 등록'}</span>
              </button>
              )}
            </div>

            {/* Search + Category & Subject Tabs (수학자료와 동일한 2단 구조) */}
            {(() => {
              const schoolSubjects = ['전체', ...Array.from(new Set(
                filteredSchoolMaterials.map(m => (m.subject || '').trim()).filter(Boolean)
              ))];
              const q = schoolSearch.trim().toLowerCase();
              const visibleSchoolRows = filteredSchoolMaterials.filter(item => {
                if (schoolSubjectFilter !== '전체' && (item.subject || '').trim() !== schoolSubjectFilter) return false;
                if (!q) return true;
                return (
                  (item.title || '').toLowerCase().includes(q) ||
                  (item.subject || '').toLowerCase().includes(q) ||
                  (item.category || '').toLowerCase().includes(q) ||
                  (item.studentName || '').toLowerCase().includes(q) ||
                  (item.memo || '').toLowerCase().includes(q)
                );
              });

              return (
                <>
                  {/* 1단: 과목 탭 + 검색창 */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '10px' }}>
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                      {schoolSubjects.map(subj => {
                        const active = schoolSubjectFilter === subj;
                        return (
                          <button
                            key={subj}
                            type="button"
                            onClick={() => setSchoolSubjectFilter(subj)}
                            style={{
                              padding: '6px 12px',
                              borderRadius: '8px',
                              border: active ? '1.5px solid #3B82F6' : '1px solid #2D3548',
                              backgroundColor: active ? '#1D4ED8' : '#181E2C',
                              color: active ? '#FFFFFF' : '#94A3B8',
                              fontWeight: active ? '700' : '600',
                              fontSize: '12.5px',
                              cursor: 'pointer',
                              whiteSpace: 'nowrap'
                            }}
                          >
                            {subj}
                          </button>
                        );
                      })}
                    </div>
                    <input
                      type="text"
                      value={schoolSearch}
                      onChange={e => setSchoolSearch(e.target.value)}
                      placeholder="🔍 자료명, 과목, 학생명 검색..."
                      style={{
                        padding: '7px 12px',
                        borderRadius: '8px',
                        border: '1px solid #334155',
                        backgroundColor: '#0F172A',
                        color: '#F8FAFC',
                        fontSize: '12.5px',
                        minWidth: '200px',
                        outline: 'none'
                      }}
                    />
                  </div>

                  {/* 2단: 구분 필터 */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '14px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '12px', color: '#64748B', marginRight: '2px' }}>구분:</span>
                    {['전체', '📄 프린트/유인물', '📚 부교재', '💎 맞춤 정리·변형', '📝 기출/예상'].map(cat => {
                      const isSelected = schoolCategoryFilter === cat;
                      const isCustomCat = cat === '💎 맞춤 정리·변형';
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setSchoolCategoryFilter(cat)}
                          style={{
                            padding: '5px 11px',
                            borderRadius: '8px',
                            border: isSelected
                              ? (isCustomCat ? '1.5px solid #A78BFA' : '1.5px solid #FFD700')
                              : (isCustomCat ? '1px solid rgba(139,92,246,0.45)' : '1px solid #2D3548'),
                            backgroundColor: isSelected
                              ? (isCustomCat ? '#2E1F4F' : '#2E2814')
                              : '#151B28',
                            color: isSelected
                              ? (isCustomCat ? '#DDD6FE' : '#FFD700')
                              : (isCustomCat ? '#C4B5FD' : '#94A3B8'),
                            fontWeight: 'bold',
                            fontSize: '12px',
                            cursor: 'pointer',
                            whiteSpace: 'nowrap'
                          }}
                        >
                          {cat}
                        </button>
                      );
                    })}
                  </div>

                  {/* School Materials 1-line Board List (수학자료 동일 구조) */}
                  {visibleSchoolRows.length === 0 ? (
                    <div style={{
                      textAlign: 'center',
                      padding: '44px 20px',
                      backgroundColor: '#151B28',
                      borderRadius: '14px',
                      border: '1.5px dashed #334155',
                      marginTop: '8px'
                    }}>
                      <div style={{ fontSize: '34px', marginBottom: '10px' }}>
                        {schoolCategoryFilter === '💎 맞춤 정리·변형' ? '💎' : '🏫'}
                      </div>
                      <h3 style={{ color: '#E5E7EB', fontSize: '15px', margin: '0 0 6px 0' }}>
                        {schoolCategoryFilter === '💎 맞춤 정리·변형'
                          ? '등록된 맞춤 정리·변형 자료가 없습니다'
                          : '조건에 맞는 학교 자료가 없습니다'}
                      </h3>
                      <p style={{ color: '#9CA3AF', fontSize: '12.5px', margin: '0 0 16px 0' }}>
                        {schoolCategoryFilter === '💎 맞춤 정리·변형'
                          ? (isAdmin
                            ? '단원 핵심 정리와 소수 정예 고난도·복습 변형 문제를 등록하면 수식·TikZ 뷰어로 바로 열람할 수 있습니다!'
                            : '선생님과 AI가 준비한 맞춤 핵심 정리·고난도 변형 학습지가 여기에 게시됩니다.')
                          : '학교 프린트·부교재 자료를 등록해 보세요!'}
                      </p>
                      {(isAdmin || schoolCategoryFilter !== '💎 맞춤 정리·변형') && (
                        <button
                          type="button"
                          onClick={() => {
                            setSchoolTitle('');
                            setSchoolSubject('공통수학1');
                            setSchoolCategory(schoolCategoryFilter !== '전체' ? schoolCategoryFilter : '📄 프린트/유인물');
                            setSchoolImage(null);
                            setSchoolMemo('');
                            setIsSchoolModalOpen(true);
                          }}
                          style={{
                            padding: '8px 18px',
                            borderRadius: '10px',
                            backgroundColor: schoolCategoryFilter === '💎 맞춤 정리·변형' ? '#6D28D9' : '#D97706',
                            color: '#fff',
                            border: 'none',
                            fontWeight: 'bold',
                            fontSize: '13px',
                            cursor: 'pointer'
                          }}
                        >
                          {schoolCategoryFilter === '💎 맞춤 정리·변형' ? '➕ 맞춤 정리·변형 등록' : '➕ 학교 자료 올리기'}
                        </button>
                      )}
                    </div>
                  ) : (
                    <div style={{
                      borderRadius: '12px',
                      border: '1px solid #263047',
                      backgroundColor: '#141927',
                      overflow: 'hidden',
                      marginBottom: '36px'
                    }}>
                      {/* 테이블 헤더 */}
                      <div style={{
                        display: 'grid',
                        gridTemplateColumns: isDesktopMode ? '130px 1fr 115px 185px' : (isAdmin ? '74px 1fr 124px' : '74px 1fr 86px'),
                        gap: isDesktopMode ? '10px' : '8px',
                        padding: isDesktopMode ? '10px 14px' : '10px 10px',
                        backgroundColor: '#1B2234',
                        borderBottom: '1px solid #263047',
                        fontSize: '12px',
                        fontWeight: '700',
                        color: '#94A3B8'
                      }}>
                        <span>과목 · 학생</span>
                        <span>자료명 (총 {visibleSchoolRows.length}건)</span>
                        {isDesktopMode && <span style={{ textAlign: 'center' }}>구분</span>}
                        <span style={{ textAlign: 'right' }}>열람 / 다운</span>
                      </div>

                      {/* 1줄 리스트 행 (수학자료 탭과 동일한 깔끔한 모바일/PC 규격) */}
                      {visibleSchoolRows.map((item, idx) => {
                        const isMathNote = isMathNoteMaterial(item);
                        const isCustomCat = item.category === '💎 맞춤 정리·변형';
                        const { viewHref: pdfHref, downloadHref: pdfDownloadHref, isDrive: isSchoolDrive } = resolveArchiveDriveLinks(isMathNote ? '' : item.pdfUrl);
                        const catLabel = (item.category || '자료').replace(/^[^\w가-힣]+\s*/, '');
                        return (
                          <div
                            key={item.id || idx}
                            onClick={() => setSelectedSchoolMaterial(item)}
                            style={{
                              display: 'grid',
                              gridTemplateColumns: isDesktopMode ? '130px 1fr 115px 185px' : (isAdmin ? '74px 1fr 124px' : '74px 1fr 86px'),
                              gap: isDesktopMode ? '10px' : '8px',
                              alignItems: 'center',
                              padding: isDesktopMode ? '10px 14px' : '10px 10px',
                              borderBottom: idx < visibleSchoolRows.length - 1 ? '1px solid #1E2638' : 'none',
                              backgroundColor: idx % 2 === 1 ? 'rgba(255,255,255,0.015)' : 'transparent',
                              cursor: 'pointer',
                              transition: 'background-color 0.15s'
                            }}
                          >
                            {/* 과목 · 학생 */}
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                              <span style={{ fontSize: '12px', fontWeight: '700', color: isCustomCat ? '#A78BFA' : '#60A5FA', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {item.subject || '수학'}
                              </span>
                              <span style={{ fontSize: '11px', color: '#94A3B8', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {item.studentName || '공통'}
                              </span>
                            </div>

                            {/* 자료명 + 모바일 구분 뱃지 */}
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontSize: isDesktopMode ? '13.5px' : '13px', fontWeight: '600', color: '#F1F5F9', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {item.title}
                              </div>
                              {!isDesktopMode && (
                                <div style={{ marginTop: '3px' }}>
                                  <span style={{
                                    display: 'inline-block',
                                    fontSize: '10px',
                                    fontWeight: '700',
                                    padding: '1px 6px',
                                    borderRadius: '999px',
                                    backgroundColor: isCustomCat ? 'rgba(139,92,246,0.18)' : 'rgba(245,158,11,0.14)',
                                    color: isCustomCat ? '#C4B5FD' : '#FBBF24',
                                    border: isCustomCat ? '1px solid rgba(167,139,250,0.45)' : '1px solid rgba(245,158,11,0.35)',
                                    whiteSpace: 'nowrap'
                                  }}>
                                    {catLabel}
                                  </span>
                                </div>
                              )}
                            </div>

                            {/* 구분 (PC) */}
                            {isDesktopMode && (
                              <div style={{ textAlign: 'center' }}>
                                <span style={{
                                  display: 'inline-block',
                                  fontSize: '11px',
                                  fontWeight: '700',
                                  padding: '2px 8px',
                                  borderRadius: '999px',
                                  backgroundColor: isCustomCat ? 'rgba(139,92,246,0.18)' : 'rgba(245,158,11,0.14)',
                                  color: isCustomCat ? '#C4B5FD' : '#FBBF24',
                                  border: isCustomCat ? '1px solid rgba(167,139,250,0.45)' : '1px solid rgba(245,158,11,0.35)',
                                  whiteSpace: 'nowrap'
                                }}>
                                  {catLabel}
                                </span>
                              </div>
                            )}

                            {/* 열람 / 다운로드 / (관리자) 삭제 */}
                            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: isDesktopMode ? '5px' : '4px', alignItems: 'center' }} onClick={(e) => e.stopPropagation()}>
                              {isMathNote ? (
                                <button
                                  type="button"
                                  onClick={() => setSelectedSchoolMaterial(item)}
                                  style={{
                                    padding: isDesktopMode ? '4px 10px' : '4px 7px',
                                    borderRadius: '6px',
                                    background: 'linear-gradient(135deg, #4F46E5 0%, #7C3AED 100%)',
                                    border: '1px solid rgba(196,181,253,0.45)',
                                    color: '#FFFFFF',
                                    fontWeight: '700',
                                    fontSize: isDesktopMode ? '11.5px' : '11px',
                                    cursor: 'pointer',
                                    whiteSpace: 'nowrap'
                                  }}
                                >
                                  {isDesktopMode ? '📐 학습지 보기' : '보기'}
                                </button>
                              ) : pdfHref ? (
                                <>
                                  <a
                                    href={pdfHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    style={{
                                      padding: isDesktopMode ? '4px 9px' : '4px 6px',
                                      borderRadius: '6px',
                                      backgroundColor: '#1E293B',
                                      border: '1px solid #3B82F6',
                                      color: '#93C5FD',
                                      fontWeight: '700',
                                      fontSize: isDesktopMode ? '11.5px' : '11px',
                                      textDecoration: 'none',
                                      whiteSpace: 'nowrap'
                                    }}
                                  >
                                    {isDesktopMode ? '📄 보기' : '보기'}
                                  </a>
                                  <a
                                    href={pdfDownloadHref || pdfHref}
                                    target={isSchoolDrive ? '_blank' : undefined}
                                    rel={isSchoolDrive ? 'noopener noreferrer' : undefined}
                                    download={!isSchoolDrive ? (item.downloadName || true) : undefined}
                                    style={{
                                      padding: isDesktopMode ? '4px 9px' : '4px 6px',
                                      borderRadius: '6px',
                                      backgroundColor: '#2563EB',
                                      color: '#FFFFFF',
                                      fontWeight: '700',
                                      fontSize: isDesktopMode ? '11.5px' : '11px',
                                      textDecoration: 'none',
                                      whiteSpace: 'nowrap'
                                    }}
                                  >
                                    {isDesktopMode ? '📥 다운' : '다운'}
                                  </a>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setSelectedSchoolMaterial(item)}
                                  style={{
                                    padding: isDesktopMode ? '4px 9px' : '4px 6px',
                                    borderRadius: '6px',
                                    backgroundColor: '#1E293B',
                                    border: '1px solid #475569',
                                    color: '#E2E8F0',
                                    fontWeight: '700',
                                    fontSize: isDesktopMode ? '11.5px' : '11px',
                                    cursor: 'pointer',
                                    whiteSpace: 'nowrap'
                                  }}
                                >
                                  보기
                                </button>
                              )}
                              {isAdmin && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteSchoolMaterial(item.id)}
                                  style={{
                                    padding: '4px 7px',
                                    borderRadius: '6px',
                                    border: '1px solid rgba(239,68,68,0.4)',
                                    backgroundColor: 'rgba(239,68,68,0.14)',
                                    color: '#F87171',
                                    fontSize: '11px',
                                    fontWeight: '700',
                                    cursor: 'pointer',
                                    whiteSpace: 'nowrap'
                                  }}
                                  title="삭제"
                                >
                                  삭제
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        ) : activeTab === 'timer' ? (
          // --- ⏰ 스터디 타이머 탭 (모바일 · PC 공용) ---
          <StudyTimer studentName={currentUser} />
        ) : activeTab === 'mathLearning' ? (
          // --- 🎬 수학학습 (유튜브 등 영상 강의실 · 본인 + 운영자 전용 · 모바일/PC 공용) ---
          <MathLearning studentName={currentUser} isAdmin={isAdmin} />
        ) : activeTab === 'mathArchive' ? (
          // --- 📁 공통 수학자료 탭 (과목 -> 단원 2단 탭 + 1줄 게시판 리스트 · 모바일/PC 공용) ---
          (() => {
            const curriculumUnits = {
              '전체': [],
              '공통수학1': ['다항식', '방정식과 부등식', '경우의 수', '행렬', '중간고사', '기말고사', '전범위'],
              '공통수학2': ['도형의 방정식', '집합과 명제', '함수와 그래프', '중간고사', '기말고사', '전범위'],
              '대수(수1)': ['지수와 로그', '삼각함수', '수열', '중간고사', '기말고사', '전범위'],
              '미적분1(수2)': ['함수의 극한과 연속', '다항함수의 미분법', '다항함수의 적분법', '중간고사', '기말고사', '전범위'],
              '미적분2': ['수열의 극한', '미분법', '적분법', '중간고사', '기말고사', '전범위'],
              '확률과 통계': ['경우의 수', '확률', '통계', '중간고사', '기말고사', '전범위'],
              '기하': ['이차곡선', '평면벡터', '공간도형과 공간좌표', '중간고사', '기말고사', '전범위']
            };
            const subjectList = Object.keys(curriculumUnits);
            const activeUnits = mathArchiveSubjectFilter === '전체'
              ? ['전체', '중간고사', '기말고사', '전범위']
              : ['전체', ...(curriculumUnits[mathArchiveSubjectFilter] || [])];
            const levelList = ['전체', '초급', '중급', '고급', '학교 기출', '공통 교재'];
            const gradeList = ['전체', '고1', '고2', '고3', '중3', '중2', '중1'];
            const q = mathArchiveSearch.trim().toLowerCase();

            const normalizeArchiveSubject = (subj = '') => {
              const s = String(subj || '').trim();
              const compact = s.replace(/\s+/g, '');
              const alias = {
                '공수1': '공통수학1',
                '공통수학1': '공통수학1',
                '공수2': '공통수학2',
                '공통수학2': '공통수학2',
                '대수': '대수(수1)',
                '대수(수1)': '대수(수1)',
                '수1': '대수(수1)',
                '수학1': '대수(수1)',
                '수학Ⅰ': '대수(수1)',
                '수학I': '대수(수1)',
                '미적분1': '미적분1(수2)',
                '미적1': '미적분1(수2)',
                '미적분1(수2)': '미적분1(수2)',
                '미적1(수2)': '미적분1(수2)',
                '수2': '미적분1(수2)',
                '수학2': '미적분1(수2)',
                '수학Ⅱ': '미적분1(수2)',
                '수학II': '미적분1(수2)',
                '미적분': '미적분2',
                '미적2': '미적분2',
                '미적분2': '미적분2',
                '미적분2(미적분)': '미적분2',
                '확률과통계': '확률과 통계',
                '확통': '확률과 통계',
                '기하': '기하',
              };
              return alias[compact] || s;
            };

            const visibleArchiveBase = mathArchiveItems.filter(isArchiveVisibleToUser);
            const archiveItems = visibleArchiveBase.filter(item => {
              if (mathArchiveSubjectFilter !== '전체' && normalizeArchiveSubject(item.subject) !== mathArchiveSubjectFilter) return false;
              if (mathArchiveGradeFilter !== '전체' && extractArchiveGrade(item) !== mathArchiveGradeFilter) return false;
              if (mathArchiveUnitFilter !== '전체' && (item.unit || '') !== mathArchiveUnitFilter) return false;
              const itemLevel = item.level || item.category || '';
              if (mathArchiveLevelFilter !== '전체' && !itemLevel.includes(mathArchiveLevelFilter)) return false;
              if (!q) return true;
              return (
                (item.title || '').toLowerCase().includes(q) ||
                (item.subject || '').toLowerCase().includes(q) ||
                normalizeArchiveSubject(item.subject).toLowerCase().includes(q) ||
                (item.unit || '').toLowerCase().includes(q) ||
                (item.level || '').toLowerCase().includes(q) ||
                (item.memo || '').toLowerCase().includes(q)
              );
            });

            const levelStyleMap = {
              '초급': { bg: 'rgba(16, 185, 129, 0.16)', color: '#34D399', border: 'rgba(16, 185, 129, 0.35)' },
              '중급': { bg: 'rgba(59, 130, 246, 0.16)', color: '#60A5FA', border: 'rgba(59, 130, 246, 0.35)' },
              '고급': { bg: 'rgba(168, 85, 247, 0.16)', color: '#C084FC', border: 'rgba(168, 85, 247, 0.35)' },
              '학교 기출': { bg: 'rgba(245, 158, 11, 0.16)', color: '#FBBF24', border: 'rgba(245, 158, 11, 0.35)' },
              '공통 교재': { bg: 'rgba(148, 163, 184, 0.16)', color: '#CBD5E1', border: 'rgba(148, 163, 184, 0.35)' }
            };

            return (
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '14px', flexWrap: 'wrap', gap: '12px' }}>
                  <div>
                    <h2 style={{ color: '#60A5FA', fontSize: '19px', margin: '0 0 4px 0', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      📁 수학자료 <span style={{ fontSize: '11px', fontWeight: '700', padding: '2px 8px', borderRadius: '999px', backgroundColor: 'rgba(59,130,246,0.18)', color: '#93C5FD', border: '1px solid rgba(59,130,246,0.35)' }}>공통 자료실</span>
                    </h2>
                    <p style={{ color: '#94A3B8', fontSize: '12.5px', margin: 0 }}>
                      단원별 PDF · 학교 중간/기말 시험지 · 공통 교재를 과목/단원 탭으로 빠르게 찾아 열람·다운로드하세요.
                    </p>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <input
                      type="text"
                      value={mathArchiveSearch}
                      onChange={(e) => setMathArchiveSearch(e.target.value)}
                      placeholder="🔍 자료명, 단원, 학교명 검색..."
                      style={{
                        width: '240px',
                        maxWidth: '100%',
                        padding: '8px 12px',
                        borderRadius: '8px',
                        border: '1px solid #334155',
                        backgroundColor: '#0F131F',
                        color: '#F8FAFC',
                        fontSize: '13px',
                        outline: 'none'
                      }}
                    />
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => setShowAddArchiveForm(v => !v)}
                        style={{
                          padding: '8px 14px',
                          borderRadius: '8px',
                          border: 'none',
                          backgroundColor: showAddArchiveForm ? '#334155' : '#2563EB',
                          color: '#FFFFFF',
                          fontWeight: '700',
                          fontSize: '12.5px',
                          cursor: 'pointer',
                          whiteSpace: 'nowrap'
                        }}
                      >
                        {showAddArchiveForm ? '✕ 닫기' : '➕ 드라이브 자료 추가'}
                      </button>
                    )}
                  </div>
                </div>

                {/* 운영자 전용: 구글 드라이브 링크 수동 등록 폼 */}
                {isAdmin && showAddArchiveForm && (
                  <form
                    onSubmit={handleAddArchiveItem}
                    style={{
                      padding: '16px',
                      marginBottom: '14px',
                      borderRadius: '12px',
                      backgroundColor: '#141927',
                      border: '1px solid rgba(59,130,246,0.45)',
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                      gap: '10px'
                    }}
                  >
                    <div style={{ gridColumn: '1 / -1' }}>
                      <label style={{ display: 'block', fontSize: '11.5px', color: '#93C5FD', marginBottom: '4px', fontWeight: '700' }}>
                        구글 드라이브 공유 링크 (또는 PDF URL) *
                      </label>
                      <input
                        type="text"
                        required
                        value={newArchiveUrl}
                        onChange={e => setNewArchiveUrl(e.target.value)}
                        placeholder="https://drive.google.com/file/d/.../view?usp=sharing"
                        style={{ width: '100%', boxSizing: 'border-box', padding: '9px 12px', borderRadius: '8px', border: '1px solid #334155', backgroundColor: '#0F172A', color: '#F8FAFC', fontSize: '13px' }}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '11.5px', color: '#FBBF24', marginBottom: '4px', fontWeight: '700' }}>
                        공개 대상 (비우면 공통 / 여러 명은 쉼표 구분)
                      </label>
                      <input
                        type="text"
                        value={newArchiveTargets}
                        onChange={e => setNewArchiveTargets(e.target.value)}
                        placeholder="비우면 공통 · 예: 이윤성, 이지성"
                        style={{ width: '100%', boxSizing: 'border-box', padding: '9px 12px', borderRadius: '8px', border: '1px solid rgba(245,158,11,0.45)', backgroundColor: '#0F172A', color: '#F8FAFC', fontSize: '13px' }}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '11.5px', color: '#94A3B8', marginBottom: '4px' }}>자료명 *</label>
                      <input
                        type="text"
                        required
                        value={newArchiveTitle}
                        onChange={e => setNewArchiveTitle(e.target.value)}
                        placeholder="예: 공통수학1 중간고사 대비 기출 30제"
                        style={{ width: '100%', boxSizing: 'border-box', padding: '9px 12px', borderRadius: '8px', border: '1px solid #334155', backgroundColor: '#0F172A', color: '#F8FAFC', fontSize: '13px' }}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '11.5px', color: '#94A3B8', marginBottom: '4px' }}>과목</label>
                      <select
                        value={newArchiveSubject}
                        onChange={e => setNewArchiveSubject(e.target.value)}
                        style={{ width: '100%', boxSizing: 'border-box', padding: '9px 12px', borderRadius: '8px', border: '1px solid #334155', backgroundColor: '#0F172A', color: '#F8FAFC', fontSize: '13px' }}
                      >
                        {subjectList.filter(s => s !== '전체').map(s => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '11.5px', color: '#94A3B8', marginBottom: '4px' }}>단원 / 시험</label>
                      <input
                        type="text"
                        value={newArchiveUnit}
                        onChange={e => setNewArchiveUnit(e.target.value)}
                        placeholder="예: 중간고사, 기말고사, 전범위, 다항식"
                        style={{ width: '100%', boxSizing: 'border-box', padding: '9px 12px', borderRadius: '8px', border: '1px solid #334155', backgroundColor: '#0F172A', color: '#F8FAFC', fontSize: '13px' }}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '11.5px', color: '#94A3B8', marginBottom: '4px' }}>학년 (기출 분류용)</label>
                      <select
                        value={newArchiveGrade}
                        onChange={e => setNewArchiveGrade(e.target.value)}
                        style={{ width: '100%', boxSizing: 'border-box', padding: '9px 12px', borderRadius: '8px', border: '1px solid #334155', backgroundColor: '#0F172A', color: '#F8FAFC', fontSize: '13px' }}
                      >
                        <option value="">자동 감지</option>
                        {gradeList.filter(g => g !== '전체').map(g => (
                          <option key={g} value={g}>{g}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '11.5px', color: '#94A3B8', marginBottom: '4px' }}>구분</label>
                      <select
                        value={newArchiveLevel}
                        onChange={e => setNewArchiveLevel(e.target.value)}
                        style={{ width: '100%', boxSizing: 'border-box', padding: '9px 12px', borderRadius: '8px', border: '1px solid #334155', backgroundColor: '#0F172A', color: '#F8FAFC', fontSize: '13px' }}
                      >
                        {levelList.filter(l => l !== '전체').map(l => (
                          <option key={l} value={l}>{l}</option>
                        ))}
                      </select>
                    </div>
                    <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
                      <button
                        type="button"
                        onClick={() => setShowAddArchiveForm(false)}
                        style={{ padding: '8px 14px', borderRadius: '8px', border: '1px solid #334155', backgroundColor: '#1E293B', color: '#CBD5E1', fontSize: '12.5px', cursor: 'pointer' }}
                      >
                        취소
                      </button>
                      <button
                        type="submit"
                        style={{ padding: '8px 16px', borderRadius: '8px', border: 'none', backgroundColor: '#10B981', color: '#FFFFFF', fontWeight: '800', fontSize: '12.5px', cursor: 'pointer' }}
                      >
                        💾 구글 시트에 즉시 등록
                      </button>
                    </div>
                  </form>
                )}

                {/* 1단: 과목 탭 */}
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', padding: '10px 12px', backgroundColor: '#141927', borderRadius: '10px 10px 0 0', border: '1px solid #263047', borderBottom: '1px solid #1F2940' }}>
                  {subjectList.map(subj => {
                    const isActive = mathArchiveSubjectFilter === subj;
                    const count = subj === '전체'
                      ? visibleArchiveBase.length
                      : visibleArchiveBase.filter(i => normalizeArchiveSubject(i.subject) === subj).length;
                    return (
                      <button
                        key={subj}
                        type="button"
                        onClick={() => {
                          setMathArchiveSubjectFilter(subj);
                          setMathArchiveUnitFilter('전체');
                        }}
                        style={{
                          padding: '6px 12px',
                          borderRadius: '8px',
                          border: isActive ? '1px solid #60A5FA' : '1px solid transparent',
                          backgroundColor: isActive ? 'rgba(37, 99, 235, 0.28)' : '#1C2336',
                          color: isActive ? '#FFFFFF' : '#94A3B8',
                          fontSize: '12.5px',
                          fontWeight: isActive ? '700' : '600',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px'
                        }}
                      >
                        <span>{subj}</span>
                        {count > 0 && (
                          <span style={{ fontSize: '10.5px', padding: '0 5px', borderRadius: '999px', backgroundColor: isActive ? 'rgba(255,255,255,0.2)' : 'rgba(148,163,184,0.18)', color: isActive ? '#E0F2FE' : '#CBD5E1' }}>
                            {count}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* 학년 탭 (기출/자료 학년별 필터) */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap', padding: '8px 12px', backgroundColor: '#121827', borderLeft: '1px solid #263047', borderRight: '1px solid #263047', borderBottom: '1px solid #1F2940' }}>
                  <span style={{ fontSize: '11.5px', color: '#93C5FD', fontWeight: '700', marginRight: '4px' }}>학년:</span>
                  {gradeList.map(gr => {
                    const isActive = mathArchiveGradeFilter === gr;
                    const grCount = gr === '전체'
                      ? visibleArchiveBase.length
                      : visibleArchiveBase.filter(i => extractArchiveGrade(i) === gr).length;
                    return (
                      <button
                        key={gr}
                        type="button"
                        onClick={() => setMathArchiveGradeFilter(gr)}
                        style={{
                          padding: '4px 10px',
                          borderRadius: '999px',
                          border: isActive ? '1px solid #38BDF8' : '1px solid #2B354D',
                          backgroundColor: isActive ? 'rgba(56,189,248,0.2)' : '#171D2E',
                          color: isActive ? '#7DD3FC' : '#94A3B8',
                          fontSize: '12px',
                          fontWeight: isActive ? '800' : '600',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px'
                        }}
                      >
                        <span>{gr}</span>
                        {grCount > 0 && (
                          <span style={{ fontSize: '10px', opacity: 0.85 }}>{grCount}</span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* 2단: 단원·시험 하위 탭 + 난이도 필터 */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', padding: '9px 12px', backgroundColor: '#101522', borderRadius: '0 0 10px 10px', border: '1px solid #263047', borderTop: 'none', marginBottom: '14px' }}>
                  <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', alignItems: 'center' }}>
                    <span style={{ fontSize: '11.5px', color: '#64748B', fontWeight: '700', marginRight: '4px' }}>단원/시험:</span>
                    {activeUnits.map(unit => {
                      const isActive = mathArchiveUnitFilter === unit;
                      return (
                        <button
                          key={unit}
                          type="button"
                          onClick={() => setMathArchiveUnitFilter(unit)}
                          style={{
                            padding: '4px 10px',
                            borderRadius: '999px',
                            border: isActive ? '1px solid #FFD700' : '1px solid #2B354D',
                            backgroundColor: isActive ? 'rgba(255,215,0,0.14)' : 'transparent',
                            color: isActive ? '#FFD700' : '#CBD5E1',
                            fontSize: '12px',
                            fontWeight: isActive ? '700' : '500',
                            cursor: 'pointer'
                          }}
                        >
                          {unit}
                        </button>
                      );
                    })}
                  </div>
                  <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center' }}>
                    <span style={{ fontSize: '11.5px', color: '#64748B', fontWeight: '700', marginRight: '4px' }}>구분:</span>
                    {levelList.map(lv => {
                      const isActive = mathArchiveLevelFilter === lv;
                      return (
                        <button
                          key={lv}
                          type="button"
                          onClick={() => setMathArchiveLevelFilter(lv)}
                          style={{
                            padding: '3px 9px',
                            borderRadius: '6px',
                            border: isActive ? '1px solid #34D399' : '1px solid #263047',
                            backgroundColor: isActive ? 'rgba(16,185,129,0.18)' : '#171D2E',
                            color: isActive ? '#6EE7B7' : '#94A3B8',
                            fontSize: '11.5px',
                            fontWeight: '600',
                            cursor: 'pointer'
                          }}
                        >
                          {lv}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 1줄 게시판 리스트 */}
                <div style={{ backgroundColor: '#131826', border: '1px solid #263047', borderRadius: '10px', overflow: 'hidden' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: isDesktopMode ? '140px 1fr 90px 185px' : '78px 1fr 98px', gap: isDesktopMode ? '10px' : '8px', padding: isDesktopMode ? '9px 14px' : '9px 10px', backgroundColor: '#1A2236', borderBottom: '1px solid #28334E', fontSize: '11.5px', fontWeight: '700', color: '#94A3B8' }}>
                    <span>과목 · 단원</span>
                    <span>자료명 (총 {archiveItems.length}건)</span>
                    {isDesktopMode && <span style={{ textAlign: 'center' }}>구분</span>}
                    <span style={{ textAlign: 'right' }}>열람 / 다운</span>
                  </div>

                  {archiveItems.length === 0 ? (
                    <div style={{ padding: '40px 20px', textAlign: 'center', color: '#64748B', fontSize: '13px' }}>
                      선택한 과목·단원에 등록된 자료가 없습니다.
                    </div>
                  ) : (
                    archiveItems.map((item, idx) => {
                      const { viewHref, downloadHref, isDrive } = resolveArchiveDriveLinks(item.pdfUrl);
                      const lvText = item.level || '공통 교재';
                      const lvStyle = levelStyleMap[lvText] || levelStyleMap['공통 교재'];
                      return (
                        <div
                          key={item.id}
                          onClick={() => setSelectedSchoolMaterial(item)}
                          style={{
                            display: 'grid',
                            gridTemplateColumns: isDesktopMode ? '140px 1fr 90px 185px' : '78px 1fr 98px',
                            gap: isDesktopMode ? '10px' : '8px',
                            alignItems: 'center',
                            padding: isDesktopMode ? '10px 14px' : '10px 10px',
                            borderBottom: idx < archiveItems.length - 1 ? '1px solid #1E273B' : 'none',
                            backgroundColor: idx % 2 === 1 ? 'rgba(255,255,255,0.015)' : 'transparent',
                            cursor: 'pointer'
                          }}
                        >
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                            <span style={{ fontSize: '11.5px', fontWeight: '700', color: '#60A5FA', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {normalizeArchiveSubject(item.subject)}
                            </span>
                            {item.unit && (
                              <span style={{ fontSize: '11px', color: '#94A3B8', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {item.unit}
                              </span>
                            )}
                          </div>

                          <div style={{ minWidth: 0 }}>
                            <div style={{ color: '#F1F5F9', fontSize: isDesktopMode ? '13.5px' : '13px', fontWeight: '600', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {item.title}
                            </div>
                            {!isDesktopMode && (
                              <div style={{ marginTop: '3px' }}>
                                <span style={{ fontSize: '10px', fontWeight: '700', padding: '1px 6px', borderRadius: '999px', backgroundColor: lvStyle.bg, color: lvStyle.color, border: `1px solid ${lvStyle.border}`, whiteSpace: 'nowrap' }}>
                                  {lvText}
                                </span>
                              </div>
                            )}
                          </div>

                          {isDesktopMode && (
                            <div style={{ textAlign: 'center' }}>
                              <span style={{ fontSize: '11px', fontWeight: '700', padding: '2px 8px', borderRadius: '999px', backgroundColor: lvStyle.bg, color: lvStyle.color, border: `1px solid ${lvStyle.border}`, whiteSpace: 'nowrap' }}>
                                {lvText}
                              </span>
                            </div>
                          )}

                          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: isDesktopMode ? '5px' : '4px', alignItems: 'center' }} onClick={(e) => e.stopPropagation()}>
                            {viewHref && (
                              <>
                                <a href={viewHref} target="_blank" rel="noopener noreferrer" style={{ padding: isDesktopMode ? '4px 9px' : '4px 6px', borderRadius: '6px', backgroundColor: '#1E293B', border: '1px solid #3B82F6', color: '#93C5FD', fontWeight: '700', fontSize: isDesktopMode ? '11.5px' : '11px', textDecoration: 'none', whiteSpace: 'nowrap' }}>
                                  {isDesktopMode ? '📄 보기' : '보기'}
                                </a>
                                <a href={downloadHref} target={isDrive ? '_blank' : undefined} rel={isDrive ? 'noopener noreferrer' : undefined} download={!isDrive ? (item.downloadName || true) : undefined} style={{ padding: isDesktopMode ? '4px 9px' : '4px 6px', borderRadius: '6px', backgroundColor: '#2563EB', color: '#FFFFFF', fontWeight: '700', fontSize: isDesktopMode ? '11.5px' : '11px', textDecoration: 'none', whiteSpace: 'nowrap' }}>
                                  {isDesktopMode ? '📥 다운' : '다운'}
                                </a>
                              </>
                            )}
                            {isAdmin && item.fromCloud && (
                              <button
                                type="button"
                                onClick={(e) => handleDeleteArchiveItem(item.id, e)}
                                style={{ padding: '4px 7px', borderRadius: '6px', border: '1px solid rgba(239,68,68,0.4)', backgroundColor: 'rgba(239,68,68,0.14)', color: '#F87171', fontSize: '11px', fontWeight: '700', cursor: 'pointer', whiteSpace: 'nowrap' }}
                                title="삭제"
                              >
                                삭제
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })()
        ) : (
          // --- 숙제 관리 탭 ---
          filteredData.length === 0 ? (
            <div style={{ color: '#888', textAlign: 'center', marginTop: '50px' }}>
              등록된 숙제가 없습니다.
            </div>
          ) : (
            filteredData.map((section, index) => (
              <div key={index}>
                <div className="date-section">
                  <h2 className="date-title">{section.date}</h2>
                </div>
                
                <div className="hw-card-grid">
                {section.homeworks.filter(hw => hw.type !== 'test' && !hw.isSelfStudy && hw.title !== '[자율학습] 숙제 외 문제 보관').map(hw => (
                  <div 
                    key={hw.id} 
                    className="homework-card" 
                    onClick={() => navigate(`/detail/${hw.id}`)}
                  >
                    <div className="card-header">
                      <div className="sender-receiver">
                        <div className="profile-container">
                          <div className="profile-pic" style={{ backgroundColor: '#1E293B', border: '1.5px solid #3B82F6', color: '#FFFFFF', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '18px', fontWeight: 'bold' }}>
                            {hw.studentName.charAt(0)}
                          </div>
                          <div className="red-dot"></div>
                        </div>
                        <div className="names">
                          <span style={{ fontSize: '16px', color: '#fff', display: 'flex', alignItems: 'center', gap: '8px' }}>
                            {hw.studentName}
                          </span>
                          <span style={{ fontSize: '14px', color: '#888', display: 'block', marginTop: '2px' }}>{hw.title}</span>
                        </div>
                      </div>
                      <StatusIndicator hw={hw} />
                    </div>
                    
                    <div className="card-content" style={{ marginTop: '8px', marginBottom: '4px' }}>
                      <p className="hw-desc" style={{
                        fontSize: '14.5px',
                        color: '#b0b4be',
                        fontWeight: '500',
                        lineHeight: '1.6',
                        margin: 0,
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'keep-all'
                      }}>
                        {formatHomeworkCardDesc(hw)}
                      </p>
                    </div>
                  </div>
                ))}
                </div>
              </div>
            ))
          )
        )}
      </main>
      </div>

      {/* Login Modal */}
      {isLoginModalOpen && (
        <div className="modal-overlay" onClick={() => { setIsLoginModalOpen(false); setLoginError(''); }}>
          <div 
            className="modal-content" 
            style={{ maxWidth: '400px', width: '92%', borderRadius: '16px', border: '1px solid #333', background: '#161820', padding: '24px' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
              <h3 style={{ margin: 0, color: '#FFD700', fontSize: '18px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                  <path d="M12 12C14.21 12 16 10.21 16 8C16 5.79 14.21 4 12 4C9.79 4 8 5.79 8 8C8 10.21 9.79 12 12 12ZM12 14C9.33 14 4 15.34 4 18V20H20V18C20 15.34 14.67 14 12 14Z" fill="#FFD700"/>
                </svg>
                학생 및 관리자 로그인
              </h3>
              <button 
                type="button"
                onClick={() => { setIsLoginModalOpen(false); setLoginError(''); }}
                style={{ background: 'transparent', border: 'none', color: '#888', cursor: 'pointer', fontSize: '18px' }}
              >✕</button>
            </div>

            <p style={{ color: '#888', fontSize: '13px', margin: '0 0 18px 0', lineHeight: '1.4' }}>
              개인 맞춤 학습 관리를 위해 본인의 이름(학생) 또는 관리자 아이디를 직접 입력해주세요.
            </p>

            {/* Manual Input Field Only (No other student names exposed) */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div>
                <label style={{ display: 'block', marginBottom: '8px', fontSize: '13px', color: '#ccc', fontWeight: 'bold' }}>
                  이름 / 아이디
                </label>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <input 
                    type="text" 
                    autoFocus
                    value={loginName} 
                    onChange={(e) => {
                      setLoginName(e.target.value);
                      if (loginError) setLoginError('');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleLoginSubmit();
                      }
                    }}
                    className="modal-input"
                    placeholder="본인의 이름을 입력하세요"
                    style={{ flex: 1, boxSizing: 'border-box' }}
                  />
                  <button 
                    type="button"
                    className="modal-btn confirm" 
                    style={{ width: 'auto', padding: '0 18px', whiteSpace: 'nowrap' }}
                    onClick={() => handleLoginSubmit()}
                  >
                    로그인
                  </button>
                </div>
              </div>

              {loginError && (
                <div style={{
                  marginTop: '4px',
                  padding: '10px 12px',
                  background: 'rgba(255, 77, 79, 0.15)',
                  border: '1px solid rgba(255, 77, 79, 0.4)',
                  borderRadius: '8px',
                  color: '#FF6B6B',
                  fontSize: '12px',
                  lineHeight: '1.4'
                }}>
                  ⚠️ {loginError}
                </div>
              )}
            </div>

            <div style={{ marginTop: '22px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ fontSize: '11px', color: '#666' }}>
                * 개인수업 학생 본인 이름 또는 선생님 계정으로 로그인 가능
              </div>
              <button 
                type="button"
                className="modal-btn cancel" 
                style={{ padding: '6px 14px', fontSize: '12px' }}
                onClick={() => { setIsLoginModalOpen(false); setLoginError(''); }}
              >
                닫기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Schedule Create / Edit Modal (과외용 주차별 진도표) */}
      {isScheduleModalOpen && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '440px' }}>
            <h3 style={{ marginTop: 0, marginBottom: '16px', color: '#FFD700' }}>
              {editScheduleId ? '✏️ 주차별 진도 수정' : `➕ ${activeScheduleStudent} 학생 주차 진도 등록`}
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'flex', gap: '10px' }}>
                <div style={{ flex: 1 }}>
                  <label style={{ display: 'block', marginBottom: '4px', fontSize: '13px', color: '#aaa' }}>주차 (예: 1주차) *</label>
                  <input 
                    type="text" 
                    value={scheduleForm.week} 
                    onChange={(e) => setScheduleForm({ ...scheduleForm, week: e.target.value })}
                    className="modal-input"
                    placeholder="예: 1주차"
                  />
                </div>
                <div style={{ flex: 1 }}>
                  <label style={{ display: 'block', marginBottom: '4px', fontSize: '13px', color: '#aaa' }}>기간</label>
                  <input 
                    type="text" 
                    value={scheduleForm.period} 
                    onChange={(e) => setScheduleForm({ ...scheduleForm, period: e.target.value })}
                    className="modal-input"
                    placeholder="예: 8/19 ~ 8/24"
                  />
                </div>
              </div>

              <div style={{ display: 'flex', gap: '10px' }}>
                <div style={{ flex: 1 }}>
                  <label style={{ display: 'block', marginBottom: '4px', fontSize: '13px', color: '#aaa' }}>과목</label>
                  <input 
                    type="text" 
                    value={scheduleForm.subject} 
                    onChange={(e) => setScheduleForm({ ...scheduleForm, subject: e.target.value })}
                    className="modal-input"
                    placeholder="예: 공통수학1"
                  />
                </div>
                <div style={{ flex: 1 }}>
                  <label style={{ display: 'block', marginBottom: '4px', fontSize: '13px', color: '#aaa' }}>진행 상태</label>
                  <select 
                    value={scheduleForm.status} 
                    onChange={(e) => setScheduleForm({ ...scheduleForm, status: e.target.value })}
                    className="modal-input"
                    style={{ backgroundColor: '#2A2D3A', color: '#fff' }}
                  >
                    <option value="current">🔥 이번 주 진도</option>
                    <option value="completed">✅ 완료</option>
                    <option value="upcoming">⏳ 예정</option>
                  </select>
                </div>
              </div>

              <div>
                <label style={{ display: 'block', marginBottom: '4px', fontSize: '13px', color: '#aaa' }}>
                  예상 단원 * <span style={{ color: '#FFD700', fontSize: '11px' }}>(해당 주차에 나갈 예상 단원명)</span>
                </label>
                <input 
                  type="text"
                  value={scheduleForm.chapter} 
                  onChange={(e) => setScheduleForm({ ...scheduleForm, chapter: e.target.value })}
                  className="modal-input"
                  placeholder="예: 2단원. 복소수와 이차방정식"
                />
              </div>

              <div>
                <label style={{ display: 'block', marginBottom: '4px', fontSize: '13px', color: '#aaa' }}>
                  세부 메모 / 참고사항 (선택)
                </label>
                <input 
                  type="text"
                  value={scheduleForm.topic} 
                  onChange={(e) => setScheduleForm({ ...scheduleForm, topic: e.target.value })}
                  className="modal-input"
                  placeholder="예: 핵심 개념 정리 및 실전 기출 풀이"
                />
              </div>
            </div>
            
            <div className="modal-buttons" style={{ marginTop: '20px' }}>
              <button className="modal-btn cancel" onClick={() => setIsScheduleModalOpen(false)}>취소</button>
              <button className="modal-btn confirm" onClick={handleSaveSchedule}>
                {editScheduleId ? '수정 저장' : '등록 완료'}
              </button>
            </div>
          </div>
        </div>
      )}


      {/* Edit Test Modal */}
      {isEditTestModalOpen && (
        <div className="modal-overlay">
          <div className="modal-content">
            <h3 style={{ marginTop: 0, marginBottom: '20px', color: '#4CAF50' }}>테스트 수정 및 분석</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
              <div>
                <label style={{ display: 'block', marginBottom: '5px', fontSize: '14px', color: '#aaa' }}>학생 이름</label>
                <input 
                  type="text" 
                  value={editTestStudent} 
                  onChange={(e) => setEditTestStudent(e.target.value)}
                  className="modal-input"
                />
              </div>
              <div>
                <label style={{ display: 'block', marginBottom: '5px', fontSize: '14px', color: '#aaa' }}>과목/시험명</label>
                <input 
                  type="text" 
                  value={editTestTitle} 
                  onChange={(e) => setEditTestTitle(e.target.value)}
                  className="modal-input"
                />
              </div>
              <div>
                <label style={{ display: 'block', marginBottom: '5px', fontSize: '14px', color: '#aaa' }}>점수</label>
                <input 
                  type="text" 
                  value={editTestScore} 
                  onChange={(e) => setEditTestScore(e.target.value)}
                  className="modal-input"
                />
              </div>
              <div>
                <label style={{ display: 'block', marginBottom: '5px', fontSize: '14px', color: '#aaa' }}>시험 틀린 것 분석 및 코멘트</label>
                <textarea 
                  value={editTestComment} 
                  onChange={(e) => setEditTestComment(e.target.value)}
                  className="modal-input"
                  style={{ minHeight: '120px', resize: 'vertical' }}
                  placeholder="예: 객관식 3번 계산실수, 서술형 2번 개념 미숙..."
                />
              </div>
            </div>
            
            <div className="modal-buttons" style={{ marginTop: '20px' }}>
              <button className="modal-btn cancel" onClick={() => setIsEditTestModalOpen(false)}>닫기</button>
              <button className="modal-btn confirm" onClick={handleEditTestSubmit} style={{ backgroundColor: '#4CAF50', color: 'white' }}>저장하기</button>
            </div>
          </div>
        </div>
      )}
    {/* AI Analytics Modal */}
      {isAiModalOpen && (
        <div className="modal-overlay" style={{ zIndex: 1000 }}>
          <div className="modal-content" style={{ maxWidth: '600px' }}>
            <h3 style={{ marginTop: 0, marginBottom: '16px', color: '#673AB7', display: 'flex', alignItems: 'center', gap: '8px' }}>
              🤖 {aiStudentName} 학생 성적 종합 분석
            </h3>

            {!isAiLoading && !aiFeedbackText && (
              <div style={{ marginBottom: '16px' }}>
                <label style={{ display: 'block', marginBottom: '5px', fontSize: '14px', color: '#aaa' }}>추가 요청사항/세부사항 (선택)</label>
                <textarea 
                  value={aiCustomDetails}
                  onChange={(e) => setAiCustomDetails(e.target.value)}
                  className="modal-input"
                  placeholder="예: '최근 다항식 단원에서 실수가 잦은데, 이 부분을 강조해줘'"
                  style={{ minHeight: '80px', resize: 'vertical', fontSize: '14px', lineHeight: '1.5' }}
                />
              </div>
            )}
            
            {(isAiLoading || aiFeedbackText) && (
              <div style={{
                backgroundColor: '#1A1B23', 
                padding: '20px', 
                borderRadius: '8px', 
                minHeight: '200px',
                maxHeight: '400px',
                overflowY: 'auto',
                color: '#ddd',
                fontSize: '14px',
                lineHeight: '1.6',
                whiteSpace: 'pre-wrap'
              }}>
                {isAiLoading ? (
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '200px', gap: '12px' }}>
                    <div className="spinner" style={{ width: '40px', height: '40px', border: '3px solid #333', borderTop: '3px solid #673AB7', borderRadius: '50%', animation: 'spin 1s linear infinite' }}></div>
                    <span style={{ color: '#888' }}>학생의 성적 데이터와 오답 기록을 종합 분석하고 있습니다...</span>
                  </div>
                ) : (
                  aiFeedbackText
                )}
              </div>
            )}
            
            <div className="modal-buttons" style={{ marginTop: '20px' }}>
              <button 
                className="modal-btn cancel" 
                onClick={() => setIsAiModalOpen(false)}
              >
                닫기
              </button>
              {!isAiLoading && !aiFeedbackText && (
                <button 
                  className="modal-btn confirm" 
                  onClick={handleAiAnalyzeStudentExecute}
                  style={{ backgroundColor: '#673AB7', color: 'white' }}
                >
                  분석 시작
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Promo Image Zoom Lightbox Modal */}
      {zoomPromoImage && (
        <div 
          className="modal-overlay" 
          style={{ zIndex: 12000, backgroundColor: 'rgba(0,0,0,0.92)', padding: '16px' }}
          onClick={() => setZoomPromoImage(null)}
        >
          <div 
            style={{ 
              maxWidth: '92vw', 
              maxHeight: '92vh', 
              display: 'flex', 
              flexDirection: 'column', 
              alignItems: 'center', 
              justifyContent: 'center',
              position: 'relative' 
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => setZoomPromoImage(null)}
              style={{
                position: 'absolute',
                top: '-40px',
                right: '0',
                background: '#2563EB',
                color: '#fff',
                border: 'none',
                borderRadius: '50%',
                width: '36px',
                height: '36px',
                fontSize: '18px',
                fontWeight: 'bold',
                cursor: 'pointer'
              }}
            >
              ✕
            </button>
            <img 
              src={zoomPromoImage} 
              alt="홍보 이미지 확대"
              style={{ maxWidth: '100%', maxHeight: '88vh', borderRadius: '12px', objectFit: 'contain' }}
            />
          </div>
        </div>
      )}

      {/* Self Study Problem Registration Modal */}
      {isSelfStudyModalOpen && (
        <div className="modal-overlay" style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.85)', zIndex: 1000,
          display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '16px'
        }}>
          <div className="modal-content" style={{
            backgroundColor: '#1E1E24', borderRadius: '16px', padding: '24px',
            maxWidth: '480px', width: '100%', maxHeight: '88vh', overflowY: 'auto',
            border: '1px solid #3B82F6', color: '#fff', boxShadow: '0 8px 32px rgba(0,0,0,0.6)'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <h3 style={{ margin: 0, color: '#FFFFFF', fontSize: '18px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span>📖 숙제 외 문제 직접 등록</span>
              </h3>
              <button
                type="button"
                onClick={() => setIsSelfStudyModalOpen(false)}
                style={{ background: 'none', border: 'none', color: '#aaa', fontSize: '20px', cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>
            <p style={{ fontSize: '12.5px', color: '#aaa', margin: '0 0 16px 0', lineHeight: '1.4' }}>
              혼자 공부하다 모르는 문제나 핵심 문제의 사진을 찍어 나만의 문제 보관함에 저장하고 언제든 복습하세요.
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {/* Student selector if Admin */}
              {isAdmin && (
                <div>
                  <label style={{ display: 'block', marginBottom: '6px', fontSize: '13px', color: '#ccc', fontWeight: 'bold' }}>
                    등록할 학생
                  </label>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    {allStudentNames.map(name => (
                      <button
                        key={name}
                        type="button"
                        onClick={() => setSelfStudyStudent(name)}
                        style={{
                          padding: '6px 12px',
                          borderRadius: '16px',
                          border: selfStudyStudent === name ? '1.5px solid #3B82F6' : '1px solid #444',
                          backgroundColor: selfStudyStudent === name ? '#1E293B' : '#2A2C38',
                          color: selfStudyStudent === name ? '#60A5FA' : '#888',
                          fontSize: '12.5px',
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

              {/* Textbook input */}
              <div>
                <label style={{ display: 'block', marginBottom: '6px', fontSize: '13px', color: '#ccc', fontWeight: 'bold' }}>
                  교재 / 출처
                </label>
                <input
                  type="text"
                  placeholder="교재명 또는 출처 입력 (예: 쎈, 블랙라벨, 모의고사, 프린트 등)"
                  value={selfStudyWorkbook}
                  onChange={(e) => setSelfStudyWorkbook(e.target.value)}
                  style={{
                    width: '100%', padding: '10px 12px', backgroundColor: '#14151B',
                    border: '1px solid #444', borderRadius: '8px', color: '#fff', fontSize: '13px'
                  }}
                />
              </div>

              {/* Chapter input */}
              <div>
                <label style={{ display: 'block', marginBottom: '6px', fontSize: '13px', color: '#ccc', fontWeight: 'bold' }}>
                  단원 / 영역
                </label>
                <input
                  type="text"
                  placeholder="단원 또는 영역 입력 (예: 다항식, 복소수, 이차방정식, 평면좌표 등)"
                  value={selfStudyChapter}
                  onChange={(e) => setSelfStudyChapter(e.target.value)}
                  style={{
                    width: '100%', padding: '10px 12px', backgroundColor: '#14151B',
                    border: '1px solid #444', borderRadius: '8px', color: '#fff', fontSize: '13px'
                  }}
                />
              </div>

              {/* Problem number & page */}
              <div>
                <label style={{ display: 'block', marginBottom: '6px', fontSize: '13px', color: '#ccc', fontWeight: 'bold' }}>
                  문제 번호 / 페이지
                </label>
                <input
                  type="text"
                  placeholder="예: p.34 21번 또는 21"
                  value={selfStudyProblemNumber}
                  onChange={(e) => setSelfStudyProblemNumber(e.target.value)}
                  style={{
                    width: '100%', padding: '9px 12px', backgroundColor: '#14151B',
                    border: '1px solid #444', borderRadius: '8px', color: '#fff', fontSize: '13px'
                  }}
                />
              </div>

              {/* Image Upload / Camera */}
              <div>
                <label style={{ display: 'block', marginBottom: '6px', fontSize: '13px', color: '#ccc', fontWeight: 'bold' }}>
                  문제 사진 촬영 / 파일 첨부
                </label>
                {selfStudyImage ? (
                  <div style={{ position: 'relative', borderRadius: '10px', overflow: 'hidden', border: '1px solid #555' }}>
                    <img
                      src={selfStudyImage}
                      alt="문제 미리보기"
                      style={{ width: '100%', maxHeight: '200px', objectFit: 'contain', backgroundColor: '#000', display: 'block' }}
                    />
                    <button
                      type="button"
                      onClick={() => setSelfStudyImage(null)}
                      style={{
                        position: 'absolute', top: '8px', right: '8px',
                        backgroundColor: 'rgba(0,0,0,0.7)', color: '#FF5252',
                        border: '1px solid #FF5252', borderRadius: '6px',
                        padding: '4px 8px', fontSize: '12px', cursor: 'pointer', fontWeight: 'bold'
                      }}
                    >
                      ✕ 사진 삭제
                    </button>
                  </div>
                ) : (
                  <label style={{
                    display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                    padding: '24px', border: '2px dashed #555', borderRadius: '10px',
                    backgroundColor: '#161720', cursor: 'pointer', transition: 'border-color 0.2s'
                  }}>
                    <span style={{ fontSize: '28px', marginBottom: '6px' }}>📷</span>
                    <span style={{ fontSize: '13px', color: '#60A5FA', fontWeight: 'bold' }}>
                      카메라로 촬영하거나 사진 선택
                    </span>
                    <span style={{ fontSize: '11px', color: '#888', marginTop: '4px' }}>
                      터치하여 스마트폰 카메라 또는 갤러리 열기
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleSelfStudyImageFile}
                      style={{ display: 'none' }}
                    />
                  </label>
                )}
              </div>

              {/* Memo */}
              <div>
                <label style={{ display: 'block', marginBottom: '6px', fontSize: '13px', color: '#ccc', fontWeight: 'bold' }}>
                  핵심 메모 / 질문할 점 (선택)
                </label>
                <textarea
                  placeholder="예: 3차방정식 근과 계수의 관계 적용 시 켤레근 조건 유의, 치환 후 t의 범위 체크"
                  value={selfStudyMemo}
                  onChange={(e) => setSelfStudyMemo(e.target.value)}
                  rows={3}
                  style={{
                    width: '100%', padding: '9px 12px', backgroundColor: '#14151B',
                    border: '1px solid #444', borderRadius: '8px', color: '#fff', fontSize: '13px',
                    resize: 'vertical', fontFamily: 'inherit'
                  }}
                />
              </div>
            </div>

            {/* Modal Buttons */}
            <div style={{ display: 'flex', gap: '10px', marginTop: '24px' }}>
              <button
                type="button"
                onClick={() => setIsSelfStudyModalOpen(false)}
                style={{
                  flex: 1, padding: '11px', borderRadius: '8px', border: '1px solid #555',
                  backgroundColor: '#2A2C38', color: '#ccc', fontSize: '14px', cursor: 'pointer', fontWeight: 'bold'
                }}
              >
                닫기
              </button>
              <button
                type="button"
                onClick={handleSaveSelfStudyProblem}
                disabled={isSavingSelfStudy}
                style={{
                  flex: 2, padding: '11px', borderRadius: '8px', border: 'none',
                  backgroundColor: '#2563EB', color: '#fff', fontSize: '14px', cursor: 'pointer', fontWeight: 'bold'
                }}
              >
                {isSavingSelfStudy ? '저장 중...' : '💾 문제 보관함에 저장'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Self Study Bulk Workbook Collector Modal */}
      <SelfStudyBulkModal
        isOpen={isSelfStudyBulkModalOpen}
        onClose={() => setIsSelfStudyBulkModalOpen(false)}
        isAdmin={isAdmin}
        currentUser={currentUser}
        allStudentNames={allStudentNames}
        defaultStudent={!isAdmin && currentUser ? currentUser : (allStudentNames[0] || '')}
        onSaveBatch={(studentName, items, meta) => {
          addSelfStudyProblemsBatch(studentName, items, meta);
          setIncorrectViewMode('selfStudy');
        }}
      />

      {/* Self Study Problem Detail Modal */}
      {selectedSelfStudyProblem && (
        <div className="modal-overlay" style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.85)', zIndex: 1000,
          display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '16px'
        }}>
          <div className="modal-content" style={{
            backgroundColor: '#1E1E24', borderRadius: '16px', padding: '24px',
            maxWidth: '520px', width: '100%', maxHeight: '90vh', overflowY: 'auto',
            border: '1px solid #3B82F6', color: '#fff', boxShadow: '0 8px 32px rgba(0,0,0,0.6)'
          }}>
            {/* Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '14px' }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                  <span style={{ backgroundColor: '#1E293B', color: '#60A5FA', padding: '2px 8px', borderRadius: '6px', fontSize: '11px', fontWeight: 'bold', border: '1px solid rgba(59, 130, 246, 0.4)' }}>
                    📖 {selectedSelfStudyProblem.workbook || '자율학습'}
                  </span>
                  <span style={{ color: '#888', fontSize: '12px' }}>
                    {selectedSelfStudyProblem.chapter}
                  </span>
                </div>
                <h3 style={{ margin: 0, color: '#fff', fontSize: '18px', fontWeight: 'bold' }}>
                  {selectedSelfStudyProblem.customDisplayNumber || selectedSelfStudyProblem.problemNumber}번 문제
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSelfStudyProblem(null)}
                style={{ background: 'none', border: 'none', color: '#aaa', fontSize: '20px', cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            {/* Problem Image with Tap-to-Zoom */}
            {selectedSelfStudyProblem.imageUrl ? (
              <div style={{ marginBottom: '16px' }}>
                <div 
                  onClick={() => setZoomPromoImage(selectedSelfStudyProblem.imageUrl)}
                  style={{
                    position: 'relative', borderRadius: '10px', overflow: 'hidden',
                    border: '1px solid #444', backgroundColor: '#000', cursor: 'pointer'
                  }}
                >
                  <img
                    src={selectedSelfStudyProblem.imageUrl}
                    alt="문제 이미지"
                    style={{ width: '100%', maxHeight: '300px', objectFit: 'contain', display: 'block' }}
                  />
                  <div style={{
                    position: 'absolute', bottom: '8px', right: '8px',
                    backgroundColor: 'rgba(0,0,0,0.7)', color: '#60A5FA',
                    padding: '3px 8px', borderRadius: '6px', fontSize: '11px', fontWeight: 'bold',
                    display: 'flex', alignItems: 'center', gap: '4px'
                  }}>
                    🔍 터치하면 고화질 확대
                  </div>
                </div>
              </div>
            ) : null}

            {/* Status Selector */}
            <div style={{ marginBottom: '16px' }}>
              <label style={{ display: 'block', marginBottom: '6px', fontSize: '12px', color: '#aaa', fontWeight: 'bold' }}>
                학습 상태 변경
              </label>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => {
                    updateSelfStudyProblem(selectedSelfStudyProblem.hwId, selectedSelfStudyProblem.groupId, selectedSelfStudyProblem.problemNumber, { status: 'incorrect' });
                    setSelectedSelfStudyProblem(prev => ({ ...prev, status: 'incorrect' }));
                  }}
                  style={{
                    flex: 1, padding: '7px', borderRadius: '8px',
                    border: selectedSelfStudyProblem.status === 'incorrect' ? '2px solid #E53935' : '1px solid #444',
                    backgroundColor: selectedSelfStudyProblem.status === 'incorrect' ? '#3B1A1E' : '#2A2C38',
                    color: selectedSelfStudyProblem.status === 'incorrect' ? '#FF8A80' : '#888',
                    fontWeight: 'bold', fontSize: '12px', cursor: 'pointer'
                  }}
                >
                  🚨 복습 필요
                </button>
                <button
                  type="button"
                  onClick={() => {
                    updateSelfStudyProblem(selectedSelfStudyProblem.hwId, selectedSelfStudyProblem.groupId, selectedSelfStudyProblem.problemNumber, { status: 'correct' });
                    setSelectedSelfStudyProblem(prev => ({ ...prev, status: 'correct' }));
                  }}
                  style={{
                    flex: 1, padding: '7px', borderRadius: '8px',
                    border: selectedSelfStudyProblem.status === 'correct' ? '2px solid #1E88E5' : '1px solid #444',
                    backgroundColor: selectedSelfStudyProblem.status === 'correct' ? '#142742' : '#2A2C38',
                    color: selectedSelfStudyProblem.status === 'correct' ? '#90CAF9' : '#888',
                    fontWeight: 'bold', fontSize: '12px', cursor: 'pointer'
                  }}
                >
                  ⭕ 해결 완료
                </button>
              </div>
            </div>

            {/* Memo Display & Edit */}
            <div style={{ marginBottom: '20px', backgroundColor: '#161720', borderRadius: '10px', padding: '12px', border: '1px solid #333' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                <span style={{ fontSize: '12px', color: '#60A5FA', fontWeight: 'bold' }}>
                  📝 나의 오답 & 핵심 발상 메모
                </span>
                {!isEditingMemo && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditMemoText(selectedSelfStudyProblem.memo || '');
                      setIsEditingMemo(true);
                    }}
                    style={{ background: 'none', border: 'none', color: '#64B5F6', fontSize: '12px', cursor: 'pointer' }}
                  >
                    ✏️ 수정
                  </button>
                )}
              </div>
              {isEditingMemo ? (
                <div>
                  <textarea
                    value={editMemoText}
                    onChange={(e) => setEditMemoText(e.target.value)}
                    rows={3}
                    style={{
                      width: '100%', padding: '8px', backgroundColor: '#0E0F14',
                      border: '1px solid #555', borderRadius: '6px', color: '#fff', fontSize: '13px'
                    }}
                  />
                  <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '6px' }}>
                    <button
                      type="button"
                      onClick={() => setIsEditingMemo(false)}
                      style={{ padding: '4px 10px', borderRadius: '4px', border: '1px solid #555', backgroundColor: '#2A2C38', color: '#ccc', fontSize: '12px', cursor: 'pointer' }}
                    >
                      취소
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        updateSelfStudyProblem(selectedSelfStudyProblem.hwId, selectedSelfStudyProblem.groupId, selectedSelfStudyProblem.problemNumber, { memo: editMemoText });
                        setSelectedSelfStudyProblem(prev => ({ ...prev, memo: editMemoText }));
                        setIsEditingMemo(false);
                      }}
                      style={{ padding: '4px 10px', borderRadius: '4px', border: 'none', backgroundColor: '#2563EB', color: '#fff', fontSize: '12px', fontWeight: 'bold', cursor: 'pointer' }}
                    >
                      저장
                    </button>
                  </div>
                </div>
              ) : (
                <div style={{ fontSize: '13px', color: selectedSelfStudyProblem.memo ? '#ddd' : '#777', whiteSpace: 'pre-wrap', lineHeight: '1.4' }}>
                  {selectedSelfStudyProblem.memo || '작성된 메모가 없습니다.'}
                </div>
              )}
            </div>

            {/* Bottom Controls */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
              <button
                type="button"
                onClick={() => {
                  if (window.confirm('이 문제를 문제 보관함에서 삭제하시겠습니까?')) {
                    deleteSelfStudyProblem(selectedSelfStudyProblem.hwId, selectedSelfStudyProblem.groupId, selectedSelfStudyProblem.problemNumber);
                    setSelectedSelfStudyProblem(null);
                  }
                }}
                style={{
                  padding: '9px 14px', borderRadius: '8px', border: '1px solid #E53935',
                  backgroundColor: 'transparent', color: '#EF9A9A', fontSize: '13px', cursor: 'pointer', fontWeight: 'bold'
                }}
              >
                🗑️ 보관함에서 삭제
              </button>

              <button
                type="button"
                onClick={() => setSelectedSelfStudyProblem(null)}
                style={{
                  padding: '9px 20px', borderRadius: '8px', border: 'none',
                  backgroundColor: '#333', color: '#fff', fontSize: '13px', cursor: 'pointer', fontWeight: 'bold'
                }}
              >
                닫기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* School Material Upload Modal (학교 자료 등록 모달) */}
      {isSchoolModalOpen && (
        <div className="modal-overlay" style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.8)', display: 'flex', alignItems: 'center', justifyContent: 'center',
          zIndex: 1000, padding: '16px'
        }}>
          <div className="modal-content" style={{
            backgroundColor: '#1E222D', border: '1.5px solid #F59E0B', borderRadius: '16px',
            maxWidth: '460px', width: '100%', padding: '24px', maxHeight: '90vh', overflowY: 'auto',
            boxShadow: '0 10px 30px rgba(0,0,0,0.6)'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h3 style={{ margin: 0, color: '#FFD700', fontSize: '18px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                🏫 학교 제공 자료 등록
              </h3>
              <button
                type="button"
                onClick={() => setIsSchoolModalOpen(false)}
                style={{ background: 'none', border: 'none', color: '#9CA3AF', fontSize: '20px', cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            <p style={{ color: '#94A3B8', fontSize: '13px', margin: '0 0 18px 0', lineHeight: 1.4 }}>
              학교 프린트·부교재 또는 단원 핵심 정리·고난도 변형 학습지(Markdown · LaTeX · TikZ 지원)를 등록하세요.
            </p>

            <form onSubmit={handleAddSchoolMaterial}>
              {/* Title */}
              <div style={{ marginBottom: '14px' }}>
                <label style={{ display: 'block', color: '#E5E7EB', fontSize: '13px', fontWeight: 'bold', marginBottom: '6px' }}>
                  자료 제목 *
                </label>
                <input
                  type="text"
                  value={schoolTitle}
                  onChange={(e) => setSchoolTitle(e.target.value)}
                  placeholder="예: 1학기 중간고사 대비 프린트 (다항식 심화)"
                  required
                  style={{
                    width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid #374151',
                    backgroundColor: '#111319', color: '#FFFFFF', fontSize: '13.5px', boxSizing: 'border-box'
                  }}
                />
              </div>

              {/* 운영자 전용: 공개 대상 (본인+운영자 전용 / 쉼표로 다중 학생 지정) */}
              {isAdmin && (
                <div style={{ marginBottom: '14px' }}>
                  <label style={{ display: 'block', color: '#FBBF24', fontSize: '12.5px', fontWeight: 'bold', marginBottom: '6px' }}>
                    공개 대상 학생 (비우면 전체 공통 / 이름 입력 시 해당 학생·운영자만 열람)
                  </label>
                  <input
                    type="text"
                    value={schoolTargetStudents}
                    onChange={(e) => setSchoolTargetStudents(e.target.value)}
                    placeholder="비우면 공통 · 예: 강백 또는 이윤성, 이지성"
                    style={{
                      width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid rgba(245,158,11,0.45)',
                      backgroundColor: '#111319', color: '#FFFFFF', fontSize: '13px', boxSizing: 'border-box'
                    }}
                  />
                </div>
              )}

              {/* 구글 드라이브 / PDF 링크 (선택) */}
              <div style={{ marginBottom: '14px' }}>
                <label style={{ display: 'block', color: '#93C5FD', fontSize: '12.5px', fontWeight: 'bold', marginBottom: '6px' }}>
                  구글 드라이브 / PDF 링크 (선택)
                </label>
                <input
                  type="text"
                  value={schoolPdfUrl}
                  onChange={(e) => setSchoolPdfUrl(e.target.value)}
                  placeholder="https://drive.google.com/file/d/.../view?usp=sharing"
                  style={{
                    width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid #374151',
                    backgroundColor: '#111319', color: '#FFFFFF', fontSize: '13px', boxSizing: 'border-box'
                  }}
                />
              </div>

              {/* Subject & Category Row */}
              <div style={{ display: 'flex', gap: '10px', marginBottom: '14px' }}>
                <div style={{ flex: 1 }}>
                  <label style={{ display: 'block', color: '#E5E7EB', fontSize: '13px', fontWeight: 'bold', marginBottom: '6px' }}>
                    과목
                  </label>
                  <select
                    value={schoolSubject}
                    onChange={(e) => setSchoolSubject(e.target.value)}
                    style={{
                      width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #374151',
                      backgroundColor: '#111319', color: '#FFFFFF', fontSize: '13px', boxSizing: 'border-box'
                    }}
                  >
                    <option value="공통수학1">공통수학1</option>
                    <option value="공통수학2">공통수학2</option>
                    <option value="대수">대수</option>
                    <option value="미적분1">미적분1</option>
                    <option value="확률과통계">확률과통계</option>
                    <option value="미적분">미적분</option>
                    <option value="기하">기하</option>
                    <option value="대학미적분">대학미적분</option>
                  </select>
                </div>

                <div style={{ flex: 1 }}>
                  <label style={{ display: 'block', color: '#E5E7EB', fontSize: '13px', fontWeight: 'bold', marginBottom: '6px' }}>
                    자료 분류
                  </label>
                  <select
                    value={schoolCategory}
                    onChange={(e) => setSchoolCategory(e.target.value)}
                    style={{
                      width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #374151',
                      backgroundColor: '#111319', color: '#FFFFFF', fontSize: '13px', boxSizing: 'border-box'
                    }}
                  >
                    <option value="📄 프린트/유인물">📄 프린트/유인물</option>
                    <option value="📚 부교재">📚 부교재</option>
                    {isAdmin && <option value="💎 맞춤 정리·변형">💎 맞춤 정리·변형</option>}
                    <option value="📝 기출/예상">📝 기출/예상</option>
                    <option value="📌 기타">📌 기타</option>
                  </select>
                </div>
              </div>

              {/* Image Upload */}
              <div style={{ marginBottom: '14px' }}>
                <label style={{ display: 'block', color: '#E5E7EB', fontSize: '13px', fontWeight: 'bold', marginBottom: '6px' }}>
                  유인물 사진 / 이미지 첨부
                </label>
                <input
                  type="file"
                  accept="image/*"
                  onChange={async (e) => {
                    const file = e.target.files[0];
                    if (file) {
                      try {
                        const compressed = await compressSchoolImage(file);
                        setSchoolImage(compressed);
                      } catch (err) {
                        alert('이미지 처리 중 오류가 발생했습니다.');
                      }
                    }
                  }}
                  style={{
                    width: '100%', padding: '8px', borderRadius: '8px', border: '1px solid #374151',
                    backgroundColor: '#111319', color: '#9CA3AF', fontSize: '12px', boxSizing: 'border-box'
                  }}
                />
                {schoolImage && (
                  <div style={{ marginTop: '10px', position: 'relative', borderRadius: '8px', overflow: 'hidden', border: '1px solid #4B5563' }}>
                    <img src={schoolImage} alt="미리보기" style={{ width: '100%', maxHeight: '180px', objectFit: 'contain', display: 'block' }} />
                    <button
                      type="button"
                      onClick={() => setSchoolImage(null)}
                      style={{
                        position: 'absolute', top: '6px', right: '6px',
                        backgroundColor: 'rgba(0,0,0,0.7)', color: '#EF4444', border: 'none',
                        borderRadius: '4px', padding: '3px 8px', fontSize: '12px', cursor: 'pointer'
                      }}
                    >
                      삭제
                    </button>
                  </div>
                )}
              </div>

              {/* Memo / Math Markdown Body */}
              <div style={{ marginBottom: '20px' }}>
                <label style={{ display: 'block', color: schoolCategory === '💎 맞춤 정리·변형' ? '#C4B5FD' : '#E5E7EB', fontSize: '13px', fontWeight: 'bold', marginBottom: '6px' }}>
                  {schoolCategory === '💎 맞춤 정리·변형'
                    ? '📐 맞춤 정리 · 문제 본문 (Markdown · LaTeX $...$ · TikZ · <details> 정답 지원)'
                    : '메모 / 선생님 강조 사항'}
                </label>
                <textarea
                  value={schoolMemo}
                  onChange={(e) => setSchoolMemo(e.target.value)}
                  placeholder={schoolCategory === '💎 맞춤 정리·변형'
                    ? '## 📖 핵심 정리\n- $f\'(c)=\\frac{f(b)-f(a)}{b-a}$\n\n## 문제 1.\n...\n\n<details><summary>💡 정답 확인하기</summary><div class="solution-inner">1번: ...</div></details>'
                    : '예: 학교 선생님이 7번, 12번 시험에 숫자만 바꿔 낸다고 꼭 복습하라고 하셨어요!'}
                  rows={schoolCategory === '💎 맞춤 정리·변형' ? 10 : 3}
                  style={{
                    width: '100%', padding: '10px 12px', borderRadius: '8px',
                    border: schoolCategory === '💎 맞춤 정리·변형' ? '1px solid rgba(167,139,250,0.5)' : '1px solid #374151',
                    backgroundColor: '#111319', color: '#FFFFFF', fontSize: '13px', boxSizing: 'border-box',
                    resize: 'vertical',
                    fontFamily: schoolCategory === '💎 맞춤 정리·변형' ? 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' : 'inherit'
                  }}
                />
              </div>

              {/* Action Buttons */}
              <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  onClick={() => setIsSchoolModalOpen(false)}
                  style={{
                    padding: '9px 16px', borderRadius: '8px', border: '1px solid #4B5563',
                    backgroundColor: '#1F2937', color: '#D1D5DB', fontSize: '13px', cursor: 'pointer'
                  }}
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={isSavingSchool}
                  style={{
                    padding: '9px 20px', borderRadius: '8px', border: 'none',
                    backgroundColor: '#D97706', color: '#FFFFFF', fontSize: '13.5px',
                    fontWeight: 'bold', cursor: 'pointer', boxShadow: '0 2px 8px rgba(217,119,6,0.4)'
                  }}
                >
                  {isSavingSchool ? '등록 중...' : '등록 완료'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* School Material Detail & Zoom Viewer Modal (학교 자료 / 💎 맞춤 정리·변형 미니앱 뷰어 모달) */}
      {selectedSchoolMaterial && (() => {
        const isMathNote = isMathNoteMaterial(selectedSchoolMaterial);
        const base = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '') + '/';
        let miniappSrc = `${base}miniapp.html?embed=1&storage=1`;
        if (isMathNote && isMdOrMiniappUrl(selectedSchoolMaterial.pdfUrl)) {
          const rawUrl = String(selectedSchoolMaterial.pdfUrl || '').trim();
          if (rawUrl.includes('miniapp.html')) {
            miniappSrc = rawUrl.startsWith('http') ? rawUrl : `${base}${rawUrl.replace(/^\/+/, '')}`;
          } else {
            const mdHref = rawUrl.startsWith('http') ? rawUrl : `${base}${rawUrl.replace(/^\/+/, '')}`;
            miniappSrc = `${base}miniapp.html?embed=1&t=${encodeURIComponent(selectedSchoolMaterial.title || '')}&src=${encodeURIComponent(mdHref)}`;
          }
        } else if (isMathNote) {
          try {
            sessionStorage.setItem('arbalest_miniapp_inline_doc', JSON.stringify({
              title: selectedSchoolMaterial.title || '맞춤 정리 · 변형 학습지',
              body: selectedSchoolMaterial.memo || ''
            }));
          } catch (e) {}
        }
        return (
        <div className="modal-overlay" style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.88)', display: 'flex', alignItems: 'center', justifyContent: 'center',
          zIndex: 1000, padding: isMathNote ? '10px' : '16px'
        }}>
          <div className="modal-content" style={{
            backgroundColor: '#1E222D',
            border: isMathNote ? '1.5px solid #8B5CF6' : '1.5px solid #F59E0B',
            borderRadius: '16px',
            maxWidth: isMathNote ? '900px' : (selectedSchoolMaterial.pdfUrl ? '780px' : '560px'),
            width: '100%',
            padding: isMathNote ? '14px' : '24px',
            maxHeight: '94vh',
            overflowY: 'auto',
            boxShadow: '0 12px 35px rgba(0,0,0,0.7)'
          }}>
            {/* Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: isMathNote ? '10px' : '14px' }}>
              <div>
                <div style={{ display: 'flex', gap: '6px', marginBottom: '6px', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '11px', fontWeight: 'bold', padding: '2px 8px', borderRadius: '4px', backgroundColor: '#1E3A5F', color: '#60A5FA' }}>
                    {selectedSchoolMaterial.subject}
                  </span>
                  {(selectedSchoolMaterial.category || selectedSchoolMaterial.level) && (
                    <span style={{
                      fontSize: '11px', fontWeight: 'bold', padding: '2px 8px', borderRadius: '4px',
                      backgroundColor: isMathNote || selectedSchoolMaterial.category === '💎 맞춤 정리·변형' ? '#2E1F4F' : '#372813',
                      color: isMathNote || selectedSchoolMaterial.category === '💎 맞춤 정리·변형' ? '#C4B5FD' : '#FBBF24'
                    }}>
                      {selectedSchoolMaterial.category || selectedSchoolMaterial.level}
                    </span>
                  )}
                  <span style={{ fontSize: '11px', color: '#94A3B8', padding: '2px 4px' }}>
                    {selectedSchoolMaterial.studentName ? `👤 ${selectedSchoolMaterial.studentName} · ` : ''}📅 {selectedSchoolMaterial.createdAt}
                  </span>
                </div>
                <h3 style={{ margin: 0, color: '#FFFFFF', fontSize: isMathNote ? '16px' : '17px', lineHeight: 1.35 }}>
                  {selectedSchoolMaterial.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSchoolMaterial(null)}
                style={{ background: 'none', border: 'none', color: '#9CA3AF', fontSize: '22px', cursor: 'pointer', padding: '0 4px' }}
              >
                ✕
              </button>
            </div>

            {isMathNote ? (
              <div style={{
                backgroundColor: '#F0F4FA',
                borderRadius: '12px',
                overflow: 'hidden',
                border: '1px solid rgba(139,92,246,0.4)',
                height: '76vh',
                marginBottom: '12px'
              }}>
                <iframe
                  key={selectedSchoolMaterial.id}
                  ref={miniappIframeRef}
                  src={miniappSrc}
                  title={selectedSchoolMaterial.title}
                  style={{ width: '100%', height: '100%', border: 'none', display: 'block' }}
                />
              </div>
            ) : (
              <>
            {/* Image viewer */}
            {selectedSchoolMaterial.imageUrl && (
              <div style={{ marginBottom: '18px', backgroundColor: '#111319', borderRadius: '10px', overflow: 'hidden', border: '1px solid #374151' }}>
                <img
                  src={selectedSchoolMaterial.imageUrl}
                  alt={selectedSchoolMaterial.title}
                  style={{ width: '100%', maxHeight: '420px', objectFit: 'contain', display: 'block' }}
                />
              </div>
            )}

            {/* PDF viewer & Action bar */}
            {selectedSchoolMaterial.pdfUrl && (() => {
              const rawPdf = (selectedSchoolMaterial.pdfUrl || '').trim();
              const { viewHref, downloadHref, isDrive } = resolveArchiveDriveLinks(rawPdf);
              const pdfSrc = viewHref || rawPdf;
              const pdfDown = downloadHref || pdfSrc;
              return (
                <div style={{ marginBottom: '18px' }}>
                  <div style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    backgroundColor: '#1E293B',
                    border: '1.5px solid #3B82F6',
                    borderRadius: '10px',
                    padding: '12px 16px',
                    marginBottom: '12px',
                    flexWrap: 'wrap',
                    gap: '10px'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <span style={{ fontSize: '26px' }}>📑</span>
                      <div>
                        <div style={{ fontSize: '14px', fontWeight: 'bold', color: '#60A5FA' }}>
                          PDF 학습 자료
                        </div>
                        <div style={{ fontSize: '11.5px', color: '#94A3B8' }}>
                          {selectedSchoolMaterial.title}
                        </div>
                      </div>
                    </div>
                    <a
                      href={pdfDown}
                      target="_blank"
                      rel="noopener noreferrer"
                      download={!isDrive ? (selectedSchoolMaterial.downloadName || true) : undefined}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '9px 16px',
                        borderRadius: '8px',
                        backgroundColor: '#2563EB',
                        color: '#FFFFFF',
                        fontSize: '13px',
                        fontWeight: 'bold',
                        textDecoration: 'none',
                        boxShadow: '0 2px 8px rgba(37,99,235,0.4)',
                        cursor: 'pointer'
                      }}
                    >
                      <span>📥 PDF 시험지 열기 / 다운로드</span>
                      <span>↗</span>
                    </a>
                  </div>

                  {/* Embedded PDF Viewer */}
                  <div style={{
                    backgroundColor: '#111319',
                    borderRadius: '10px',
                    overflow: 'hidden',
                    border: '1px solid #374151',
                    height: '520px'
                  }}>
                    <iframe
                      src={pdfSrc}
                      title={selectedSchoolMaterial.title}
                      style={{ width: '100%', height: '100%', border: 'none' }}
                    />
                  </div>
                </div>
              );
            })()}

            {/* Memo Box */}
            {selectedSchoolMaterial.memo && (
              <div style={{
                backgroundColor: '#171923', border: '1px solid #2D3345', borderRadius: '10px',
                padding: '14px', marginBottom: '20px'
              }}>
                <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#FBBF24', marginBottom: '6px' }}>
                  💡 학생/선생님 강조 메모
                </div>
                <p style={{ color: '#E5E7EB', fontSize: '13.5px', margin: 0, whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>
                  {selectedSchoolMaterial.memo}
                </p>
              </div>
            )}
              </>
            )}

            {/* Footer Buttons */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              {(isAdmin || selectedSchoolMaterial.category !== '💎 맞춤 정리·변형') ? (
                <button
                  type="button"
                  onClick={() => handleDeleteSchoolMaterial(selectedSchoolMaterial.id)}
                  style={{
                    padding: '9px 14px', borderRadius: '8px', border: '1px solid #E53935',
                    backgroundColor: 'transparent', color: '#EF9A9A', fontSize: '12.5px', cursor: 'pointer'
                  }}
                >
                  🗑️ 자료 삭제
                </button>
              ) : <span />}

              <button
                type="button"
                onClick={() => setSelectedSchoolMaterial(null)}
                style={{
                  padding: '9px 22px', borderRadius: '8px', border: 'none',
                  backgroundColor: '#374151', color: '#FFFFFF', fontSize: '13px',
                  fontWeight: 'bold', cursor: 'pointer'
                }}
              >
                닫기
              </button>
            </div>
          </div>
        </div>
        );
      })()}

    </div>
  );
}
