import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Download, FileText, Layers, Loader, Maximize2, MessageSquarePlus, Shield } from 'lucide-react';

export default function LandDiscoveryReportPanel({
  area,
  loading,
  report,
  error,
  revenueWarning,
  selectedGssDistance,
  reportRef,
  onRunAnalysis,
  onExpandReport,
  onDownloadPdf,
  intelTargetGss,
  setIntelTargetGss,
  intelText,
  setIntelText,
  onSubmitIntel,
  isSubmittingIntel,
  intelStatus,
  feedbackText,
  setFeedbackText,
  onSubmitFeedback,
  isSubmittingFeedback,
  feedbackSuccess,
}) {
  return (
    <div className="gss-analysis-panel">
      <div className="analysis-panel-header">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <MessageSquarePlus size={18} /> Analysis Engine
          </div>
        </div>
      </div>

      <div className="analysis-panel-scroll">
        <button type="button" onClick={onRunAnalysis} className="btn-primary" disabled={loading}>
          {loading ? <><div className="loader" style={{ margin: '0 8px 0 0' }} /> Processing GIS data...</> : <><FileText size={20} /> Run AI Analysis</>}
        </button>

        {(report || loading || error) && (
          <div className="glass-card report-stage-card">
            <div className="section-heading compact">
              <div>
                <span className="section-step">Step 3</span>
                <h3><FileText size={18} /> Review report</h3>
              </div>
              <span className="section-note">Decision-ready analysis with export controls</span>
            </div>
            {revenueWarning && <div className="signal-warning warning-amber">{revenueWarning}</div>}
            {error && <div className="error-message">{error}</div>}
            {loading && !report && (
              <div style={{ textAlign: 'center', color: '#38bdf8', padding: '1rem' }}>
                <div className="loader" style={{ margin: '0 auto 10px', borderColor: '#0284c7', borderTopColor: '#38bdf8' }} />
                <p>Extracting parcel intelligence...</p>
              </div>
            )}
            {report && (
              <div ref={reportRef}>
                <div className="quick-insights-grid report-summary-grid">
                  <div className="quick-insight-card tone-neutral">
                    <span className="quick-insight-label">Parcel size</span>
                    <strong>{area} acres</strong>
                  </div>
                  <div className={`quick-insight-card ${selectedGssDistance ? 'tone-good' : 'tone-muted'}`}>
                    <span className="quick-insight-label">Nearest GSS</span>
                    <strong>{selectedGssDistance ? `${selectedGssDistance} km` : 'Pending'}</strong>
                  </div>
                  <div className={`quick-insight-card ${revenueWarning ? 'tone-risk' : 'tone-good'}`}>
                    <span className="quick-insight-label">Constraint signal</span>
                    <strong>{revenueWarning ? 'Needs verification' : 'No active warning'}</strong>
                  </div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                  <h3 style={{ color: '#38bdf8', margin: 0 }}>Diligence Report</h3>
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <button onClick={onExpandReport} className="btn-secondary" style={{ padding: '0.4rem' }}>
                      <Maximize2 size={14} />
                    </button>
                    <button onClick={onDownloadPdf} className="btn-primary" style={{ width: 'auto', padding: '0.4rem', fontSize: '0.8rem' }}>
                      <Download size={14} />
                    </button>
                  </div>
                </div>
                <div className="markdown-body" ref={reportRef}>
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{report}</ReactMarkdown>
                </div>
              </div>
            )}
          </div>
        )}

        <details className="advanced-options-details" style={{ marginTop: '1rem', borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: '1rem' }}>
          <summary style={{ cursor: 'pointer', color: '#94a3b8', fontSize: '0.9rem', marginBottom: '1rem', outline: 'none', display: 'flex', alignItems: 'center', gap: '0.5rem', userSelect: 'none' }}>
            <Layers size={14} /> Advanced Analyst Tools
          </summary>
          <div className="glass-card nested-card" style={{ borderTop: '4px solid #ef4444', marginBottom: '1rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem', fontWeight: 600, color: '#ef4444' }}>
              <Shield size={18} /> Proprietary Vault
            </div>
            <input type="text" className="input-field" placeholder="GSS Name" value={intelTargetGss} onChange={(e) => setIntelTargetGss(e.target.value)} />
            <textarea className="input-field" placeholder="Specific rules..." rows="2" value={intelText} onChange={(e) => setIntelText(e.target.value)} style={{ resize: 'vertical' }} />
            <button onClick={onSubmitIntel} disabled={isSubmittingIntel || !intelTargetGss || !intelText} className="btn-primary" style={{ background: '#ef4444', border: 'none' }}>
              Embed into Data Moat
            </button>
            {intelStatus === 'success' && <div style={{ color: '#10b981', fontSize: '0.8rem', textAlign: 'center' }}>Secured ✓</div>}
          </div>

          <div className="glass-card nested-card">
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem', color: '#38bdf8', fontWeight: 600 }}>
              <MessageSquarePlus size={18} /> Analyst feedback loop
            </div>
            <textarea
              className="input-field"
              placeholder="Add correction, missed constraint, or better ranking guidance for future runs."
              rows="3"
              value={feedbackText}
              onChange={(e) => setFeedbackText(e.target.value)}
              style={{ resize: 'vertical' }}
            />
            <button onClick={onSubmitFeedback} disabled={isSubmittingFeedback || !feedbackText.trim()} className="btn-secondary">
              {isSubmittingFeedback ? <><Loader size={14} className="spin-inline" /> Saving...</> : 'Save feedback'}
            </button>
            {feedbackSuccess && <div style={{ color: '#10b981', fontSize: '0.8rem' }}>Feedback captured for future runs.</div>}
          </div>
        </details>
      </div>
    </div>
  );
}
