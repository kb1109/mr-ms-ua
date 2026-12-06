/**
 * Tabulator Dashboard Controller (Mr. & Ms. UA 2027)
 * Real-time Pre-Pageant (50%), Coronation (50%), Final Four Q&A (Reset to 0), per-segment standings, verification & export.
 */

let activeCategoryId = 1;
let activeStageFilter = null; // null | 'preliminary' | 'final_four'
let activeSegmentId = null;   // null or segmentId
let currentTabulationData = null;

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

document.addEventListener('DOMContentLoaded', async () => {
  const user = await Auth.requireAuth('tabulator');
  if (!user) return;

  await loadCategories();
  await refreshTabulation();

  RealTime.connect();
  RealTime.on('score_submitted', (data) => {
    const segLabel = data.segmentName ? ` [${data.segmentName}]` : '';
    showToast(`⚡ Judge submitted scores for #${data.candidateNumber} (${data.candidateName})${segLabel}!`, 'info');
    refreshTabulation();
  });
  RealTime.on('score_unlocked', (data) => {
    showToast(`Score unlocked for Candidate #${data.candidateNumber}`, 'warning');
    refreshTabulation();
  });
  RealTime.on('finalists_updated', () => {
    showToast('Final Four qualifiers updated!', 'info');
    refreshTabulation();
  });
  RealTime.on('results_verified', () => {
    showToast('Tabulation marked as Verified!', 'success');
    refreshTabulation();
  });
  RealTime.on('results_finalized', () => {
    showToast('Official results have been finalized by Admin.', 'success');
    refreshTabulation();
  });
  RealTime.on('poll_refresh', () => refreshTabulation());
});

async function loadCategories() {
  try {
    const res = await API.get('/categories');
    const categories = res.categories || [];

    const container = document.getElementById('category-selector-tabs');
    if (container) {
      if (categories.length > 0 && !categories.some(c => c.id === activeCategoryId)) {
        activeCategoryId = categories[0].id;
      }

      container.innerHTML = categories.map(cat => `
        <button class="tab-btn ${cat.id === activeCategoryId ? 'active' : ''}" data-id="${cat.id}">
          👑 ${escapeHtml(cat.name)}
        </button>
      `).join('');

      container.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
          container.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
          e.currentTarget.classList.add('active');
          activeCategoryId = parseInt(e.currentTarget.dataset.id, 10);
          activeStageFilter = null;
          activeSegmentId = null;
          refreshTabulation();
        });
      });
    }
  } catch (err) {
    showToast('Failed to load categories: ' + err.message, 'error');
  }
}

window.selectTabulatorScope = function(stage, segmentId) {
  activeStageFilter = stage || null;
  activeSegmentId = segmentId || null;
  refreshTabulation();
};

window.openPrePageantModal = function() {
  openModal('prepageant-modal');
  if (window.PrePageantEncoder) {
    PrePageantEncoder.loadAndRender('tabulator-prepageant-body', activeCategoryId, () => {
      refreshTabulation();
    });
  }
};

window.advanceTop4Finalists = async function() {
  if (!confirm('Advance the Top 4 Preliminary leaders into the Final Four Question & Answer round (scores reset to 0)?')) return;
  try {
    const res = await API.post(`/contestants/advance-top4/${activeCategoryId}`, { limit: 4 });
    showToast(res.message, 'success');
    refreshTabulation();
  } catch (err) {
    showToast(err.message, 'error');
  }
};

