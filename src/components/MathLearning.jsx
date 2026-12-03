import React, { useState, useEffect, useMemo } from 'react';

const SUBJECT_TABS = [
  '전체',
  '공통수학1',
  '공통수학2',
  '대수(수1)',
  '미적분1(수2)',
  '미적분2',
  '확통',
  '기하',
  '수능·기출',
  '기타'
];

const LOCAL_STORAGE_KEY = 'homework_app_math_videos_v1';
const CLOUD_SYNC_URL = 'https://script.google.com/macros/s/AKfycbw90fn1whMmrQ9OVzWHstdkUqXlSZXuUV355AoJ7F3PhWy2FkyMHquqPI2TbfB3347f/exec';

/**
 * 유튜브 / 구글 드라이브 / 비메오 / 일반 URL을 iframe 임베드 정보로 변환
 */
export function parseVideoUrl(rawUrl) {
  const url = (rawUrl || '').trim();
  if (!url) return null;

  // 1. YouTube (watch?v=, youtu.be/, shorts/, embed/, live/)
  const ytMatch =
    url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/|youtube\.com\/embed\/|youtube\.com\/live\/)([a-zA-Z0-9_-]{11})/) ||
    url.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
  if (ytMatch && ytMatch[1]) {
    const videoId = ytMatch[1];
    return {
      provider: 'YouTube',
      embedUrl: `https://www.youtube.com/embed/${videoId}?rel=0`,
      thumbnail: `https://img.youtube.com/vi/${videoId}/mqdefault.jpg`,
      originalUrl: url
    };
  }

  // 2. YouTube Playlist
  const ytListMatch = url.match(/youtube\.com\/playlist\?list=([a-zA-Z0-9_-]+)/);
  if (ytListMatch && ytListMatch[1]) {
    return {
      provider: 'YouTube 재생목록',
      embedUrl: `https://www.youtube.com/embed/videoseries?list=${ytListMatch[1]}`,
      thumbnail: null,
      originalUrl: url
    };
  }

  // 3. Google Drive Video
  const driveMatch =
    url.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/) ||
    url.match(/drive\.google\.com\/open\?id=([a-zA-Z0-9_-]+)/);
  if (driveMatch && driveMatch[1]) {
    return {
      provider: 'Google Drive',
      embedUrl: `https://drive.google.com/file/d/${driveMatch[1]}/preview`,
      thumbnail: null,
      originalUrl: url
    };
  }

  // 4. Vimeo
  const vimeoMatch = url.match(/vimeo\.com\/(\d+)/);
  if (vimeoMatch && vimeoMatch[1]) {
    return {
      provider: 'Vimeo',
      embedUrl: `https://player.vimeo.com/video/${vimeoMatch[1]}`,
      thumbnail: null,
      originalUrl: url
    };
  }

  // 5. Fallback: direct URL
  const safeUrl = /^https?:\/\//i.test(url) ? url : `https://${url}`;
  return {
    provider: '외부 링크',
    embedUrl: safeUrl,
    thumbnail: null,
    originalUrl: safeUrl
  };
}

