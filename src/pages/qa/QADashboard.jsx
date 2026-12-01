import React, { useState, useEffect } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import ReactMarkdown from 'react-markdown';
import { fetchQAQueue, fetchQAApproved, submitQADecision, downloadStoryEvidenceBlob, resyncQAStory } from '../../services/api';
import { DashboardLayout } from '../../layouts/DashboardLayout';
import { useDialog } from '../../contexts/DialogContext';
import PipelineLogsPanel from '../../components/PipelineLogsPanel';
import EvidenceModal from '../../components/EvidenceModal';
import LoadingSpinner from '../../components/LoadingSpinner';
import PRConversationSection from '../../components/PRConversationSection';
import { 
  Search, RefreshCw, CheckCircle, CheckCircle2, AlertTriangle, 
  XCircle, Check, X, ExternalLink, Calendar, GitPullRequest, 
  GitBranch, Eye, Terminal, FileText, UserCheck, MessageSquare, Download,
  History, ChevronLeft, ChevronRight
} from 'lucide-react';

import '../../styles/dashboard.css';

function renderAcceptanceCriteria(acText) {
  if (!acText || !acText.trim()) {
    return <span style={{ color: 'var(--da-muted)', fontStyle: 'italic' }}>No acceptance criteria provided.</span>;
  }

  const hasAcItems = /(?:AC\d+|Technical Constraints)/i.test(acText);
  if (hasAcItems) {
    const parts = acText.split(/(?=\b(?:AC\d+|Technical Constraints)\b)/i).filter(p => p.trim());
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
        {parts.map((part, idx) => {
          const trimmed = part.trim();
          const match = trimmed.match(/^((?:AC\d+|Technical Constraints)[^—\-:\n]*[—\-:]?)\s*(.*)/is);
          if (match) {
            const label = match[1].trim();
            const body = match[2].trim();
            const isConstraint = /technical constraints/i.test(label);
            return (
              <div 
                key={idx} 
                style={{ 
                  background: isConstraint ? 'rgba(239, 68, 68, 0.06)' : 'var(--da-bg, #ffffff)', 
                  border: isConstraint ? '1px solid rgba(239, 68, 68, 0.25)' : '1px solid var(--da-border, #e2e8f0)', 
                  borderRadius: '6px', 
                  padding: '0.65rem 0.85rem',
                  fontSize: '0.82rem',
                  lineHeight: 1.55,
                  color: 'var(--da-text, #1e293b)'
                }}
              >
                <div style={{ 
                  fontWeight: 700, 
                  color: isConstraint ? 'var(--da-danger, #ef4444)' : 'var(--da-accent, #FF5A14)',
                  marginBottom: body ? '0.35rem' : 0,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}>
                  <span style={{ 
                    background: isConstraint ? 'rgba(239, 68, 68, 0.12)' : 'rgba(255, 90, 20, 0.12)', 
                    padding: '2px 8px', 
                    borderRadius: '4px',
                    fontSize: '0.75rem',
                    fontWeight: 700 
                  }}>
                    {label}
                  </span>
                </div>
                {body && <div style={{ whiteSpace: 'pre-wrap', color: 'var(--da-text, #334155)' }}>{body}</div>}
              </div>
            );
          }
          return (
            <div key={idx} style={{ whiteSpace: 'pre-wrap', color: 'var(--da-text, #334155)', fontSize: '0.82rem' }}>
              {trimmed}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div style={{ whiteSpace: 'pre-wrap', color: 'var(--da-text, #334155)', fontSize: '0.84rem', lineHeight: 1.6 }}>
      {acText}
    </div>
  );
}

export default function QADashboard() {
  const { user } = useAuth();
  const { showConfirm, showAlert } = useDialog();

  // Tab state
  const [tab, setTab] = useState('queue'); // 'queue' | 'history'
  const [currentPage, setCurrentPage] = useState(1);
  const ITEMS_PER_PAGE = 5;

  // Queue state
  const [queue, setQueue] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(null);

  // Approved / History stories state
  const [approvedList, setApprovedList] = useState([]);
  const [loadingApproved, setLoadingApproved] = useState(false);
  const [approvedSearch, setApprovedSearch] = useState('');
  const [selectedApproved, setSelectedApproved] = useState(null);
  const [historyFilter, setHistoryFilter] = useState('approved'); // 'approved' or 'rejected'

  // Reject modal state
  const [rejectModal, setRejectModal] = useState(false);
  const [rejectComment, setRejectComment] = useState('');

  // Approve modal state
  const [approveModal, setApproveModal] = useState(false);
  const [approveComment, setApproveComment] = useState('Approved by QA Reviewer — verified all acceptance criteria.');
  const [submitting, setSubmitting] = useState(false);

  // Pipeline logs modal state
  const [logsPanelStory, setLogsPanelStory] = useState(null);

  // Evidence modal state
  const [evidenceModalStory, setEvidenceModalStory] = useState(null);
  const [downloadingEvidencePdf, setDownloadingEvidencePdf] = useState(false);

  // Merge conflict & re-sync state
  const [conflictData, setConflictData] = useState(null);
  const [resyncing, setResyncing] = useState(false);

  // Selected PR targets to merge when approving (default: all linked PRs)
  const [mergeTargets, setMergeTargets] = useState([]);

  useEffect(() => {
    if (!selected?.pr) {
      setMergeTargets([]);
      return;
    }
    const defaults = [];
    if (selected.pr.pr_number && selected.pr.pr_url && selected.pr.pr_url !== 'skipped') {
      defaults.push('primary');
    }
    if (selected.pr.secondary_pr_number && selected.pr.secondary_pr_url && selected.pr.secondary_pr_url !== 'skipped') {
      defaults.push('secondary');
    }
    setMergeTargets(defaults);
  }, [selected]);

  // Reset pagination when tab or history filter changes
  useEffect(() => {
    setCurrentPage(1);
  }, [tab, historyFilter, approvedSearch]);

  const handleQuickDownloadPdf = async (e, story) => {
    if (e && e.stopPropagation) e.stopPropagation();
    if (!story) return;
    try {
      setDownloadingEvidencePdf(true);
      const response = await downloadStoryEvidenceBlob(story.id, 'pdf');
      const blob = new Blob([response.data], { type: 'application/pdf' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const key = story.jira_story_key || story.external_task_id || `story_${story.id}`;
      a.download = `evidence_${key}.pdf`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
    } catch (err) {
      console.error('Quick PDF download failed:', err);
      showAlert(`Failed to download PDF: ${err.response?.data?.error || err.message || 'Error'}`);
    } finally {
      setDownloadingEvidencePdf(false);
    }
  };


  useEffect(() => {
    loadQueue();
    loadApproved();
  }, []);

  async function loadQueue() {
    try {
      setLoading(true);
      setError(null);
      const data = await fetchQAQueue();
      setQueue(data || []);
    } catch (e) {
      setError(e.response?.data?.error || 'Failed to load QA queue.');
    } finally {
      setLoading(false);
    }
  }

  async function loadApproved() {
    try {
      setLoadingApproved(true);
      const data = await fetchQAApproved();
      setApprovedList(data || []);
    } catch (e) {
      console.error('Failed to load approved stories:', e);
    } finally {
      setLoadingApproved(false);
    }
  }

  async function handleApproveSubmit(story) {
    setSubmitting(true);
    setError(null);
    try {
      const commentToSend = approveComment.trim() || 'Approved by QA Reviewer — verified all acceptance criteria.';
      await submitQADecision(story.id, 'approved', commentToSend, mergeTargets);
      showAlert(`"${story.title}" approved and merged. Story marked DONE.`);
      setSelected(null);
      setApproveModal(false);
      setConflictData(null);
      loadQueue();
      loadApproved();
    } catch (e) {
      const errRes = e.response?.data;
      if (errRes && (e.response?.status === 409 || errRes.can_resync)) {
        setConflictData(errRes);
      }
      setError(errRes?.details || errRes?.error || errRes?.message || 'Approval failed.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResync(story) {
    setResyncing(true);
    setError(null);
    try {
      const res = await resyncQAStory(story.id);
      showAlert(res.message || 'Feature branch re-synced successfully with base branch. You can now retry Approve & Merge.');
      setConflictData(null);
      loadQueue();
    } catch (e) {
      setError(e.response?.data?.error || 'Re-sync failed. Please click Reject (Rework) to return the story to developer.');
    } finally {
      setResyncing(false);
    }
  }

  async function handleRejectSubmit(story) {
    if (!rejectComment.trim()) {
      setError('Please enter rejection comments to help the team rework.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await submitQADecision(story.id, 'rejected', rejectComment);
      showAlert(`"${story.title}" rejected. Story returned to TO-DO for rework.`);
      setRejectModal(false);
      setRejectComment('');
      setSelected(null);
      loadQueue();
    } catch (e) {
      setError(e.response?.data?.error || 'Rejection failed.');
    } finally {
      setSubmitting(false);
    }
  }

  // Filtered approved items based on search and decision toggle
  const filteredApproved = approvedList.filter(item => {
    // 1. Filter by toggle
    if (item.decision !== historyFilter) return false;

    // 2. Filter by search
    if (!approvedSearch.trim()) return true;
    const q = approvedSearch.toLowerCase().trim();
    const storyTitle = (item.story?.title || item.title || '').toLowerCase();
    const storyKey = (item.story?.jira_story_key || item.jira_story_key || '').toLowerCase();
    const reviewerName = (item.reviewer?.name || item.reviewer?.email || '').toLowerCase();
    const branch = (item.pr?.branch_name || item.story?.source_branch || '').toLowerCase();
    const comments = (item.comments || '').toLowerCase();
    return (
      storyTitle.includes(q) ||
      storyKey.includes(q) ||
      reviewerName.includes(q) ||
      branch.includes(q) ||
      comments.includes(q)
    );
  });

  // Pagination logic
  const currentList = tab === 'queue' ? queue : filteredApproved;
  const totalPages = Math.max(1, Math.ceil(currentList.length / ITEMS_PER_PAGE));
  const safeCurrentPage = Math.min(Math.max(1, currentPage), totalPages);
  
  const paginatedQueue = tab === 'queue' ? queue.slice((safeCurrentPage - 1) * ITEMS_PER_PAGE, safeCurrentPage * ITEMS_PER_PAGE) : [];
  const paginatedApproved = tab === 'history' || tab === 'approved' ? filteredApproved.slice((safeCurrentPage - 1) * ITEMS_PER_PAGE, safeCurrentPage * ITEMS_PER_PAGE) : [];

  const renderPagination = () => {
    if (currentList.length === 0) return null;
    return (
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.9rem 1.25rem',
        flexWrap: 'wrap', gap: '0.75rem', borderTop: '1px solid var(--da-border)', background: 'var(--da-surface)',
        borderBottomLeftRadius: 'var(--da-radius)', borderBottomRightRadius: 'var(--da-radius)',
        fontSize: '0.82rem', color: 'var(--da-muted)'
      }}>
        <div>
          Showing <span style={{ fontWeight: 600, color: 'var(--da-text)' }}>
            {Math.min((safeCurrentPage - 1) * ITEMS_PER_PAGE + 1, currentList.length)}
          </span> to <span style={{ fontWeight: 600, color: 'var(--da-text)' }}>
            {Math.min(safeCurrentPage * ITEMS_PER_PAGE, currentList.length)}
          </span> of <span style={{ fontWeight: 600, color: 'var(--da-text)' }}>
            {currentList.length}
          </span> stories
        </div>
        {totalPages > 1 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <button type="button" className="da-btn" disabled={safeCurrentPage === 1}
              onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
              style={{
                borderRadius: '24px', padding: '0.35rem 0.85rem', fontSize: '0.78rem', display: 'inline-flex', alignItems: 'center', gap: '4px',
                background: 'var(--da-surface-2)', border: '1px solid var(--da-border)',
                color: safeCurrentPage === 1 ? 'var(--da-muted)' : 'var(--da-text)',
                cursor: safeCurrentPage === 1 ? 'not-allowed' : 'pointer', opacity: safeCurrentPage === 1 ? 0.45 : 1, transition: 'all 0.15s ease'
              }}>
              <ChevronLeft size={14} /> Prev
            </button>
            {Array.from({ length: totalPages }, (_, i) => i + 1).map(pageNum => {
              const isActive = pageNum === safeCurrentPage;
              return (
                <button key={pageNum} type="button" onClick={() => setCurrentPage(pageNum)}
                  style={{
                    width: '32px', height: '32px', borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    fontSize: '0.82rem', fontWeight: isActive ? 700 : 500,
                    border: isActive ? '1px solid var(--da-accent, #FF5A14)' : '1px solid var(--da-border)',
                    background: isActive ? 'var(--da-accent, #FF5A14)' : 'var(--da-surface-2)',
                    color: isActive ? '#FFFFFF' : 'var(--da-text)', cursor: 'pointer',
                    boxShadow: isActive ? '0 2px 8px rgba(255, 90, 20, 0.35)' : 'none', transition: 'all 0.15s ease'
                  }}>
                  {pageNum}
                </button>
              );
            })}
            <button type="button" className="da-btn" disabled={safeCurrentPage === totalPages}
              onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
              style={{
                borderRadius: '24px', padding: '0.35rem 0.85rem', fontSize: '0.78rem', display: 'inline-flex', alignItems: 'center', gap: '4px',
                background: 'var(--da-surface-2)', border: '1px solid var(--da-border)',
                color: safeCurrentPage === totalPages ? 'var(--da-muted)' : 'var(--da-text)',
                cursor: safeCurrentPage === totalPages ? 'not-allowed' : 'pointer', opacity: safeCurrentPage === totalPages ? 0.45 : 1, transition: 'all 0.15s ease'
              }}>
              Next <ChevronRight size={14} />
            </button>
          </div>
        )}
      </div>
    );
  };

  const tabs = [
    { 
      id: 'queue', 
      label: (
        <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <Search size={16} /> QA Queue
          {queue.length > 0 && (
            <span 
              className="da-badge" 
              style={{ background: 'rgba(255, 90, 20, 0.15)', color: 'var(--da-accent)', padding: '1px 6px', fontSize: '0.7rem' }}
            >
              {queue.length}
            </span>
          )}
        </span>
      ) 
    },
    { 
      id: 'approved', 
      label: (
        <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <History size={16} color="var(--da-accent)" /> QA History
          {approvedList.length > 0 && (
            <span 
              className="da-badge" 
              style={{ background: 'rgba(34, 197, 94, 0.15)', color: 'var(--da-success)', padding: '1px 6px', fontSize: '0.7rem' }}
            >
              {approvedList.length}
            </span>
          )}
        </span>
      ) 
    }
  ];

  return (
    <DashboardLayout 
      title="QA Reviewer"
      personaClass="qa"
      tabs={tabs}
      activeTab={tab}
      onTabChange={setTab}
    >
      <div className="da-body">
        {error && <div className="da-alert error"><AlertTriangle size={16} /> {error}</div>}

        {/* Stats Summary */}
        <div className="da-stats-grid" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
          <div 
            className="da-stat-card" 
            onClick={() => setTab('queue')} 
            style={{ cursor: 'pointer', border: tab === 'queue' ? '1px solid var(--da-accent)' : undefined }}
            title="View Awaiting Review"
          >
            <div className="da-stat-label">Awaiting Review</div>
            <div className="da-stat-value yellow">{queue.length}</div>
          </div>
          <div 
            className="da-stat-card" 
            onClick={() => { setTab('approved'); setHistoryFilter('approved'); }} 
            style={{ cursor: 'pointer', border: tab === 'approved' && historyFilter === 'approved' ? '1px solid var(--da-success)' : undefined }}
            title="View Approved Stories"
          >
            <div className="da-stat-label">Approved</div>
            <div className="da-stat-value green">{approvedList.filter(item => item.decision === 'approved').length}</div>
          </div>
          <div 
            className="da-stat-card" 
            onClick={() => { setTab('approved'); setHistoryFilter('rejected'); }} 
            style={{ cursor: 'pointer', border: tab === 'approved' && historyFilter === 'rejected' ? '1px solid var(--da-danger)' : undefined }}
            title="View Rejected Stories"
          >
            <div className="da-stat-label">Rejected</div>
            <div className="da-stat-value red" style={{ color: 'var(--da-danger)' }}>{approvedList.filter(item => item.decision === 'rejected').length}</div>
          </div>
          <div 
            className="da-stat-card"
            onClick={() => setTab('approved')} 
            style={{ cursor: 'pointer' }}
          >
            <div className="da-stat-label">Total QA History</div>
            <div className="da-stat-value">{approvedList.length}</div>
          </div>
        </div>

        {/* ── TAB 1: QA QUEUE ── */}
        {tab === 'queue' && (
          <>
          <div style={{ marginTop: '1.5rem' }}>
            <div className="da-section">
              <div className="da-section-header">
                <span className="da-section-title" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <Search size={20} /> QA Review Queue
                </span>
                <button className="da-btn da-btn-ghost" onClick={loadQueue}>
                  <RefreshCw size={14} /> Refresh
                </button>
              </div>

              {loading ? (
                <LoadingSpinner text="Loading queue…" size="md" />
              ) : queue.length === 0 ? (
                <div className="da-empty">
                  <div className="da-empty-icon"><CheckCircle size={48} /></div>
                  <h3>Queue is clear!</h3>
                  <p>No stories are awaiting QA review.</p>
                  {approvedList.length > 0 && (
                    <button 
                      className="da-btn da-btn-primary" 
                      style={{ marginTop: '1rem' }} 
                      onClick={() => setTab('approved')}
                    >
                      <CheckCircle2 size={16} /> View Approved Stories ({approvedList.length})
                    </button>
                  )}
                </div>
              ) : (
                <div className="da-table-wrap">
                  <table className="da-table">
                    <thead>
                      <tr>
                        <th>Story</th>
                        <th style={{ whiteSpace: 'nowrap' }}>Branch</th>
                        <th style={{ whiteSpace: 'nowrap' }}>Pull Request</th>
                        <th style={{ whiteSpace: 'nowrap' }}>Priority</th>
                        <th style={{ whiteSpace: 'nowrap' }}>Iteration</th>
                        <th style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {paginatedQueue.map(story => {
                        const jiraKey = story.jira_story_key;
                        const branch = story.pr?.branch_name || story.current_branch || story.source_branch || 'main';
                        const priority = story.priority || (story.repository_details && story.repository_details[0]?.priority) || 'Medium';
                        const priorityColor = priority === 'Highest' || priority === 'Critical' ? 'var(--da-danger)' :
                                              priority === 'High' ? '#f59e0b' :
                                              priority === 'Low' || priority === 'Lowest' ? 'var(--da-muted)' : 'var(--da-accent)';

                        return (
                          <tr 
                            key={story.id}
                            style={{ cursor: 'pointer', transition: 'background 0.15s ease' }}
                            onClick={() => { setSelected(story); setConflictData(null); }}
                          >
                            {/* Story Info */}
                            <td>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                  {jiraKey && (
                                    <span 
                                      className="da-badge" 
                                      style={{ 
                                        background: 'rgba(255, 90, 20, 0.1)', 
                                        color: 'var(--da-accent)', 
                                        border: '1px solid var(--da-border-orange)', 
                                        fontSize: '0.7rem',
                                        fontWeight: 700 
                                      }}
                                    >
                                      {jiraKey}
                                    </span>
                                  )}
                                  <span 
                                    className="da-badge" 
                                    style={{ background: 'rgba(251, 191, 36, 0.15)', color: '#d97706', fontSize: '0.68rem', fontWeight: 600 }}
                                  >
                                    AWAITING QA
                                  </span>
                                </div>
                                <span style={{ fontWeight: 600, fontSize: '0.88rem', color: 'var(--da-text)' }}>
                                  {story.title}
                                </span>
                              </div>
                            </td>

                            {/* Branch */}
                            <td>
                              <code style={{ 
                                fontSize: '0.75rem', 
                                background: 'var(--da-surface-2)', 
                                padding: '2px 6px', 
                                borderRadius: '4px',
                                border: '1px solid var(--da-border)',
                                color: 'var(--da-accent)'
                              }}>
                                <GitBranch size={11} style={{ display: 'inline', marginRight: '4px', verticalAlign: '-1px' }} />
                                {branch}
                              </code>
                            </td>

                            {/* Pull Request */}
                            <td>
                              {story.pr ? (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                  {story.pr.pr_url && (
                                    <a 
                                      href={story.pr.pr_url} 
                                      target="_blank" 
                                      rel="noreferrer" 
                                      style={{ color: 'var(--da-accent)', fontWeight: 600, fontSize: '0.8rem', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                                      onClick={e => e.stopPropagation()}
                                    >
                                      <GitPullRequest size={13} />
                                      {story.pr.repo_name ? `${story.pr.repo_name} #${story.pr.pr_number}` : `#${story.pr.pr_number}`} <ExternalLink size={11} />
                                    </a>
                                  )}
                                  {story.pr.secondary_pr_url && (
                                    <a 
                                      href={story.pr.secondary_pr_url} 
                                      target="_blank" 
                                      rel="noreferrer" 
                                      style={{ color: 'var(--da-accent)', fontWeight: 600, fontSize: '0.8rem', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                                      onClick={e => e.stopPropagation()}
                                    >
                                      <GitPullRequest size={13} />
                                      {story.pr.secondary_repo_name ? `${story.pr.secondary_repo_name} #${story.pr.secondary_pr_number}` : `Secondary PR #${story.pr.secondary_pr_number}`} <ExternalLink size={11} />
                                    </a>
                                  )}
                                </div>
                              ) : (
                                <span style={{ color: 'var(--da-muted)', fontSize: '0.8rem' }}>—</span>
                              )}
                            </td>

                            {/* Priority */}
                            <td>
                              <span className="da-badge" style={{ background: `${priorityColor}18`, color: priorityColor, fontSize: '0.72rem', fontWeight: 600 }}>
                                {priority}
                              </span>
                            </td>

                            {/* Iteration */}
                            <td><span className="da-badge default">Loop {story.loop_iterations || 1}/3</span></td>

                            {/* Actions */}
                            <td className="da-actions-cell" style={{ textAlign: 'center' }}>
                              <button 
                                className="da-action-btn da-action-btn-run" 
                                onClick={(e) => { e.stopPropagation(); setSelected(story); setConflictData(null); }}
                                title="Review story"
                              >
                                <Eye size={12} /> Review
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {renderPagination()}
                </div>
              )}
            </div>
          </div>

          {/* ── MODAL: QA REVIEW DETAIL ── */}
          {selected && (
            <div 
              className="da-modal-overlay" 
              onClick={() => { setSelected(null); setRejectModal(false); setApproveModal(false); }}
              style={{ zIndex: 1000, background: 'rgba(0,0,0,0.5)', backdropFilter: 'blur(4px)' }}
            >
              <div 
                className="da-modal-content" 
                onClick={(e) => e.stopPropagation()}
                style={{
                  background: 'var(--da-surface)',
                  borderRadius: 'var(--da-radius)',
                  maxWidth: '860px',
                  width: '95%',
                  maxHeight: '90vh',
                  display: 'flex',
                  flexDirection: 'column',
                  boxShadow: '0 20px 45px rgba(0,0,0,0.2)',
                  border: '1px solid var(--da-border-orange)',
                  overflow: 'hidden'
                }}
              >
                {/* Modal Header */}
                <div style={{
                  padding: '1.25rem 1.5rem',
                  borderBottom: '1px solid var(--da-border)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  background: 'var(--da-surface-2)'
                }}>
                  <div style={{ flex: 1, paddingRight: '1rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px', flexWrap: 'wrap' }}>
                      {selected.jira_story_key && (
                        <span className="da-badge default" style={{ fontSize: '0.8rem', fontWeight: 700, border: '1px solid var(--da-border)' }}>
                          {selected.jira_story_key}
                        </span>
                      )}
                      <span 
                        className="da-badge" 
                        style={{ 
                          background: 'rgba(251, 191, 36, 0.15)', 
                          color: '#d97706', 
                          border: '1px solid rgba(251, 191, 36, 0.3)', 
                          fontWeight: 700,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px'
                        }}
                      >
                        <AlertTriangle size={13} /> AWAITING QA REVIEW
                      </span>
                      <span className="da-badge default" style={{ fontSize: '0.68rem' }}>
                        Loop {selected.loop_iterations || 1}/3
                      </span>
                    </div>
                    <h3 style={{ margin: 0, fontSize: '1.2rem', color: 'var(--da-text)', fontWeight: 700 }}>
                      {selected.title}
                    </h3>
                  </div>
                  <button 
                    className="da-btn da-btn-ghost" 
                    onClick={() => { setSelected(null); setRejectModal(false); setApproveModal(false); }}
                    style={{ padding: '6px 8px', borderRadius: 'var(--da-radius-sm)', color: 'var(--da-muted)' }}
                  >
                    <X size={20} />
                  </button>
                </div>

                {/* Metadata Highlights Bar */}
                <div style={{
                  padding: '1rem 1.5rem',
                  background: 'var(--da-surface-2)',
                  borderBottom: '1px solid var(--da-border)',
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                  gap: '1rem',
                  fontSize: '0.85rem'
                }}>
                  <div>
                    <span style={{ color: 'var(--da-muted)', display: 'block', fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.05em', marginBottom: '3px' }}>
                      FEATURE BRANCH
                    </span>
                    <code style={{ 
                      background: 'var(--da-surface-2)', 
                      padding: '2px 8px', 
                      borderRadius: '4px', 
                      color: 'var(--da-accent)', 
                      border: '1px solid var(--da-border-orange)', 
                      fontSize: '0.8rem',
                      fontWeight: 600
                    }}>
                      {selected.pr?.branch_name || selected.current_branch || selected.source_branch || 'main'}
                    </code>
                  </div>

                  <div>
                    <span style={{ color: 'var(--da-muted)', display: 'block', fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.05em', marginBottom: '3px' }}>
                      PULL REQUESTS
                    </span>
                    {selected.pr ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        {selected.pr.pr_url && (
                          <a 
                            href={selected.pr.pr_url} 
                            target="_blank" 
                            rel="noreferrer"
                            style={{ color: 'var(--da-accent)', fontWeight: 600, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                          >
                            <GitPullRequest size={14} /> 
                            {selected.pr.repo_name ? `${selected.pr.repo_name} #${selected.pr.pr_number}` : `#${selected.pr.pr_number}`} <ExternalLink size={12} />
                          </a>
                        )}
                        {selected.pr.secondary_pr_url && (
                          <a 
                            href={selected.pr.secondary_pr_url} 
                            target="_blank" 
                            rel="noreferrer"
                            style={{ color: 'var(--da-accent)', fontWeight: 600, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                          >
                            <GitPullRequest size={14} /> 
                            {selected.pr.secondary_repo_name ? `${selected.pr.secondary_repo_name} #${selected.pr.secondary_pr_number}` : `Secondary PR #${selected.pr.secondary_pr_number}`} <ExternalLink size={12} />
                          </a>
                        )}
                      </div>
                    ) : (
                      <span style={{ color: 'var(--da-muted)', fontWeight: 500 }}>No PR yet</span>
                    )}
                  </div>

                  <div>
                    <span style={{ color: 'var(--da-muted)', display: 'block', fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.05em', marginBottom: '3px' }}>
                      QUICK ACTIONS
                    </span>
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <button
                        type="button"
                        className="da-btn da-btn-outline"
                        style={{ fontSize: '0.72rem', padding: '0.2rem 0.5rem', color: '#FF5A14', borderColor: 'rgba(255,90,20,0.4)', background: 'rgba(255,90,20,0.06)' }}
                        onClick={() => setEvidenceModalStory(selected)}
                        title="View complete evidence dossier"
                      >
                        <FileText size={12} /> Evidence
                      </button>
                      <button
                        type="button"
                        className="da-btn da-btn-outline"
                        style={{ fontSize: '0.72rem', padding: '0.2rem 0.5rem', color: '#38bdf8', borderColor: 'rgba(56,189,248,0.4)', background: 'rgba(56,189,248,0.06)' }}
                        onClick={(e) => handleQuickDownloadPdf(e, selected)}
                        disabled={downloadingEvidencePdf}
                        title="Download Evidence PDF"
                      >
                        {downloadingEvidencePdf ? <RefreshCw size={11} className="animate-spin" /> : <Download size={11} />}
                        PDF
                      </button>
                      <button
                        type="button"
                        className="da-btn da-btn-outline"
                        style={{ fontSize: '0.72rem', padding: '0.2rem 0.5rem', color: 'var(--da-muted)', borderColor: 'var(--da-border)' }}
                        onClick={() => {
                          setLogsPanelStory({ id: selected.id, title: selected.title });
                        }}
                      >
                        <Terminal size={11} /> Logs
                      </button>
                    </div>
                  </div>
                </div>

                {/* Scrollable Modal Content */}
                <div style={{
                  padding: '1.5rem',
                  overflowY: 'auto',
                  flex: 1,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '1.25rem',
                  background: 'var(--da-surface)'
                }}>
                  {/* Acceptance Criteria */}
                  <div>
                    <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.8rem', color: 'var(--da-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', fontWeight: 700 }}>
                      Acceptance Criteria
                    </h4>
                    <div style={{ 
                      background: 'var(--da-surface-2, #FFF7F2)', 
                      padding: '1rem', 
                      borderRadius: 'var(--da-radius-sm)', 
                      border: '1px solid var(--da-border)',
                      maxHeight: '280px', 
                      overflowY: 'auto' 
                    }}>
                      {renderAcceptanceCriteria(selected.acceptance_criteria)}
                    </div>
                  </div>

                  {/* Story Description */}
                  {selected.description && (
                    <div>
                      <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.8rem', color: 'var(--da-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', fontWeight: 700 }}>
                        Story Description
                      </h4>
                      <div style={{
                        background: 'var(--da-surface-2)',
                        padding: '1rem',
                        borderRadius: 'var(--da-radius-sm)',
                        border: '1px solid var(--da-border)',
                        fontSize: '0.88rem',
                        lineHeight: 1.6,
                        color: 'var(--da-text)',
                        whiteSpace: 'pre-wrap',
                        maxHeight: '150px',
                        overflowY: 'auto'
                      }}>
                        {selected.description}
                      </div>
                    </div>
                  )}

                  {/* PR Info & Conversation */}
                  {selected.pr ? (
                    <div>
                      {/* Conflict Detected Banner */}
                      {conflictData && conflictData.story_id === selected.id && (
                        <div style={{ 
                          background: 'rgba(239, 68, 68, 0.08)', 
                          border: '1px solid rgba(239, 68, 68, 0.3)', 
                          borderRadius: '6px', 
                          padding: '0.85rem', 
                          marginBottom: '0.75rem' 
                        }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--da-danger)', fontWeight: 600, fontSize: '0.85rem', marginBottom: '4px' }}>
                            <AlertTriangle size={16} /> Merge Conflict Detected
                          </div>
                          <p style={{ fontSize: '0.8rem', color: 'var(--da-text-secondary)', margin: '0 0 10px 0', lineHeight: 1.4 }}>
                            {conflictData.details || 'This PR cannot be merged into the base branch due to merge conflicts or branch protection.'}
                          </p>
                          <div style={{ display: 'flex', gap: '8px' }}>
                            <button 
                              type="button"
                              className="da-btn da-btn-outline" 
                              onClick={() => handleResync(selected)} 
                              disabled={resyncing}
                              style={{ fontSize: '0.78rem', padding: '5px 12px', borderColor: 'var(--da-accent)', color: 'var(--da-accent)', background: 'rgba(255, 90, 20, 0.08)' }}
                            >
                              <RefreshCw size={13} className={resyncing ? 'animate-spin' : ''} /> {resyncing ? 'Re-syncing with base...' : 'Re-sync with Base Branch'}
                            </button>
                          </div>
                        </div>
                      )}

                      {/* GitHub PR Conversation Timeline */}
                      <PRConversationSection
                        prId={selected.pr.id}
                        prNumber={selected.pr.pr_number}
                        prUrl={selected.pr.pr_url}
                        cachedSummary={selected.pr.pr_summary}
                        repoName={selected.pr.repo_name}
                        secondaryPrNumber={selected.pr.secondary_pr_number}
                        secondaryPrUrl={selected.pr.secondary_pr_url}
                        secondaryRepoName={selected.pr.secondary_repo_name}
                      />
                    </div>
                  ) : (
                    <div className="da-alert warning">
                      <strong>No active PR found.</strong> Developer agent might still be running or PR creation failed.
                    </div>
                  )}
                </div>

                {/* Modal Footer — Decision Buttons */}
                <div style={{
                  padding: '1rem 1.5rem',
                  borderTop: '1px solid var(--da-border)',
                  background: 'var(--da-surface-2)',
                }}>
                  {rejectModal ? (
                    <div>
                      <label style={{ fontSize: '0.85rem', color: 'var(--da-muted)', marginBottom: '0.5rem', display: 'block', fontWeight: 600 }}>
                        Reason for rejection (sent back to AI agent):
                      </label>
                      <textarea 
                        value={rejectComment} 
                        onChange={e => setRejectComment(e.target.value)} 
                        rows={4} 
                        style={{ width: '100%', marginBottom: '1rem', background: 'var(--da-bg)', border: '1px solid var(--da-border)', color: 'var(--da-text)', padding: '0.5rem', borderRadius: '4px', resize: 'vertical' }} 
                        placeholder="e.g., The search query is returning wrong results..."
                      />
                      <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
                        <button className="da-btn da-btn-ghost" onClick={() => setRejectModal(false)} disabled={submitting}>Cancel</button>
                        <button className="da-btn da-btn-danger" onClick={() => handleRejectSubmit(selected)} disabled={submitting}>
                          {submitting ? (
                            <><RefreshCw size={14} className="lucide-animated-spin" /> Rejecting...</>
                          ) : (
                            'Confirm Reject'
                          )}
                        </button>
                      </div>
                    </div>
                  ) : approveModal ? (
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '0.5rem', color: 'var(--da-success)', fontWeight: 700, fontSize: '0.9rem' }}>
                        <CheckCircle2 size={18} /> Approve & Merge {selected.pr?.secondary_pr_number ? 'Repository Pull Requests' : `PR #${selected.pr?.pr_number}`}
                      </div>
                      <p style={{ fontSize: '0.8rem', color: 'var(--da-muted)', margin: '0 0 0.75rem 0' }}>
                        This will squash-merge all selected Pull Requests into their base branches on GitHub, mark the story as DONE, and transition Jira to Done.
                      </p>
                      {(selected.pr?.pr_number || selected.pr?.secondary_pr_number) && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.65rem', marginBottom: '0.85rem' }}>
                          {selected.pr?.pr_number && selected.pr?.pr_url && selected.pr.pr_url !== 'skipped' && (
                            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.82rem', fontWeight: 600, background: 'var(--da-bg)', border: '1px solid var(--da-border)', padding: '0.4rem 0.75rem', borderRadius: '6px', cursor: 'pointer' }}>
                              <input
                                type="checkbox"
                                checked={mergeTargets.includes('primary')}
                                onChange={(e) => {
                                  setMergeTargets((prev) =>
                                    e.target.checked ? [...new Set([...prev, 'primary'])] : prev.filter((k) => k !== 'primary')
                                  );
                                }}
                              />
                              <span>{selected.pr.repo_name ? `${selected.pr.repo_name} #${selected.pr.pr_number}` : `Primary PR #${selected.pr.pr_number}`}</span>
                            </label>
                          )}
                          {selected.pr?.secondary_pr_number && selected.pr?.secondary_pr_url && selected.pr.secondary_pr_url !== 'skipped' && (
                            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.82rem', fontWeight: 600, background: 'var(--da-bg)', border: '1px solid var(--da-border)', padding: '0.4rem 0.75rem', borderRadius: '6px', cursor: 'pointer' }}>
                              <input
                                type="checkbox"
                                checked={mergeTargets.includes('secondary')}
                                onChange={(e) => {
                                  setMergeTargets((prev) =>
                                    e.target.checked ? [...new Set([...prev, 'secondary'])] : prev.filter((k) => k !== 'secondary')
                                  );
                                }}
                              />
                              <span>{selected.pr.secondary_repo_name ? `${selected.pr.secondary_repo_name} #${selected.pr.secondary_pr_number}` : `Secondary PR #${selected.pr.secondary_pr_number}`}</span>
                            </label>
                          )}
                        </div>
                      )}
                      <label style={{ fontSize: '0.82rem', color: 'var(--da-muted)', marginBottom: '0.4rem', display: 'block', fontWeight: 600 }}>
                        QA Approval Comments (optional):
                      </label>
                      <textarea 
                        value={approveComment} 
                        onChange={e => setApproveComment(e.target.value)} 
                        rows={3} 
                        style={{ width: '100%', marginBottom: '1rem', background: 'var(--da-bg)', border: '1px solid var(--da-border)', color: 'var(--da-text)', padding: '0.5rem', borderRadius: '4px', resize: 'vertical' }} 
                        placeholder="e.g., Verified acceptance criteria AC1-AC6, automated tests passing."
                      />
                      <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
                        <button className="da-btn da-btn-ghost" onClick={() => setApproveModal(false)} disabled={submitting}>Cancel</button>
                        <button 
                          className="da-btn da-btn-primary" 
                          style={{ background: 'var(--da-success)', borderColor: 'var(--da-success)', color: '#fff' }} 
                          onClick={() => handleApproveSubmit(selected)} 
                          disabled={
                            submitting ||
                            ((Boolean(selected.pr?.pr_number && selected.pr?.pr_url !== 'skipped') ||
                              Boolean(selected.pr?.secondary_pr_number && selected.pr?.secondary_pr_url !== 'skipped')) &&
                              mergeTargets.length === 0)
                          }
                        >
                          {submitting ? (
                            <><RefreshCw size={14} className="lucide-animated-spin" /> Merging & Approving...</>
                          ) : (
                            <><Check size={16} /> Confirm Approve & Merge</>
                          )}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
                      <button 
                        className="da-btn da-btn-ghost" 
                        onClick={() => { setSelected(null); setRejectModal(false); setApproveModal(false); }}
                      >
                        Close
                      </button>
                      <button className="da-btn da-btn-danger" onClick={() => { setRejectModal(true); setApproveModal(false); }} disabled={submitting}>
                        <X size={16} /> Reject (Rework)
                      </button>
                      <button 
                        className="da-btn da-btn-primary" 
                        style={{ background: 'var(--da-success)', borderColor: 'var(--da-success)', color: '#fff' }} 
                        onClick={() => { setApproveModal(true); setRejectModal(false); }} 
                        disabled={submitting || !selected.pr}
                      >
                        {submitting ? (
                          <><RefreshCw size={16} className="lucide-animated-spin" /> Processing...</>
                        ) : (
                          <><Check size={16} /> Approve & Merge</>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
          </>
        )}

        {/* ── TAB 2: QA HISTORY ── */}
        {tab === 'approved' && (
          <div className="da-section" style={{ marginTop: '1.5rem' }}>
            <div className="da-section-header" style={{ flexWrap: 'wrap', gap: '1rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                <span className="da-section-title" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <CheckCircle2 size={20} color="var(--da-success)" /> QA History
                </span>
                
                {/* Toggle Group */}
                <div style={{ display: 'flex', background: 'var(--da-surface-2)', borderRadius: '6px', padding: '2px', border: '1px solid var(--da-border)' }}>
                  <button
                    className={`da-btn ${historyFilter === 'approved' ? '' : 'da-btn-ghost'}`}
                    style={{
                      padding: '4px 12px',
                      fontSize: '0.75rem',
                      background: historyFilter === 'approved' ? 'rgba(34, 197, 94, 0.15)' : 'transparent',
                      color: historyFilter === 'approved' ? 'var(--da-success)' : 'var(--da-muted)',
                      border: 'none',
                      borderRadius: '4px',
                      fontWeight: historyFilter === 'approved' ? 600 : 400
                    }}
                    onClick={() => setHistoryFilter('approved')}
                  >
                    Approved
                  </button>
                  <button
                    className={`da-btn ${historyFilter === 'rejected' ? '' : 'da-btn-ghost'}`}
                    style={{
                      padding: '4px 12px',
                      fontSize: '0.75rem',
                      background: historyFilter === 'rejected' ? 'rgba(239, 68, 68, 0.15)' : 'transparent',
                      color: historyFilter === 'rejected' ? 'var(--da-danger)' : 'var(--da-muted)',
                      border: 'none',
                      borderRadius: '4px',
                      fontWeight: historyFilter === 'rejected' ? 600 : 400
                    }}
                    onClick={() => setHistoryFilter('rejected')}
                  >
                    Rejected
                  </button>
                </div>

                <span 
                  className="da-badge" 
                  style={{ 
                    background: historyFilter === 'approved' ? 'rgba(34, 197, 94, 0.15)' : 'rgba(239, 68, 68, 0.15)', 
                    color: historyFilter === 'approved' ? 'var(--da-success)' : 'var(--da-danger)', 
                    fontWeight: 700 
                  }}
                >
                  {filteredApproved.length} {filteredApproved.length === 1 ? 'story' : 'stories'}
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flex: 1, maxWidth: '480px', justifyContent: 'flex-end' }}>
                <div style={{ position: 'relative', width: '100%' }}>
                  <Search 
                    size={15} 
                    style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--da-muted)' }} 
                  />
                  <input
                    type="text"
                    className="da-input"
                    placeholder="Search history, key, reviewer, comments..."
                    value={approvedSearch}
                    onChange={e => setApprovedSearch(e.target.value)}
                    style={{ paddingLeft: '32px', height: '34px', fontSize: '0.82rem', width: '100%' }}
                  />
                  {approvedSearch && (
                    <button
                      onClick={() => setApprovedSearch('')}
                      style={{ position: 'absolute', right: '8px', top: '50%', transform: 'translateY(-50%)', background: 'transparent', border: 'none', color: 'var(--da-muted)', cursor: 'pointer' }}
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
                <button className="da-btn da-btn-ghost" onClick={loadApproved} title="Refresh list" style={{ height: '34px' }}>
                  <RefreshCw size={14} />
                </button>
              </div>
            </div>

            {loadingApproved ? (
              <LoadingSpinner text={`Loading ${historyFilter} stories…`} size="md" />
            ) : filteredApproved.length === 0 ? (
              <div className="da-empty">
                <div className="da-empty-icon">
                  {historyFilter === 'approved' ? <CheckCircle2 size={48} color="var(--da-success)" /> : <XCircle size={48} color="var(--da-danger)" />}
                </div>
                <h3>{approvedSearch ? `No matching ${historyFilter} stories` : `No ${historyFilter} stories yet`}</h3>
                <p>
                  {approvedSearch 
                    ? `No stories matched "${approvedSearch}". Try a different search keyword.` 
                    : historyFilter === 'approved' 
                        ? 'When QA reviewers approve and merge stories, they will be listed here with complete review history.'
                        : 'When QA reviewers reject stories for rework, they will appear here.'}
                </p>
                {approvedSearch && (
                  <button className="da-btn da-btn-ghost" onClick={() => setApprovedSearch('')} style={{ marginTop: '0.5rem' }}>
                    Clear Search
                  </button>
                )}
              </div>
            ) : (
              <div className="da-table-wrap">
                <table className="da-table">
                  <thead>
                    <tr>
                      <th>Story</th>
                      <th style={{ whiteSpace: 'nowrap' }}>Branch</th>
                      <th style={{ whiteSpace: 'nowrap' }}>Pull Request</th>
                      <th style={{ whiteSpace: 'nowrap' }}>{historyFilter === 'approved' ? 'Approved By' : 'Rejected By'}</th>
                      <th style={{ whiteSpace: 'nowrap' }}>Date</th>
                      <th>QA Feedback</th>
                      <th style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedApproved.map(item => {
                      const storyObj = item.story || {};
                      const prObj = item.pr || {};
                      const reviewerObj = item.reviewer || {};
                      const storyTitle = storyObj.title || item.title || `Story #${item.story_id}`;
                      const jiraKey = storyObj.jira_story_key || item.jira_story_key;
                      const branch = prObj.branch_name || storyObj.source_branch || storyObj.current_branch || 'main';
                      const isSelected = selectedApproved?.story_id === item.story_id || selectedApproved?.review_id === item.review_id;
                      const isRejected = item.decision === 'rejected';

                      return (
                        <tr 
                          key={item.review_id || item.story_id}
                          onClick={() => setSelectedApproved(item)}
                          style={{ 
                            cursor: 'pointer',
                            background: isSelected ? (isRejected ? 'rgba(239, 68, 68, 0.08)' : 'rgba(34, 197, 94, 0.08)') : undefined,
                            transition: 'background 0.15s ease'
                          }}
                          title="Click to view full details"
                        >
                          {/* Story Info */}
                          <td>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                {jiraKey && (
                                  <span 
                                    className="da-badge" 
                                    style={{ 
                                      background: 'rgba(255, 90, 20, 0.1)', 
                                      color: 'var(--da-accent)', 
                                      border: '1px solid var(--da-border-orange)', 
                                      fontSize: '0.7rem',
                                      fontWeight: 700 
                                    }}
                                  >
                                    {jiraKey}
                                  </span>
                                )}
                                <span 
                                  className="da-badge" 
                                  style={{ 
                                    background: isRejected ? 'rgba(239, 68, 68, 0.15)' : 'rgba(34, 197, 94, 0.15)', 
                                    color: isRejected ? 'var(--da-danger)' : 'var(--da-success)', 
                                    fontSize: '0.68rem', 
                                    fontWeight: 600 
                                  }}
                                >
                                  {isRejected ? 'REJECTED' : 'DONE'}
                                </span>
                              </div>
                              <span style={{ fontWeight: 600, fontSize: '0.88rem', color: 'var(--da-text)' }}>
                                {storyTitle}
                              </span>
                            </div>
                          </td>

                          {/* Branch */}
                          <td>
                            <code style={{ 
                              fontSize: '0.75rem', 
                              background: 'var(--da-surface-2)', 
                              padding: '2px 6px', 
                              borderRadius: '4px',
                              border: '1px solid var(--da-border)',
                              color: 'var(--da-accent)'
                            }}>
                              <GitBranch size={11} style={{ display: 'inline', marginRight: '4px', verticalAlign: '-1px' }} />
                              {branch}
                            </code>
                          </td>

                          {/* Pull Request */}
                          <td>
                            {prObj ? (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                {prObj.pr_url && (
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                    <a 
                                      href={prObj.pr_url} 
                                      target="_blank" 
                                      rel="noreferrer" 
                                      style={{ color: 'var(--da-accent)', fontWeight: 600, fontSize: '0.8rem', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                                      onClick={e => e.stopPropagation()}
                                    >
                                      <GitPullRequest size={13} />
                                      {prObj.repo_name ? `${prObj.repo_name} #${prObj.pr_number}` : `#${prObj.pr_number}`} <ExternalLink size={11} />
                                    </a>
                                    {!isRejected && (
                                      <span className="da-badge" style={{ background: 'rgba(34, 197, 94, 0.15)', color: 'var(--da-success)', fontSize: '0.65rem' }}>Merged</span>
                                    )}
                                  </div>
                                )}
                                {prObj.secondary_pr_url && (
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                    <a 
                                      href={prObj.secondary_pr_url} 
                                      target="_blank" 
                                      rel="noreferrer" 
                                      style={{ color: 'var(--da-accent)', fontWeight: 600, fontSize: '0.8rem', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                                      onClick={e => e.stopPropagation()}
                                    >
                                      <GitPullRequest size={13} />
                                      {prObj.secondary_repo_name ? `${prObj.secondary_repo_name} #${prObj.secondary_pr_number}` : `Secondary #${prObj.secondary_pr_number}`} <ExternalLink size={11} />
                                    </a>
                                    {!isRejected && (
                                      <span className="da-badge" style={{ background: 'rgba(34, 197, 94, 0.15)', color: 'var(--da-success)', fontSize: '0.65rem' }}>Merged</span>
                                    )}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span style={{ color: 'var(--da-muted)', fontSize: '0.8rem' }}>{isRejected ? 'N/A' : 'Merged'}</span>
                            )}
                          </td>

                          {/* Reviewer */}
                          <td>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <div style={{
                                width: '22px', height: '22px', borderRadius: '50%',
                                background: 'rgba(255, 90, 20, 0.15)', color: 'var(--da-accent)',
                                display: 'flex', alignItems: 'center', justifyContent: 'center',
                                fontSize: '0.65rem', fontWeight: 700
                              }}>
                                {(reviewerObj.name || 'QA')[0].toUpperCase()}
                              </div>
                              <span style={{ fontSize: '0.82rem', fontWeight: 500, color: 'var(--da-text)' }}>
                                {reviewerObj.name || reviewerObj.email || 'QA Reviewer'}
                              </span>
                            </div>
                          </td>

                          {/* Approval Date */}
                          <td>
                            <span style={{ fontSize: '0.78rem', color: 'var(--da-muted)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                              <Calendar size={12} />
                              {item.approved_at 
                                ? new Date(item.approved_at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })
                                : 'Recently'}
                            </span>
                          </td>

                          {/* Comments */}
                          <td style={{ maxWidth: '180px' }}>
                            <span 
                              style={{ 
                                fontSize: '0.78rem', 
                                color: 'var(--da-muted)', 
                                overflow: 'hidden', 
                                textOverflow: 'ellipsis', 
                                whiteSpace: 'nowrap', 
                                display: 'block' 
                              }}
                              title={item.comments || 'Approved'}
                            >
                              {item.comments || 'Approved and merged'}
                            </span>
                          </td>

                          {/* Actions */}
                          <td className="da-actions-cell" style={{ textAlign: 'center' }}>
                            <button
                              className="da-action-btn da-action-btn-evidence"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedApproved(item);
                              }}
                              title="View review details"
                            >
                              <Eye size={12} /> View Details
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {renderPagination()}
              </div>
            )}
          </div>
        )}

        {/* ── MODAL: QA HISTORY DETAILS ── */}
        {selectedApproved && (
          <div 
            className="da-modal-overlay" 
            onClick={() => setSelectedApproved(null)}
            style={{ zIndex: 1000, background: 'rgba(0,0,0,0.5)', backdropFilter: 'blur(4px)' }}
          >
            <div 
              className="da-modal-content" 
              onClick={(e) => e.stopPropagation()}
              style={{
                background: 'var(--da-surface)',
                borderRadius: 'var(--da-radius)',
                maxWidth: '780px',
                width: '95%',
                maxHeight: '88vh',
                display: 'flex',
                flexDirection: 'column',
                boxShadow: '0 20px 45px rgba(0,0,0,0.2)',
                border: '1px solid var(--da-border-orange)',
                overflow: 'hidden'
              }}
            >
              {(() => {
                const isRejected = selectedApproved.decision === 'rejected';
                return (
                  <>
              {/* Modal Header */}
              <div style={{
                padding: '1.25rem 1.5rem',
                borderBottom: '1px solid var(--da-border)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'flex-start',
                background: 'var(--da-surface-2)'
              }}>
                <div style={{ flex: 1, paddingRight: '1rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px', flexWrap: 'wrap' }}>
                    {(selectedApproved.story?.jira_story_key || selectedApproved.jira_story_key) && (
                      <span className="da-badge default" style={{ fontSize: '0.8rem', fontWeight: 700, border: '1px solid var(--da-border)' }}>
                        {selectedApproved.story?.jira_story_key || selectedApproved.jira_story_key}
                      </span>
                    )}
                    <span 
                      className="da-badge" 
                      style={{ 
                        background: isRejected ? 'rgba(239, 68, 68, 0.15)' : 'rgba(34, 197, 94, 0.15)', 
                        color: isRejected ? 'var(--da-danger)' : 'var(--da-success)', 
                        border: isRejected ? '1px solid rgba(239, 68, 68, 0.3)' : '1px solid rgba(34, 197, 94, 0.3)', 
                        fontWeight: 700,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px'
                      }}
                    >
                      {isRejected ? <XCircle size={13} /> : <CheckCircle2 size={13} />}
                      {isRejected ? 'REJECTED FOR REWORK' : 'APPROVED & MERGED'}
                    </span>
                    {(selectedApproved.story?.external_provider || selectedApproved.external_provider) && (
                      <span className="da-badge" style={{ background: 'rgba(255, 90, 20, 0.1)', color: 'var(--da-accent)', border: '1px solid var(--da-border-orange)' }}>
                        {(selectedApproved.story?.external_provider || selectedApproved.external_provider).toUpperCase()}
                      </span>
                    )}
                  </div>
                  <h3 style={{ margin: 0, fontSize: '1.2rem', color: 'var(--da-text)', fontWeight: 700 }}>
                    {selectedApproved.story?.title || selectedApproved.title || 'Story Details'}
                  </h3>
                </div>
                <button 
                  className="da-btn da-btn-ghost" 
                  onClick={() => setSelectedApproved(null)}
                  style={{ padding: '6px 8px', borderRadius: 'var(--da-radius-sm)', color: 'var(--da-muted)' }}
                >
                  <X size={20} />
                </button>
              </div>

              {/* Metadata Highlights Bar */}
              <div style={{
                padding: '1rem 1.5rem',
                background: 'var(--da-surface-2)',
                borderBottom: '1px solid var(--da-border)',
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                gap: '1rem',
                fontSize: '0.85rem'
              }}>
                <div>
                  <span style={{ color: 'var(--da-muted)', display: 'block', fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.05em', marginBottom: '3px' }}>
                    {isRejected ? 'REJECTED BY' : 'APPROVED BY'}
                  </span>
                  <strong style={{ color: 'var(--da-text)', display: 'flex', alignItems: 'center', gap: '5px' }}>
                    <UserCheck size={14} color={isRejected ? 'var(--da-danger)' : 'var(--da-success)'} />
                    {selectedApproved.reviewer?.name || selectedApproved.reviewer?.email || 'QA Reviewer'}
                  </strong>
                </div>

                <div>
                  <span style={{ color: 'var(--da-muted)', display: 'block', fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.05em', marginBottom: '3px' }}>
                    {isRejected ? 'REJECTION TIMESTAMP' : 'APPROVAL TIMESTAMP'}
                  </span>
                  <span style={{ color: 'var(--da-text)', fontSize: '0.82rem', display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <Calendar size={13} />
                    {selectedApproved.approved_at ? new Date(selectedApproved.approved_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'Recorded'}
                  </span>
                </div>

                <div>
                  <span style={{ color: 'var(--da-muted)', display: 'block', fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.05em', marginBottom: '3px' }}>
                    TARGET BRANCH
                  </span>
                  <code style={{ 
                    background: 'var(--da-surface-2)', 
                    padding: '2px 8px', 
                    borderRadius: '4px', 
                    color: 'var(--da-accent)', 
                    border: '1px solid var(--da-border-orange)', 
                    fontSize: '0.8rem',
                    fontWeight: 600
                  }}>
                    {selectedApproved.pr?.branch_name || selectedApproved.story?.source_branch || 'main'}
                  </code>
                </div>

                <div>
                  <span style={{ color: 'var(--da-muted)', display: 'block', fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.05em', marginBottom: '3px' }}>
                    PULL REQUESTS
                  </span>
                  {selectedApproved.pr ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                      {selectedApproved.pr.pr_url && (
                        <a 
                          href={selectedApproved.pr.pr_url} 
                          target="_blank" 
                          rel="noreferrer"
                          style={{ color: 'var(--da-accent)', fontWeight: 600, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                        >
                          <GitPullRequest size={14} /> 
                          {selectedApproved.pr.repo_name ? `${selectedApproved.pr.repo_name} #${selectedApproved.pr.pr_number}` : `#${selectedApproved.pr.pr_number}`} <ExternalLink size={12} />
                        </a>
                      )}
                      {selectedApproved.pr.secondary_pr_url && (
                        <a 
                          href={selectedApproved.pr.secondary_pr_url} 
                          target="_blank" 
                          rel="noreferrer"
                          style={{ color: 'var(--da-accent)', fontWeight: 600, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                        >
                          <GitPullRequest size={14} /> 
                          {selectedApproved.pr.secondary_repo_name ? `${selectedApproved.pr.secondary_repo_name} #${selectedApproved.pr.secondary_pr_number}` : `Secondary #${selectedApproved.pr.secondary_pr_number}`} <ExternalLink size={12} />
                        </a>
                      )}
                    </div>
                  ) : (
                    <span style={{ color: isRejected ? 'var(--da-muted)' : 'var(--da-success)', fontWeight: 600 }}>{isRejected ? 'N/A' : 'Merged'}</span>
                  )}
                </div>
              </div>

              {/* Scrollable Modal Content */}
              <div style={{
                padding: '1.5rem',
                overflowY: 'auto',
                flex: 1,
                display: 'flex',
                flexDirection: 'column',
                gap: '1.25rem',
                background: 'var(--da-surface)'
              }}>
                {/* QA Feedback Section */}
                <div style={{
                  background: isRejected ? 'rgba(239, 68, 68, 0.05)' : 'rgba(34, 197, 94, 0.05)',
                  border: isRejected ? '1px solid rgba(239, 68, 68, 0.25)' : '1px solid rgba(34, 197, 94, 0.25)',
                  borderRadius: '6px',
                  padding: '1rem 1.25rem'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '0.4rem', color: isRejected ? 'var(--da-danger)' : 'var(--da-success)', fontWeight: 700, fontSize: '0.85rem' }}>
                    <MessageSquare size={15} /> QA Review Feedback & Sign-off Notes
                  </div>
                  <div style={{ fontSize: '0.88rem', color: 'var(--da-text)', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>
                    {selectedApproved.comments || (isRejected ? 'Story was rejected for rework.' : 'Story was verified against acceptance criteria and approved for merge.')}
                  </div>
                </div>

                {/* Description */}
                <div>
                  <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.8rem', color: 'var(--da-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', fontWeight: 700 }}>
                    Story Description
                  </h4>
                  <div style={{
                    background: 'var(--da-surface-2)',
                    padding: '1rem',
                    borderRadius: 'var(--da-radius-sm)',
                    border: '1px solid var(--da-border)',
                    fontSize: '0.88rem',
                    lineHeight: 1.6,
                    color: 'var(--da-text)',
                    whiteSpace: 'pre-wrap',
                    maxHeight: '180px',
                    overflowY: 'auto'
                  }}>
                    {selectedApproved.story?.description || 'No description provided.'}
                  </div>
                </div>

                {/* Acceptance Criteria */}
                {selectedApproved.story?.acceptance_criteria && (
                  <div>
                    <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.8rem', color: 'var(--da-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', fontWeight: 700 }}>
                      Acceptance Criteria
                    </h4>
                    <div style={{
                      background: 'var(--da-surface-2)',
                      padding: '1rem',
                      borderRadius: 'var(--da-radius-sm)',
                      border: '1px solid var(--da-border)',
                      maxHeight: '340px',
                      overflowY: 'auto'
                    }}>
                      {renderAcceptanceCriteria(selectedApproved.story.acceptance_criteria)}
                    </div>
                  </div>
                )}

                {/* PR Summary / Changes if available */}
                {selectedApproved.pr && (
                  <div>
                    <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.8rem', color: 'var(--da-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', fontWeight: 700 }}>
                      Pull Request & Changes Summary
                    </h4>
                    <div style={{
                      background: 'var(--da-surface-2)',
                      padding: '1rem',
                      borderRadius: 'var(--da-radius-sm)',
                      border: '1px solid var(--da-border)',
                      fontSize: '0.85rem'
                    }}>
                      {selectedApproved.pr.pr_summary && (
                        <div style={{ margin: '0 0 0.75rem 0', color: 'var(--da-text)', lineHeight: 1.5, overflowX: 'auto', paddingRight: '5px' }} className="markdown-content">
                          <ReactMarkdown>{selectedApproved.pr.pr_summary}</ReactMarkdown>
                        </div>
                      )}
                      {selectedApproved.pr.changed_files && Array.isArray(selectedApproved.pr.changed_files) && selectedApproved.pr.changed_files.length > 0 && (
                        <div>
                          <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--da-muted)', display: 'block', marginBottom: '4px' }}>
                            Changed Files ({selectedApproved.pr.changed_files.length}):
                          </span>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                            {selectedApproved.pr.changed_files.map((f, fIdx) => (
                              <code key={fIdx} style={{ fontSize: '0.75rem', color: 'var(--da-text)' }}>
                                • {f}
                              </code>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Modal Footer */}
              <div style={{
                padding: '1rem 1.5rem',
                borderTop: '1px solid var(--da-border)',
                background: 'var(--da-surface-2)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '0.75rem'
              }}>
                <button
                  className="da-btn da-btn-outline"
                  style={{ borderColor: 'var(--da-border-orange)', color: 'var(--da-accent)', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                  onClick={() => {
                    setLogsPanelStory({
                      id: selectedApproved.story_id,
                      title: selectedApproved.story?.title || selectedApproved.title
                    });
                  }}
                >
                  <Terminal size={15} /> View Pipeline Activity Logs
                </button>

                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  {selectedApproved.pr?.pr_url && (
                    <a
                      href={selectedApproved.pr.pr_url}
                      target="_blank"
                      rel="noreferrer"
                      className="da-btn da-btn-ghost"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: 'var(--da-accent)' }}
                    >
                      <ExternalLink size={15} /> Open PR on GitHub
                    </a>
                  )}
                  <button 
                    className="da-btn da-btn-primary" 
                    onClick={() => setSelectedApproved(null)}
                  >
                    Close
                  </button>
                </div>
              </div>
                  </>
                );
              })()}
            </div>
          </div>
        )}

        {/* ── PIPELINE LOGS PANEL ── */}
        {logsPanelStory && (
          <PipelineLogsPanel
            storyId={logsPanelStory.id}
            storyTitle={logsPanelStory.title}
            onClose={() => setLogsPanelStory(null)}
          />
        )}

        {/* ── EVIDENCE REPORT MODAL (Point 7) ── */}
        {evidenceModalStory && (
          <EvidenceModal
            storyId={evidenceModalStory.id}
            storyKey={evidenceModalStory.jira_story_key || evidenceModalStory.external_task_id}
            storyTitle={evidenceModalStory.title}
            onClose={() => setEvidenceModalStory(null)}
          />
        )}
      </div>
    </DashboardLayout>
  );
}