async function refreshTabulation() {
  try {
    const overallRes = await API.get(`/results/live/${activeCategoryId}`);
    const overallTab = overallRes.tabulation;

    if (activeSegmentId && !(overallTab.segments || []).some(s => s.id === activeSegmentId)) {
      activeSegmentId = null;
    }

    renderSegmentTabs(overallTab);

    const matrixQuery = activeSegmentId ? `?segmentId=${activeSegmentId}` : '';
    const matrixRes = await API.get(`/scores/matrix/${activeCategoryId}${matrixQuery}`);

    let viewTabData = overallTab;
    let viewSegments = overallTab.segments || [];
    let viewTitle = 'Final & Overall Standings';
    let isSingleSeg = false;

    if (activeSegmentId) {
      const segRes = await API.get(`/results/segment/${activeSegmentId}`);
      viewTabData = segRes.tabulation;
      isSingleSeg = true;
    } else if (activeStageFilter === 'preliminary' && overallTab.preliminary) {
      viewTabData = overallTab.preliminary;
      viewSegments = overallTab.preliminary.segments || [];
      viewTitle = 'Preliminary Round (Pre-Pageant 50% + Coronation Night 50%)';
    } else if (activeStageFilter === 'final_four' && overallTab.finalFour) {
      viewTabData = overallTab.finalFour;
      viewSegments = overallTab.finalFour.segments || [];
      viewTitle = 'Final Four Question & Answer (Scores Reset to Zero)';
    }

    currentTabulationData = viewTabData;

    renderSubmissionMonitor(matrixRes);
    renderRankingsTable(viewTabData, isSingleSeg, viewTitle, viewSegments);
    renderVerificationControls(overallTab, isSingleSeg ? viewTabData : null);

    const tsEl = document.getElementById('last-updated-ts');
    if (tsEl) tsEl.innerText = `Updated: ${new Date().toLocaleTimeString()}`;
  } catch (err) {
    console.error('Tabulation refresh error:', err);
  }
}

function renderSegmentTabs(overallTab) {
  const container = document.getElementById('tabulator-segment-tabs');
  if (!container) return;

  const segments = overallTab.segments || [];
  const segTabs = overallTab.segmentTabulations || [];
  const prelimDone = overallTab.preliminary && overallTab.preliminary.allJudgesCompleted;
  const f4Done = overallTab.finalFour && overallTab.finalFour.allJudgesCompleted;

  let html = `
    <button type="button"
            class="segment-pill ${!activeSegmentId && !activeStageFilter ? 'active' : ''} ${overallTab.allJudgesCompleted ? 'completed' : ''}"
            onclick="selectTabulatorScope(null, null)">
      <span class="segment-pill-order">🏆</span>
      <div>
        <div class="segment-pill-title">Final Standings</div>
        <div class="segment-pill-sub">${overallTab.allJudgesCompleted ? '✓ Complete' : 'Overall / Combined'}</div>
      </div>
    </button>
    <button type="button"
            class="segment-pill ${!activeSegmentId && activeStageFilter === 'preliminary' ? 'active' : ''} ${prelimDone ? 'completed' : ''}"
            onclick="selectTabulatorScope('preliminary', null)">
      <span class="segment-pill-order">P</span>
      <div>
        <div class="segment-pill-title">Preliminary (100%)</div>
        <div class="segment-pill-sub">${prelimDone ? '✓ Pre + Coronation Ready' : 'Pre 50% + Cor 50%'}</div>
      </div>
    </button>
  `;

  if (overallTab.hasFinalFour) {
    html += `
      <button type="button"
              class="segment-pill ${!activeSegmentId && activeStageFilter === 'final_four' ? 'active' : ''} ${f4Done ? 'completed' : ''}"
              onclick="selectTabulatorScope('final_four', null)">
        <span class="segment-pill-order">F4</span>
        <div>
          <div class="segment-pill-title">Final Four Q&amp;A (Reset to 0)</div>
          <div class="segment-pill-sub">${overallTab.hasFinalistsSelected ? `${overallTab.finalistsCount} Finalists` : 'Select Top 4 First'}</div>
        </div>
      </button>
    `;
  }

  html += segments.map((seg, idx) => {
    const segStat = segTabs.find(st => st.segmentId === seg.id);
    const done = segStat && segStat.allJudgesCompleted;
    const isActive = activeSegmentId === seg.id;
    const stageShort = seg.round_stage === 'pre_pageant' ? 'PRE' : (seg.round_stage === 'final_four' ? 'Q&A' : 'COR');
    return `
      <button type="button"
              class="segment-pill ${isActive ? 'active' : ''} ${done ? 'completed' : ''}"
              onclick="selectTabulatorScope(null, ${seg.id})">
        <span class="segment-pill-order">${idx + 1}</span>
        <div>
          <div style="font-size:0.62rem; text-transform:uppercase; opacity:0.75;">${stageShort}</div>
          <div class="segment-pill-title">${escapeHtml(seg.name)} (${seg.weight_percent}%)</div>
          <div class="segment-pill-sub">${done ? '✓ Complete' : '⏳ In Progress'}</div>
        </div>
      </button>
    `;
  }).join('');

  container.innerHTML = html;
}