export default function MathLearning({ studentName, isAdmin = false }) {
  const userKey = (studentName || '').trim();
  const [publicVideos, setPublicVideos] = useState([]);
  const [localVideos, setLocalVideos] = useState(() => {
    try {
      const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const [subjectFilter, setSubjectFilter] = useState('전체');
  const [studentFilter, setStudentFilter] = useState('전체'); // 운영자 전용 학생 필터
  const [scopeFilter, setScopeFilter] = useState('전체'); // 학생용: '전체' | '개인' | '공통'
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedVideo, setSelectedVideo] = useState(null);

  // Add video form state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newUrl, setNewUrl] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newSubject, setNewSubject] = useState('대수(수1)');
  const [newUnit, setNewUnit] = useState('');
  const [newNote, setNewNote] = useState('');
  const [newTargetStudent, setNewTargetStudent] = useState('');

  // Quick instant play bar
  const [quickUrl, setQuickUrl] = useState('');

  // 로그인 계정 변경 시 선택된 영상 초기화 (타 학생 영상 노출 차단)
  useEffect(() => {
    setSelectedVideo(null);
  }, [userKey, isAdmin]);

  useEffect(() => {
    const fetchPublicAndCloud = async () => {
      const mergedRemote = [];
      try {
        const cloudRes = await fetch(`${CLOUD_SYNC_URL}?type=videos`);
        if (cloudRes.ok) {
          const cloudJson = await cloudRes.json();
          if (cloudJson && cloudJson.ok && Array.isArray(cloudJson.items)) {
            mergedRemote.push(...cloudJson.items.filter(v => v && v.url));
          }
        }
      } catch (e) {
        console.warn('Cloud MathVideos fetch skipped:', e);
      }
      try {
        const base = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '') + '/';
        const res = await fetch(`${base}mathVideos.json?t=${Date.now()}`);
        if (res.ok) {
          const list = await res.json();
          if (Array.isArray(list)) {
            mergedRemote.push(...list.filter(v => v && v.url));
          }
        }
      } catch (e) {
        console.warn('mathVideos.json fetch skipped:', e);
      }
      if (mergedRemote.length > 0) {
        setPublicVideos(mergedRemote);
      }
    };
    fetchPublicAndCloud();
  }, []);

  const parseTargetStudents = (raw) => {
    const s = String(raw || '').trim();
    if (!s || s === '전체' || s === '공통') return [];
    return s.split(/[,，、]+/).map(x => x.trim()).filter(Boolean);
  };

  const isCommonVideo = (v) => parseTargetStudents(v?.student).length === 0;

  // 공통 영상 + (개인/다중 지정 영상은 대상 학생 본인 및 운영자만 열람)
  const allVideos = useMemo(() => {
    const map = new Map();
    localVideos.forEach(v => map.set(String(v.id), { ...v, isLocal: true }));
    publicVideos.forEach(v => {
      if (!map.has(String(v.id))) map.set(String(v.id), { ...v, isLocal: false });
    });
    const combined = Array.from(map.values());
    if (isAdmin) return combined;
    return combined.filter(v => {
      const targets = parseTargetStudents(v?.student);
      if (targets.length === 0) return true;
      return Boolean(userKey) && targets.includes(userKey);
    });
  }, [localVideos, publicVideos, isAdmin, userKey]);

  const adminStudentList = useMemo(() => {
    if (!isAdmin) return [];
    const set = new Set();
    let hasCommon = false;
    allVideos.forEach(v => {
      const targets = parseTargetStudents(v?.student);
      if (targets.length === 0) {
        hasCommon = true;
      } else {
        targets.forEach(name => set.add(name));
      }
    });
    const list = ['전체'];
    if (hasCommon) list.push('공통');
    return [...list, ...Array.from(set)];
  }, [allVideos, isAdmin]);

  const filteredVideos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allVideos.filter(v => {
      if (isAdmin && studentFilter !== '전체') {
        const targets = parseTargetStudents(v?.student);
        if (studentFilter === '공통') {
          if (targets.length > 0) return false;
        } else if (!targets.includes(studentFilter)) {
          return false;
        }
      }
      if (!isAdmin && scopeFilter !== '전체') {
        if (scopeFilter === '공통' && !isCommonVideo(v)) return false;
        if (scopeFilter === '개인' && isCommonVideo(v)) return false;
      }
      if (subjectFilter !== '전체' && v.subject !== subjectFilter) return false;
      if (!q) return true;
      return (
        (v.title || '').toLowerCase().includes(q) ||
        (v.unit || '').toLowerCase().includes(q) ||
        (v.subject || '').toLowerCase().includes(q) ||
        (v.student || '').toLowerCase().includes(q) ||
        (v.note || '').toLowerCase().includes(q)
      );
    });
  }, [allVideos, isAdmin, studentFilter, scopeFilter, subjectFilter, searchQuery]);

  // Auto-select first video if none selected
  useEffect(() => {
    if (!selectedVideo && filteredVideos.length > 0) {
      setSelectedVideo(filteredVideos[0]);
    }
  }, [filteredVideos, selectedVideo]);

  const handleAddVideo = (e) => {
    e.preventDefault();
    const trimmedUrl = newUrl.trim();
    if (!trimmedUrl) {
      alert('유튜브 또는 영상 URL을 입력해 주세요.');
      return;
    }
    const parsed = parseVideoUrl(trimmedUrl);
    if (!parsed) {
      alert('올바른 URL 형식이 아닙니다.');
      return;
    }
    const ownerStudent = isAdmin
      ? (newTargetStudent.trim() || '공통')
      : (userKey || 'guest');

    if (!isAdmin && !userKey) {
      alert('로그인 후 본인 전용 영상을 등록할 수 있습니다.');
      return;
    }

    const entry = {
      id: `vid-${Date.now()}`,
      student: ownerStudent,
      title: newTitle.trim() || `${newSubject} ${newUnit ? `- ${newUnit}` : '개념 강의'}`,
      subject: newSubject,
      unit: newUnit.trim(),
      url: trimmedUrl,
      note: newNote.trim(),
      createdAt: new Date().toISOString().slice(0, 10),
      isLocal: true
    };
    const nextLocal = [entry, ...localVideos];
    setLocalVideos(nextLocal);
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(nextLocal));
    } catch {}
    // 구글 시트 클라우드 실시간 저장 (재로그인·타 기기 반영)
    fetch(CLOUD_SYNC_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ type: 'videos', action: 'add', ...entry })
    }).catch(() => {});
    setSelectedVideo(entry);
    setNewUrl('');
    setNewTitle('');
    setNewUnit('');
    setNewNote('');
    setShowAddForm(false);
  };

  const handleQuickPlay = (e) => {
    e.preventDefault();
    const trimmed = quickUrl.trim();
    if (!trimmed) return;
    const parsed = parseVideoUrl(trimmed);
    if (!parsed) return;
    setSelectedVideo({
      id: `quick-${Date.now()}`,
      title: `바로 재생 (${parsed.provider})`,
      subject: '바로 재생',
      unit: '',
      url: trimmed,
      note: ''
    });
  };

  const handleDeleteLocal = (id, e) => {
    e.stopPropagation();
    if (!window.confirm('이 영상을 목록에서 영구 삭제할까요? (구글 시트에서도 삭제됩니다)')) return;
    const nextLocal = localVideos.filter(v => String(v.id) !== String(id));
    setLocalVideos(nextLocal);
    setPublicVideos(prev => prev.filter(v => String(v.id) !== String(id)));
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(nextLocal));
    } catch {}
    fetch(CLOUD_SYNC_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ type: 'videos', action: 'delete', id })
    }).catch(() => {});
    if (selectedVideo && String(selectedVideo.id) === String(id)) {
      setSelectedVideo(null);
    }
  };

  const activeEmbed = selectedVideo ? parseVideoUrl(selectedVideo.url) : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {/* 상단 헤더 & 바로 재생 바 */}
      <div style={{
        padding: '16px 20px',
        borderRadius: '14px',
        background: 'linear-gradient(135deg, rgba(30,58,138,0.4) 0%, rgba(17,24,39,0.95) 100%)',
        border: '1px solid rgba(96,165,250,0.3)'
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '12px' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: '18px', fontWeight: '800', color: '#F8FAFC', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <span>🎬</span>
              <span>수학학습 영상 강의실</span>
              <span style={{ fontSize: '11.5px', fontWeight: '700', padding: '2px 8px', borderRadius: '999px', backgroundColor: 'rgba(59,130,246,0.2)', color: '#93C5FD', border: '1px solid rgba(59,130,246,0.35)' }}>
                모바일 · PC
              </span>
              <span style={{ fontSize: '11.5px', fontWeight: '700', padding: '2px 8px', borderRadius: '999px', backgroundColor: 'rgba(245,158,11,0.16)', color: '#FBBF24', border: '1px solid rgba(245,158,11,0.35)' }}>
                🔒 {isAdmin ? '운영자 전체 관리' : `공통 + ${userKey || '본인'} 맞춤`}
              </span>
            </h2>
            <p style={{ margin: '4px 0 0 0', fontSize: '12.5px', color: '#94A3B8' }}>
              유튜브·구글 드라이브 등 강의 URL을 붙여넣으면 화면에서 바로 재생됩니다.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAddForm(v => !v)}
            style={{
              padding: '9px 16px',
              borderRadius: '10px',
              border: 'none',
              backgroundColor: showAddForm ? '#334155' : '#2563EB',
              color: '#FFFFFF',
              fontWeight: '700',
              fontSize: '13.5px',
              cursor: 'pointer'
            }}
          >
            {showAddForm ? '✕ 닫기' : '+ 영상 목록에 추가'}
          </button>
        </div>

        {/* URL 바로 재생 입력창 */}
        <form onSubmit={handleQuickPlay} style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <input
            type="text"
            value={quickUrl}
            onChange={e => setQuickUrl(e.target.value)}
            placeholder="유튜브 URL을 붙여넣고 '바로 재생'을 누르세요 (예: https://youtu.be/...)"
            style={{
              flex: '1 1 200px',
              minWidth: 0,
              padding: '10px 14px',
              borderRadius: '10px',
              border: '1px solid #334155',
              backgroundColor: '#0F172A',
              color: '#F8FAFC',
              fontSize: '13.5px',
              outline: 'none'
            }}
          />
          <button
            type="submit"
            style={{
              padding: '10px 18px',
              borderRadius: '10px',
              border: 'none',
              backgroundColor: '#EF4444',
              color: '#FFFFFF',
              fontWeight: '800',
              fontSize: '13.5px',
              cursor: 'pointer',
              whiteSpace: 'nowrap'
            }}
          >
            ▶ 바로 재생
          </button>
        </form>
      </div>

      {/* 영상 목록 추가 폼 */}
      {showAddForm && (
        <form onSubmit={handleAddVideo} style={{
          padding: '18px',
          borderRadius: '14px',
          backgroundColor: '#141927',
          border: '1px solid rgba(59,130,246,0.45)',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: '12px'
        }}>
          <div style={{ gridColumn: '1 / -1' }}>
            <label style={{ display: 'block', fontSize: '12px', color: '#94A3B8', marginBottom: '4px' }}>유튜브 / 영상 URL *</label>
            <input
              type="text"
              required
              value={newUrl}
              onChange={e => setNewUrl(e.target.value)}
              placeholder="https://www.youtube.com/watch?v=... 또는 https://youtu.be/..."
              style={{
                width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: '8px',
                border: '1px solid #334155', backgroundColor: '#0F172A', color: '#F8FAFC', fontSize: '13.5px'
              }}
            />
          </div>
          {isAdmin && (
            <div>
              <label style={{ display: 'block', fontSize: '12px', color: '#FBBF24', marginBottom: '4px' }}>공개 대상 (비우면 공통 / 여러 명은 쉼표로 구분)</label>
              <input
                type="text"
                value={newTargetStudent}
                onChange={e => setNewTargetStudent(e.target.value)}
                placeholder="비우면 공통 · 예: 이윤성, 이지성"
                style={{
                  width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: '8px',
                  border: '1px solid rgba(245,158,11,0.45)', backgroundColor: '#0F172A', color: '#F8FAFC', fontSize: '13.5px'
                }}
              />
            </div>
          )}
          <div>
            <label style={{ display: 'block', fontSize: '12px', color: '#94A3B8', marginBottom: '4px' }}>강의 제목</label>
            <input
              type="text"
              value={newTitle}
              onChange={e => setNewTitle(e.target.value)}
              placeholder="예: 대수 지수함수 핵심 개념 정리"
              style={{
                width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: '8px',
                border: '1px solid #334155', backgroundColor: '#0F172A', color: '#F8FAFC', fontSize: '13.5px'
              }}
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: '12px', color: '#94A3B8', marginBottom: '4px' }}>과목</label>
            <select
              value={newSubject}
              onChange={e => setNewSubject(e.target.value)}
              style={{
                width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: '8px',
                border: '1px solid #334155', backgroundColor: '#0F172A', color: '#F8FAFC', fontSize: '13.5px'
              }}
            >
              {SUBJECT_TABS.filter(s => s !== '전체').map(s => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
          <div>
            <label style={{ display: 'block', fontSize: '12px', color: '#94A3B8', marginBottom: '4px' }}>단원 / 태그 (선택)</label>
            <input
              type="text"
              value={newUnit}
              onChange={e => setNewUnit(e.target.value)}
              placeholder="예: 1단원 다항식 / 중간고사 대비"
              style={{
                width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: '8px',
                border: '1px solid #334155', backgroundColor: '#0F172A', color: '#F8FAFC', fontSize: '13.5px'
              }}
            />
          </div>
          <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              style={{
                padding: '9px 16px', borderRadius: '8px', border: '1px solid #334155',
                backgroundColor: '#1E293B', color: '#CBD5E1', fontWeight: '600', cursor: 'pointer'
              }}
            >
              취소
            </button>
            <button
              type="submit"
              style={{
                padding: '9px 18px', borderRadius: '8px', border: 'none',
                backgroundColor: '#10B981', color: '#FFFFFF', fontWeight: '800', cursor: 'pointer'
              }}
            >
              💾 저장 및 재생
            </button>
          </div>
        </form>
      )}

      {/* 와이드 영상 플레이어 */}
      {activeEmbed ? (
        <div style={{
          borderRadius: '14px',
          overflow: 'hidden',
          backgroundColor: '#0B101D',
          border: '1px solid #263047'
        }}>
          <div style={{ position: 'relative', width: '100%', paddingTop: '56.25%', backgroundColor: '#000' }}>
            <iframe
              key={activeEmbed.embedUrl}
              src={activeEmbed.embedUrl}
              title={selectedVideo.title || '수학학습 영상'}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: '100%',
                border: 'none'
              }}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
            />
          </div>
          <div style={{
            padding: '14px 18px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '10px',
            borderTop: '1px solid #1E293B'
          }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                <span style={{
                  fontSize: '11.5px', fontWeight: '700', padding: '2px 8px', borderRadius: '6px',
                  backgroundColor: 'rgba(59,130,246,0.2)', color: '#93C5FD'
                }}>
                  {selectedVideo.subject || '수학'}
                </span>
                {selectedVideo.unit && (
                  <span style={{ fontSize: '12px', color: '#94A3B8' }}>{selectedVideo.unit}</span>
                )}
                <span style={{ fontSize: '11px', color: '#64748B' }}>({activeEmbed.provider})</span>
              </div>
              <div style={{ fontSize: '16px', fontWeight: '800', color: '#F8FAFC' }}>
                {selectedVideo.title}
              </div>
              {selectedVideo.note && (
                <div style={{ fontSize: '12.5px', color: '#94A3B8', marginTop: '4px' }}>{selectedVideo.note}</div>
              )}
            </div>
            <a
              href={activeEmbed.originalUrl}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                padding: '8px 14px',
                borderRadius: '8px',
                border: '1px solid #334155',
                backgroundColor: '#1E293B',
                color: '#E2E8F0',
                fontSize: '12.5px',
                fontWeight: '700',
                textDecoration: 'none'
              }}
            >
              ↗ 새 창에서 열기
            </a>
          </div>
        </div>
      ) : (
        <div style={{
          padding: '44px 20px',
          borderRadius: '14px',
          backgroundColor: '#141927',
          border: '1px dashed #334155',
          textAlign: 'center',
          color: '#94A3B8'
        }}>
          <div style={{ fontSize: '36px', marginBottom: '10px' }}>🎬</div>
          <div style={{ fontSize: '15px', fontWeight: '700', color: '#E2E8F0', marginBottom: '6px' }}>
            재생할 영상을 선택하거나 상단에 유튜브 URL을 입력해 주세요
          </div>
          <div style={{ fontSize: '12.5px' }}>
            YouTube 일반 링크 · 짧은 링크(youtu.be) · Shorts · 재생목록 · Google Drive 영상을 모두 지원합니다.
          </div>
        </div>
      )}

      {/* 과목별 탭 + 검색 + 한 줄 강의 목록 */}
      <div style={{
        padding: '16px',
        borderRadius: '14px',
        backgroundColor: '#141927',
        border: '1px solid #263047'
      }}>
        {!isAdmin && (
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px', marginBottom: '10px', paddingBottom: '10px', borderBottom: '1px solid #1E293B' }}>
            {[
              { id: '전체', label: '전체 보기' },
              { id: '개인', label: `🔒 ${userKey || '내'} 맞춤 영상` },
              { id: '공통', label: '🌐 공통 영상' }
            ].map(tab => {
              const active = scopeFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setScopeFilter(tab.id)}
                  style={{
                    padding: '5px 12px',
                    borderRadius: '999px',
                    border: active ? '1px solid #38BDF8' : '1px solid #263047',
                    backgroundColor: active ? 'rgba(56,189,248,0.18)' : '#0F172A',
                    color: active ? '#7DD3FC' : '#94A3B8',
                    fontSize: '12px',
                    fontWeight: active ? '700' : '500',
                    cursor: 'pointer'
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        )}
        {isAdmin && adminStudentList.length > 1 && (
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px', marginBottom: '10px', paddingBottom: '10px', borderBottom: '1px solid #1E293B' }}>
            <span style={{ fontSize: '12px', color: '#FBBF24', fontWeight: '700', marginRight: '4px' }}>👤 학생별 보기:</span>
            {adminStudentList.map(st => {
              const active = studentFilter === st;
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStudentFilter(st)}
                  style={{
                    padding: '4px 10px',
                    borderRadius: '999px',
                    border: active ? '1px solid #F59E0B' : '1px solid #263047',
                    backgroundColor: active ? 'rgba(245,158,11,0.2)' : '#0F172A',
                    color: active ? '#FBBF24' : '#94A3B8',
                    fontSize: '12px',
                    fontWeight: active ? '700' : '500',
                    cursor: 'pointer'
                  }}
                >
                  {st}
                </button>
              );
            })}
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '12px' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
            {SUBJECT_TABS.map(tab => {
              const active = subjectFilter === tab;
              return (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setSubjectFilter(tab)}
                  style={{
                    padding: '6px 12px',
                    borderRadius: '999px',
                    border: active ? '1px solid #3B82F6' : '1px solid #263047',
                    backgroundColor: active ? 'rgba(59,130,246,0.22)' : '#0F172A',
                    color: active ? '#93C5FD' : '#94A3B8',
                    fontSize: '12.5px',
                    fontWeight: active ? '700' : '500',
                    cursor: 'pointer'
                  }}
                >
                  {tab}
                </button>
              );
            })}
          </div>
          <input
            type="text"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="강의 제목·단원 검색..."
            style={{
              padding: '7px 12px',
              borderRadius: '8px',
              border: '1px solid #334155',
              backgroundColor: '#0F172A',
              color: '#F8FAFC',
              fontSize: '12.5px',
              width: '210px'
            }}
          />
        </div>

        {filteredVideos.length === 0 ? (
          <div style={{ padding: '24px', textAlign: 'center', color: '#64748B', fontSize: '13px' }}>
            등록된 강의 영상이 없습니다. 상단 <strong>+ 영상 목록에 추가</strong> 버튼으로 유튜브 URL을 등록해 보세요!
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', borderTop: '1px solid #1E293B' }}>
            {filteredVideos.map((v, idx) => {
              const isSelected = selectedVideo && String(selectedVideo.id) === String(v.id);
              const parsed = parseVideoUrl(v.url);
              return (
                <div
                  key={v.id || idx}
                  onClick={() => setSelectedVideo(v)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                    padding: '11px 12px',
                    borderBottom: '1px solid #1E293B',
                    backgroundColor: isSelected ? 'rgba(59,130,246,0.14)' : 'transparent',
                    cursor: 'pointer',
                    transition: 'background-color 0.15s'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
                    <span style={{ fontSize: '14px', color: isSelected ? '#60A5FA' : '#64748B' }}>
                      {isSelected ? '▶' : '🎬'}
                    </span>
                    {isCommonVideo(v) ? (
                      <span style={{
                        fontSize: '11px', fontWeight: '700', padding: '2px 7px', borderRadius: '6px',
                        backgroundColor: 'rgba(16,185,129,0.16)', color: '#34D399', whiteSpace: 'nowrap'
                      }}>
                        🌐 공통
                      </span>
                    ) : (
                      <span style={{
                        fontSize: '11px', fontWeight: '700', padding: '2px 7px', borderRadius: '6px',
                        backgroundColor: 'rgba(245,158,11,0.16)', color: '#FBBF24', whiteSpace: 'nowrap'
                      }}>
                        🔒 {v.student}
                      </span>
                    )}
                    <span style={{
                      fontSize: '11.5px', fontWeight: '700', padding: '2px 7px', borderRadius: '6px',
                      backgroundColor: '#1E293B', color: '#93C5FD', whiteSpace: 'nowrap'
                    }}>
                      {v.subject || '수학'}
                    </span>
                    {v.unit && (
                      <span style={{ fontSize: '12px', color: '#94A3B8', whiteSpace: 'nowrap' }}>
                        [{v.unit}]
                      </span>
                    )}
                    <span style={{
                      fontSize: '13.5px',
                      fontWeight: isSelected ? '800' : '600',
                      color: isSelected ? '#FFFFFF' : '#E2E8F0',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap'
                    }}>
                      {v.title}
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                    {parsed && (
                      <span style={{ fontSize: '11px', color: '#64748B' }}>{parsed.provider}</span>
                    )}
                    {(isAdmin || v.isLocal || (userKey && (v.student || '').trim() === userKey)) && (
                      <button
                        type="button"
                        onClick={(e) => handleDeleteLocal(v.id, e)}
                        style={{
                          padding: '3px 8px',
                          borderRadius: '6px',
                          border: '1px solid rgba(239,68,68,0.35)',
                          backgroundColor: 'rgba(239,68,68,0.12)',
                          color: '#F87171',
                          fontSize: '11px',
                          cursor: 'pointer'
                        }}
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
      </div>
    </div>
  );
}