function renderSubmissionMonitor(matrixData) {
  const tableHead = document.getElementById('matrix-table-head');
  const tableBody = document.getElementById('matrix-table-body');
  const titleEl = document.getElementById('matrix-panel-title');
  if (!tableHead || !tableBody) return;

  const isSingleSeg = matrixData.segmentId !== null && matrixData.segment;
  if (titleEl) {
    titleEl.innerText = isSingleSeg
      ? `Judge Submission Monitor — ${matrixData.segment.name}`
      : 'Judge Submission Monitor — Applicable Segments';
  }

  tableHead.innerHTML = `
    <tr>
      <th>Contestant</th>
      ${matrixData.judges.map(j => `<th style="text-align:center;">${escapeHtml(j.full_name)}</th>`).join('')}
      <th style="text-align:center;">Progress</th>
    </tr>
  `;

  if (!matrixData.matrix || matrixData.matrix.length === 0) {
    tableBody.innerHTML = `
      <tr>
        <td colspan="${matrixData.judges.length + 2}" style="text-align:center; padding: 2.5rem; color: var(--color-text-muted);">
          No contestants registered in this category yet.
        </td>
      </tr>
    `;
    return;
  }

  tableBody.innerHTML = matrixData.matrix.map(row => {
    const judgeCells = matrixData.judges.map(j => {
      const status = row.judges[j.judge_id];
      if (!status) {
        return `<td class="matrix-status-cell"><span class="status-pending">⏳ Pending</span></td>`;
      }
      if (isSingleSeg) {
        return status.isSubmitted
          ? `<td class="matrix-status-cell"><span class="status-submitted">✓ Submitted</span></td>`
          : `<td class="matrix-status-cell"><span class="status-pending">⏳ Pending</span></td>`;
      }
      return status.isSubmitted
        ? `<td class="matrix-status-cell"><span class="status-submitted">✓ All (${status.completedSegmentsCount}/${status.totalSegmentsCount})</span></td>`
        : `<td class="matrix-status-cell"><span class="status-pending">⏳ ${status.completedSegmentsCount}/${status.totalSegmentsCount} Segs</span></td>`;
    }).join('');

    const overallBadge = row.isFullySubmitted
      ? `<span class="badge badge-success">✓ Complete (${row.judgesCompletedCount}/${row.totalJudges})</span>`
      : `<span class="badge badge-warning">Incomplete (${row.judgesCompletedCount}/${row.totalJudges})</span>`;

    return `
      <tr>
        <td>
          <div style="display:flex; align-items:center; gap:0.75rem;">
            <div style="font-weight:800; color:var(--color-gold-muted);">#${row.candidateNumber}</div>
            <div>
              <div style="font-weight:700; color:var(--color-navy-dark);">
                ${escapeHtml(row.fullName)}
                ${row.isFinalist ? '<span class="badge badge-gold" style="font-size:0.65rem; margin-left:0.35rem;">Final Four</span>' : ''}
              </div>
              <div style="font-size:0.75rem; color:var(--color-text-muted);">${escapeHtml(row.department)}</div>
            </div>
          </div>
        </td>
        ${judgeCells}
        <td style="text-align:center;">${overallBadge}</td>
      </tr>
    `;
  }).join('');
}

function renderRankingsTable(tabData, isSingleSegment, viewTitle, viewSegments) {
  const thead = document.getElementById('rankings-table-head');
  const tbody = document.getElementById('rankings-table-body');
  const titleEl = document.getElementById('rankings-panel-title');
  const subEl = document.getElementById('rankings-formula-subtitle');
  if (!tbody || !thead) return;

  if (titleEl) {
    titleEl.innerText = isSingleSegment
      ? `Segment Standings: ${tabData.segmentName} (${tabData.weightPercent}%)`
      : (viewTitle || 'Calculated Standings & Rankings');
  }
  if (subEl) {
    if (isSingleSegment) {
      subEl.innerHTML = `Formula: <code>Judge Segment Score = Σ(Criterion × Weight%)</code> | <code>Segment Avg = Average(All Judges)</code>`;
    } else if (activeStageFilter === 'final_four') {
      subEl.innerHTML = `Final Four Q&amp;A (Reset to Zero): <code>Score = Beauty (50%) + Wit (50%)</code>`;
    } else {
      subEl.innerHTML = `Preliminary = <code>Pre-Pageant (50%) + Coronation Night (50%)</code> | Final Four Q&amp;A = <code>Beauty (50%) + Wit (50%) [Reset to 0]</code>`;
    }
  }

  thead.innerHTML = `
    <tr>
      <th style="width: 140px;">Rank</th>
      <th>Candidate</th>
      <th>${isSingleSegment ? 'Criteria Averages' : 'Segment Breakdown'}</th>
      <th>Judge Weighted Breakdown</th>
      <th style="text-align: right;">${isSingleSegment ? 'Segment Avg (100pt)' : 'Score'}</th>
      <th style="text-align: center;">Status</th>
    </tr>
  `;

  if (!tabData.rankings || tabData.rankings.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" style="text-align:center; padding: 3rem 1.5rem; color: var(--color-text-muted);">
          No candidate rankings available. Awaiting candidate registration and judge submissions.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = tabData.rankings.map(c => {
    let rankDisplay;
    if (!c.isComplete) {
      rankDisplay = `<span class="badge badge-danger">Incomplete</span>`;
    } else if (c.tieStatus === 'TIED') {
      rankDisplay = `<span class="badge badge-warning">T-${c.rank} (Tied)</span>`;
    } else if (c.rank === 1) {
      rankDisplay = `<span class="badge badge-gold" style="font-size:0.95rem;">👑 1st Place (Rank 1)</span>`;
    } else if (c.rank === 2) {
      rankDisplay = `<strong style="color:var(--color-navy-primary);">2nd Place (Rank 2)</strong>`;
    } else if (c.rank === 3) {
      rankDisplay = `<strong style="color:var(--color-navy-primary);">3rd Place (Rank 3)</strong>`;
    } else {
      rankDisplay = `Rank ${c.rank}`;
    }

    let midBreakdownHtml = '';
    if (isSingleSegment) {
      midBreakdownHtml = Object.values(c.criterionAverages || {}).map(ca => `
        <div style="font-size:0.78rem; margin-bottom:0.15rem;">
          <span style="color:var(--color-text-muted);">${escapeHtml(ca.name)} (${ca.weight}%):</span>
          <strong style="color:var(--color-navy-dark);">${ca.count > 0 ? ca.average.toFixed(2) : '—'}</strong>
        </div>
      `).join('');
    } else {
      const segList = Object.values(c.segmentAverages || {});
      midBreakdownHtml = segList.map(sa => `
        <div style="font-size:0.76rem; margin-bottom:0.15rem;">
          <span style="color:var(--color-text-muted);">${escapeHtml(sa.segmentName)} (${sa.weightPercent}%):</span>
          <strong style="color:var(--color-navy-dark);">${sa.isComplete ? sa.average.toFixed(2) : 'Pending'}</strong>
        </div>
      `).join('');
      if (c.preliminaryScore !== undefined && c.finalFourScore !== null && c.finalFourScore !== undefined) {
        midBreakdownHtml = `
          <div style="font-size:0.76rem; color:var(--color-navy-primary); font-weight:700; margin-bottom:0.25rem;">
            Preliminary: ${c.preliminaryScore.toFixed(2)} (Pre: ${(c.prePageantSubtotal || 0).toFixed(2)} + Cor: ${(c.coronationSubtotal || 0).toFixed(2)})
          </div>
          ${midBreakdownHtml}
        `;
      }
    }

    const judgeScoresHtml = (c.judgeBreakdowns || []).map(jb => `
      <div style="font-size:0.8rem; margin-bottom:0.15rem;">
        <span style="color:var(--color-text-muted);">${escapeHtml(jb.judgeName.split(' ').slice(0, 2).join(' '))}:</span>
        <strong style="color:var(--color-navy-dark);">${jb.isComplete ? jb.weightedTotal.toFixed(2) : 'Pending'}</strong>
      </div>
    `).join('');

    return `
      <tr style="${c.rank === 1 && c.isComplete ? 'background:#FCF8EE;' : ''}">
        <td style="font-weight:700;">
          ${rankDisplay}
          ${c.isFinalist ? '<div style="margin-top:0.25rem;"><span class="badge badge-gold" style="font-size:0.65rem;">★ Final Four</span></div>' : ''}
        </td>
        <td>
          <div style="display:flex; align-items:center; gap:0.75rem;">
            <img src="${c.photoUrl || '/assets/placeholder-contestant.jpg'}" style="width:40px; height:40px; border-radius:var(--radius-sm); object-fit:cover;" />
            <div>
              <div style="font-weight:700; color:var(--color-navy-dark);">#${c.candidateNumber} - ${escapeHtml(c.fullName)}</div>
              <div style="font-size:0.78rem; color:var(--color-text-muted);">${escapeHtml(c.department)}</div>
            </div>
          </div>
        </td>
        <td>${midBreakdownHtml}</td>
        <td>${judgeScoresHtml}</td>
        <td style="text-align:right;">
          <strong style="font-size:1.2rem; color:${c.isComplete ? 'var(--color-navy-dark)' : 'var(--color-text-muted)'};">
            ${c.isComplete ? c.finalAggregateScore.toFixed(4) : 'N/A'}
          </strong>
          ${c.stageLabel ? `<div style="font-size:0.7rem; color:var(--color-text-muted);">${escapeHtml(c.stageLabel)}</div>` : ''}
          ${isSingleSegment && c.isComplete ? `<div style="font-size:0.74rem; color:var(--color-text-muted);">+${c.weightedContribution.toFixed(4)} stage pts</div>` : ''}
        </td>
        <td style="text-align:center;">
          ${c.isComplete
            ? `<span class="badge badge-success">Official</span>`
            : `<span class="badge badge-warning">Missing ${c.totalJudgesCount - c.completeJudgesCount} judge(s)</span>`}
        </td>
      </tr>
    `;
  }).join('');
}

function renderVerificationControls(overallTab, activeSegTab) {
  const container = document.getElementById('verification-controls-wrap');
  if (!container) return;

  const status = overallTab.status;
  const isVerified = status && status.is_verified === 1;
  const isFinalized = status && status.is_finalized === 1;
  const scopeDesc = activeSegTab
    ? `Viewing Segment: ${activeSegTab.segmentName}`
    : (activeStageFilter === 'preliminary'
        ? 'Viewing Preliminary Round (Pre-Pageant 50% + Coronation 50%)'
        : (activeStageFilter === 'final_four'
            ? 'Viewing Final Four Q&A (Reset to Zero)'
            : 'Viewing Final Overall Standings'));

  container.innerHTML = `
    <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:1rem;">
      <div>
        <div style="display:flex; align-items:center; gap:0.75rem; margin-bottom:0.25rem; flex-wrap:wrap;">
          <span style="font-weight:700; color:var(--color-navy-dark);">Tabulation Status:</span>
          ${isVerified ? '<span class="badge badge-success">✓ Verified by Tabulator</span>' : '<span class="badge badge-warning">Unverified</span>'}
          ${isFinalized ? '<span class="badge badge-gold">Published to Public</span>' : '<span class="badge badge-navy" style="background:#0B2A5B; color:#fff;">Pending Admin Finalization</span>'}
        </div>
        <div style="font-size:0.8rem; color:var(--color-text-muted);">
          <strong>${escapeHtml(scopeDesc)}</strong> • ${isVerified ? `Verified by ${escapeHtml(status.verified_by_name || 'Tabulator')} on ${formatDate(status.verified_at)}` : 'Encode Pre-Pageant scores, complete Coronation segments, advance Top 4 for Q&A, then click Verify.'}
        </div>
      </div>

      <div style="display:flex; gap:0.75rem; flex-wrap:wrap;">
        <button class="btn btn-navy btn-sm" onclick="exportCsvReport()">
          📥 Export CSV
        </button>
        <button class="btn btn-outline btn-sm" style="color:var(--color-navy-dark); border-color:var(--color-navy-dark);" onclick="openPrintableReport()">
          🖨️ Printable PDF Sheet
        </button>
        ${!isVerified ? `
          <button class="btn btn-gold btn-sm" onclick="verifyTabulation()" ${!overallTab.allJudgesCompleted ? 'disabled title="Complete Preliminary and Final Four Q&A scoring before verification"' : ''}>
            ✓ Mark Category Verified
          </button>
        ` : ''}
      </div>
    </div>
  `;
}

window.verifyTabulation = async function() {
  if (!confirm('Are you sure you want to officially verify this category tabulation across all rounds?')) return;

  try {
    const res = await API.post(`/results/verify/${activeCategoryId}`);
    showToast(res.message, 'success');
    refreshTabulation();
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.exportCsvReport = function() {
  const token = API.getToken();
  const extra = activeSegmentId
    ? `&segmentId=${activeSegmentId}`
    : (activeStageFilter ? `&stage=${encodeURIComponent(activeStageFilter)}` : '');
  window.open(`/api/reports/csv/${activeCategoryId}?token=${encodeURIComponent(token)}${extra}`, '_blank');
  showToast('Downloading official CSV with cryptographic SHA-256 seal...', 'info');
};

window.openPrintableReport = async function() {
  try {
    const extra = activeSegmentId
      ? `?segmentId=${activeSegmentId}`
      : (activeStageFilter ? `?stage=${encodeURIComponent(activeStageFilter)}` : '');
    const res = await API.get(`/reports/printable/${activeCategoryId}${extra}`);
    const modalBody = document.getElementById('printable-report-modal-body');

    const titleScope = res.isSegmentReport
      ? `${res.tabulation.categoryName} — ${res.tabulation.segmentName} (${res.tabulation.weightPercent}%)`
      : `${res.tabulation.categoryName} Official Standings`;

    const rankingsHtml = res.tabulation.rankings.map(c => `
      <tr>
        <td style="text-align:center; font-weight:800;">${c.rank > 0 ? (c.tieStatus === 'TIED' ? `T-${c.rank}` : c.rank) : 'Inc'}</td>
        <td style="text-align:center; font-weight:700;">#${c.candidateNumber}</td>
        <td><strong>${escapeHtml(c.fullName)}</strong></td>
        <td>${escapeHtml(c.department)}</td>
        <td style="text-align:right; font-weight:800; font-size:1.1rem;">${c.isComplete ? c.finalAggregateScore.toFixed(4) : 'INCOMPLETE'}</td>
      </tr>
    `).join('');

    modalBody.innerHTML = `
      <div id="print-area" style="padding:1rem;">
        <div style="text-align:center; margin-bottom:1.5rem; border-bottom:2px solid var(--color-navy-dark); padding-bottom:1rem;">
          <h2 style="font-size:1.4rem; color:var(--color-navy-dark); margin-bottom:0.25rem;">UNIVERSITY OF THE ASSUMPTION</h2>
          <h3 style="font-size:1.1rem; color:var(--color-gold-muted); margin-bottom:0.5rem;">MR. &amp; MS. UA 2027 OFFICIAL TABULATION CERTIFICATE</h3>
          <div style="font-size:0.9rem; font-weight:700; color:var(--color-navy-primary);">${escapeHtml(titleScope)}</div>
          <div style="font-size:0.75rem; color:var(--color-text-muted); margin-top:0.25rem;">Generated by: ${escapeHtml(res.generatedBy)} • ${formatDate(res.generatedAt)}</div>
        </div>

        <table class="data-table" style="margin-bottom:1.5rem;">
          <thead>
            <tr>
              <th style="text-align:center;">Rank</th>
              <th style="text-align:center;">No.</th>
              <th>Contestant Name</th>
              <th>Department / College</th>
              <th style="text-align:right;">${res.isSegmentReport ? 'Segment Avg (100pt)' : 'Official Score'}</th>
            </tr>
          </thead>
          <tbody>
            ${rankingsHtml}
          </tbody>
        </table>

        <div style="display:grid; grid-template-columns:repeat(3, 1fr); gap:1.5rem; margin-top:3rem; text-align:center;">
          ${res.tabulation.judges.map(j => `
            <div>
              <div style="border-bottom:1px solid #1D2A3A; height:40px;"></div>
              <div style="font-weight:700; font-size:0.85rem; margin-top:0.35rem;">${escapeHtml(j.full_name)}</div>
              <div style="font-size:0.75rem; color:var(--color-text-muted);">Board of Judges</div>
            </div>
          `).join('')}
        </div>

        <div style="margin-top:2.5rem; padding:0.75rem; background:#FAFBFD; border:1px dashed var(--color-border); border-radius:var(--radius-sm); font-size:0.72rem; word-break:break-all;">
          <strong>Cryptographic Integrity Seal (SHA-256):</strong> <code>${res.sha256IntegrityHash}</code>
        </div>
      </div>
    `;

    openModal('printable-report-modal');
  } catch (err) {
    showToast('Failed to generate printable report: ' + err.message, 'error');
  }
};

window.printReportDocument = function() {
  window.print();
};
