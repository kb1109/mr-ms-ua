/**
 * Judge Dashboard Controller
 * Handles per-segment contestant evaluation, real-time weighted calculation, review modals, and locked submissions.
 */

let currentJudge = null;
let assignments = [];
let selectedCategory = null;
let selectedSegment = null;
let selectedContestant = null;
let currentCriteria = [];
let currentScores = {}; // criterionId -> number
let isLockedSubmission = false;

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

document.addEventListener('DOMContentLoaded', async () => {
  currentJudge = await Auth.requireAuth('judge');
  if (!currentJudge) return;

  await loadJudgeAssignments();

  document.getElementById('confirm-submit-btn')?.addEventListener('click', submitScores);
});

async function loadJudgeAssignments() {
  try {
    const res = await API.get('/scores/my-assignments');
    assignments = res.assignments || [];

    if (assignments.length === 0) {
      document.getElementById('judge-main-area').innerHTML = `
        <div class="panel" style="text-align: center; padding: 4rem;">
          <h3>No Categories Assigned</h3>
          <p style="color: var(--color-text-muted);">You have not yet been assigned to any pageant categories. Please contact the administrator.</p>
        </div>
      `;
      return;
    }

    renderCategoryTabs();
  } catch (err) {
    showToast('Failed to load assignments: ' + err.message, 'error');
  }
}

function renderCategoryTabs() {
  const container = document.getElementById('category-tabs');
  if (!container) return;

  container.innerHTML = assignments.map((a, idx) => `
    <button class="tab-btn ${idx === 0 ? 'active' : ''}" data-index="${idx}">
      🏆 ${escapeHtml(a.category.name)}
    </button>
  `).join('');

  container.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      container.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      e.currentTarget.classList.add('active');
      const idx = parseInt(e.currentTarget.dataset.index, 10);
      selectCategory(idx);
    });
  });

  selectCategory(0);
}

function selectCategory(index) {
  selectedCategory = assignments[index];
  selectedContestant = null;

  renderSegmentSelector();

  if (selectedCategory.segments && selectedCategory.segments.length > 0) {
    const firstOpen = selectedCategory.segments.find(s => s.isOpen);
    selectSegment((firstOpen || selectedCategory.segments[0]).id);
  } else {
    selectedSegment = null;
    currentCriteria = [];
    renderNoSegmentsState();
  }
}

function renderNoSegmentsState() {
  const segStrip = document.getElementById('segment-selector-strip');
  const formCont = document.getElementById('criteria-form-container');
  const strip = document.getElementById('contestant-chips-strip');
  if (segStrip) segStrip.innerHTML = '<div style="color: var(--color-text-muted); font-size:0.88rem;">No segments configured for this category yet.</div>';
  if (strip) strip.innerHTML = '';
  if (formCont) {
    formCont.innerHTML = `
      <div class="panel" style="text-align:center; padding:3rem 1.5rem;">
        <h3 style="color:var(--color-navy-dark);">No Judging Segments Configured</h3>
        <p style="color:var(--color-text-muted);">Please contact the Pageant Administrator to configure judging segments and criteria.</p>
      </div>
    `;
  }
}

function getStageBadge(roundStage) {
  if (roundStage === 'pre_pageant') return 'Pre-Pageant';
  if (roundStage === 'final_four') return 'Final Four (Reset to 0)';
  return 'Coronation Night';
}

function renderSegmentSelector() {
  const strip = document.getElementById('segment-selector-strip');
  if (!strip || !selectedCategory) return;

  const segments = selectedCategory.segments || [];
  if (segments.length === 0) {
    strip.innerHTML = '';
    return;
  }

  strip.innerHTML = segments.map((seg, idx) => {
    const isActive = selectedSegment && selectedSegment.id === seg.id;
    const allDone = seg.totalContestantsCount > 0 && seg.completedContestantsCount === seg.totalContestantsCount;
    const stageBadge = getStageBadge(seg.round_stage);
    const statusText = !seg.isOpen
      ? `⛔ Closed • ${seg.completedContestantsCount}/${seg.totalContestantsCount}`
      : (allDone ? `✓ Complete (${seg.completedContestantsCount}/${seg.totalContestantsCount})` : `${seg.completedContestantsCount}/${seg.totalContestantsCount} Scored`);

    return `
      <button type="button"
              class="segment-pill ${isActive ? 'active' : ''} ${allDone ? 'completed' : ''}"
              onclick="selectSegment(${seg.id})">
        <span class="segment-pill-order">${idx + 1}</span>
        <div>
          <div style="font-size:0.65rem; text-transform:uppercase; letter-spacing:0.4px; opacity:0.8;">${stageBadge}</div>
          <div class="segment-pill-title">${escapeHtml(seg.name)} <span style="opacity:0.85;">(${seg.weight_percent}%)</span></div>
          <div class="segment-pill-sub">${statusText}</div>
        </div>
      </button>
    `;
  }).join('');
}

window.selectSegment = function(segmentId) {
  if (!selectedCategory) return;
  const seg = (selectedCategory.segments || []).find(s => s.id === segmentId);
  if (!seg) return;

  selectedSegment = seg;
  currentCriteria = seg.criteria || [];

  renderSegmentSelector();
  updateSegmentBanner();
  renderContestantChips();

  const contestants = selectedSegment.contestants || [];
  if (contestants.length > 0) {
    // Keep same candidate number/id if already selected, otherwise pick first pending or first candidate
    const prevId = selectedContestant ? selectedContestant.id : null;
    const matchPrev = prevId ? contestants.find(c => c.id === prevId) : null;
    const firstPending = contestants.find(c => !c.isSubmitted);
    const target = matchPrev || firstPending || contestants[0];
    selectContestant(target.id);
  } else {
    selectedContestant = null;
    const titleEl = document.getElementById('current-candidate-title');
    const deptEl = document.getElementById('current-candidate-dept');
    const imgEl = document.getElementById('current-candidate-img');
    const formCont = document.getElementById('criteria-form-container');
    const banner = document.getElementById('locked-status-banner');

    if (titleEl) titleEl.innerText = 'No Candidates Registered';
    if (deptEl) deptEl.innerText = selectedCategory.category.name;
    if (imgEl) imgEl.src = '/assets/placeholder-contestant.jpg';
    if (banner) banner.style.display = 'none';
    if (formCont) {
      formCont.innerHTML = `
        <div class="panel" style="text-align:center; padding:3.5rem 1.5rem; margin-top:1.5rem;">
          <div style="font-size:2.5rem; margin-bottom:0.75rem;">👥</div>
          <h3 style="color:var(--color-navy-dark); margin-bottom:0.5rem;">No Candidates Available Yet</h3>
          <p style="color:var(--color-text-muted); max-width:480px; margin:0 auto; font-size:0.92rem;">
            Candidates for ${escapeHtml(selectedCategory.category.name)} will appear here once registered by the Pageant Committee.
          </p>
        </div>
      `;
    }
  }
};

function updateSegmentBanner() {
  if (!selectedSegment) return;
  const nameEl = document.getElementById('active-segment-name');
  const descEl = document.getElementById('active-segment-desc');
  const weightEl = document.getElementById('active-segment-weight');
  const progEl = document.getElementById('active-segment-progress');

  if (nameEl) nameEl.innerText = `[${getStageBadge(selectedSegment.round_stage)}] ${selectedSegment.name}`;
  if (descEl) descEl.innerText = selectedSegment.description || 'Score each criterion below for this segment.';
  if (weightEl) {
    weightEl.innerText = selectedSegment.round_stage === 'final_four'
      ? `${selectedSegment.weight_percent}% of Final Four (Reset to 0)`
      : `${selectedSegment.weight_percent}% of Preliminary Score`;
  }
  if (progEl) {
    const done = selectedSegment.completedContestantsCount || 0;
    const total = selectedSegment.totalContestantsCount || 0;
    progEl.innerText = `${done} / ${total} Candidates Scored`;
    progEl.className = `badge ${done === total && total > 0 ? 'badge-success' : 'badge-warning'}`;
  }
}

function renderContestantChips() {
  const strip = document.getElementById('contestant-chips-strip');
  if (!strip || !selectedSegment) return;

  const contestants = selectedSegment.contestants || [];
  if (contestants.length === 0) {
    strip.innerHTML = '<div style="color: var(--color-text-muted); font-size: 0.88rem; padding: 0.5rem 0;">Awaiting candidate registration by the committee...</div>';
    return;
  }

  strip.innerHTML = contestants.map(con => `
    <div class="candidate-chip ${selectedContestant && selectedContestant.id === con.id ? 'active' : ''} ${con.isSubmitted ? 'completed' : ''}"
         data-id="${con.id}" onclick="selectContestant(${con.id})">
      <div style="width: 44px; height: 44px; border-radius: var(--radius-sm); overflow: hidden; background: #0A2147; flex-shrink: 0;">
        <img src="${con.photo_url || '/assets/placeholder-contestant.jpg'}" alt="${escapeHtml(con.full_name)}" style="width:100%; height:100%; object-fit:cover;" />
      </div>
      <div>
        <div style="font-weight: 800; font-size: 0.82rem; color: var(--color-gold-muted);">Candidate #${con.candidate_number}</div>
        <div style="font-weight: 700; font-size: 0.95rem; color: var(--color-navy-dark);">${escapeHtml(con.full_name)}</div>
        <div style="font-size: 0.72rem; color: ${con.isSubmitted ? 'var(--color-success)' : 'var(--color-warning)'}; font-weight:600;">
          ${con.isSubmitted ? `✓ Locked (${con.segmentScore !== null ? con.segmentScore.toFixed(2) : 'Done'})` : '● Segment Pending'}
        </div>
      </div>
    </div>
  `).join('');

  // Toggle "Next Pending Candidate" button visibility
  const nextBtn = document.getElementById('next-pending-btn');
  if (nextBtn) {
    const hasPending = contestants.some(c => !c.isSubmitted && (!selectedContestant || c.id !== selectedContestant.id));
    nextBtn.style.display = hasPending ? 'inline-flex' : 'none';
  }
}

window.jumpToNextPendingCandidate = function() {
  if (!selectedSegment) return;
  const contestants = selectedSegment.contestants || [];
  const next = contestants.find(c => !c.isSubmitted && (!selectedContestant || c.id !== selectedContestant.id));
  if (next) selectContestant(next.id);
};

window.selectContestant = async function(contestantId) {
  if (!selectedSegment) return;
  selectedContestant = (selectedSegment.contestants || []).find(c => c.id === contestantId);
  if (!selectedContestant) return;

  renderContestantChips();

  document.getElementById('current-candidate-title').innerText = `Candidate #${selectedContestant.candidate_number} - ${selectedContestant.full_name}`;
  document.getElementById('current-candidate-dept').innerText = `${selectedContestant.department} • ${selectedSegment.name}`;
  document.getElementById('current-candidate-img').src = selectedContestant.photo_url || '/assets/placeholder-contestant.jpg';

  currentScores = {};
  isLockedSubmission = false;

  try {
    const res = await API.get(`/scores/judge-contestant?contestantId=${contestantId}&segmentId=${selectedSegment.id}`);
    isLockedSubmission = res.isLocked;

    if (res.scores && res.scores.length > 0) {
      res.scores.forEach(s => {
        currentScores[s.criterion_id] = s.score;
      });
      if (document.getElementById('judge-notes-input')) {
        document.getElementById('judge-notes-input').value = res.scores[0].notes || '';
      }
    } else {
      currentCriteria.forEach(cr => {
        currentScores[cr.id] = Math.max(cr.min_score, Math.min(cr.max_score, 85));
      });
      if (document.getElementById('judge-notes-input')) {
        document.getElementById('judge-notes-input').value = '';
      }
    }
  } catch (err) {
    console.error('Error fetching score:', err);
    currentCriteria.forEach(cr => {
      currentScores[cr.id] = Math.max(cr.min_score, Math.min(cr.max_score, 85));
    });
  }

  renderScoringForm();
  updateLiveTotals();
};

function renderScoringForm() {
  const container = document.getElementById('criteria-form-container');
  const lockedBanner = document.getElementById('locked-status-banner');
  const closedBanner = document.getElementById('closed-segment-banner');
  const submitBtn = document.getElementById('open-review-btn');
  const notesField = document.getElementById('judge-notes-input');

  const isClosed = selectedSegment && !selectedSegment.isOpen;
  const isDisabled = isLockedSubmission || isClosed || currentCriteria.length === 0;

  if (lockedBanner) lockedBanner.style.display = isLockedSubmission ? 'flex' : 'none';
  if (closedBanner) closedBanner.style.display = (!isLockedSubmission && isClosed) ? 'flex' : 'none';
  if (notesField) notesField.disabled = isDisabled;

  if (submitBtn) {
    submitBtn.disabled = isDisabled;
    if (isLockedSubmission) {
      submitBtn.innerText = 'Segment Scores Submitted & Locked';
    } else if (isClosed) {
      submitBtn.innerText = 'Segment Closed by Admin';
    } else {
      submitBtn.innerText = 'Review & Submit Segment Scores';
    }
  }

  if (currentCriteria.length === 0) {
    container.innerHTML = `
      <div class="panel" style="text-align:center; padding:2.5rem;">
        <p style="color:var(--color-text-muted); margin:0;">No criteria defined for this segment yet.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = currentCriteria.map(cr => {
    const scoreVal = currentScores[cr.id] !== undefined ? currentScores[cr.id] : Math.max(cr.min_score, Math.min(cr.max_score, 85));
    const weightedVal = (scoreVal * (cr.weight_percent / 100)).toFixed(2);

    return `
      <div class="scoring-card">
        <div class="criterion-header">
          <div>
            <div class="criterion-title">${escapeHtml(cr.name)}</div>
            <div style="font-size: 0.85rem; color: var(--color-text-muted);">${escapeHtml(cr.description || '')}</div>
          </div>
          <span class="criterion-weight">${cr.weight_percent}% of Segment</span>
        </div>
        <div class="score-input-group">
          <input type="range"
                 class="score-range-slider"
                 id="slider-${cr.id}"
                 min="${cr.min_score}"
                 max="${cr.max_score}"
                 step="0.5"
                 value="${scoreVal}"
                 ${isDisabled ? 'disabled' : ''}
                 oninput="syncScoreInput(${cr.id}, this.value, 'range', false)" />

          <input type="number"
                 class="score-number-input"
                 id="num-${cr.id}"
                 min="${cr.min_score}"
                 max="${cr.max_score}"
                 step="0.1"
                 value="${scoreVal}"
                 ${isDisabled ? 'disabled' : ''}
                 oninput="syncScoreInput(${cr.id}, this.value, 'number', false)"
                 onchange="syncScoreInput(${cr.id}, this.value, 'number', true)" />

          <div class="score-weighted-preview">
            Weighted: <strong id="weighted-${cr.id}" style="color:var(--color-navy-dark); font-size:1.1rem;">${weightedVal}</strong> pts
          </div>
        </div>
        <div style="display:flex; justify-content:space-between; font-size:0.75rem; color:var(--color-text-muted); margin-top:0.35rem;">
          <span>Min: ${cr.min_score}</span>
          <span>Max: ${cr.max_score}</span>
        </div>
      </div>
    `;
  }).join('');
}

// Synchronize range slider and number input
window.syncScoreInput = function(criterionId, value, source, enforceClamp = true) {
  const numVal = parseFloat(value);
  if (isNaN(numVal)) return;

  const criterion = currentCriteria.find(c => c.id === criterionId);
  if (!criterion) return;

  const effectiveVal = Math.max(criterion.min_score, Math.min(criterion.max_score, numVal));
  currentScores[criterionId] = effectiveVal;

  if (source === 'range') {
    const numInput = document.getElementById(`num-${criterionId}`);
    if (numInput) numInput.value = effectiveVal;
  } else {
    const rangeInput = document.getElementById(`slider-${criterionId}`);
    if (rangeInput) rangeInput.value = effectiveVal;
    if (enforceClamp) {
      const numInput = document.getElementById(`num-${criterionId}`);
      if (numInput) numInput.value = effectiveVal;
    }
  }

  const weightedEl = document.getElementById(`weighted-${criterionId}`);
  if (weightedEl) {
    weightedEl.innerText = (effectiveVal * (criterion.weight_percent / 100)).toFixed(2);
  }

  updateLiveTotals();
};

function updateLiveTotals() {
  let totalSegmentScore = 0;

  currentCriteria.forEach(cr => {
    const s = currentScores[cr.id] || 0;
    totalSegmentScore += s * (cr.weight_percent / 100);
  });

  const displayEl = document.getElementById('live-total-weighted');
  if (displayEl) {
    displayEl.innerText = totalSegmentScore.toFixed(2);
  }

  const contribEl = document.getElementById('live-overall-contribution');
  if (contribEl && selectedSegment) {
    const contrib = totalSegmentScore * (selectedSegment.weight_percent / 100);
    contribEl.innerText = selectedSegment.round_stage === 'final_four'
      ? `Final Four Q&A (Reset to 0): ${totalSegmentScore.toFixed(2)} pts`
      : `Preliminary Weight: ${selectedSegment.weight_percent}% → Contributes ${contrib.toFixed(2)} pts to Preliminary Score`;
  }
}

window.openReviewModal = function() {
  if (isLockedSubmission || !selectedSegment || !selectedSegment.isOpen || !selectedContestant) return;

  const modalBody = document.getElementById('review-modal-body');
  let totalScore = 0;

  let breakdownHtml = `
    <div style="background:#FAFBFD; border:1px solid var(--color-border); border-left:4px solid var(--color-navy-primary); padding:0.75rem 1rem; border-radius:var(--radius-sm); margin-bottom:1rem;">
      <div style="font-size:0.75rem; text-transform:uppercase; color:var(--color-text-muted); font-weight:700;">Segment</div>
      <div style="font-weight:800; color:var(--color-navy-dark);">${escapeHtml(selectedSegment.name)} (${selectedSegment.weight_percent}% of Overall)</div>
    </div>
    <div style="display:flex; align-items:center; gap:1rem; margin-bottom:1.25rem; padding-bottom:1rem; border-bottom:1px solid var(--color-border);">
      <img src="${selectedContestant.photo_url || '/assets/placeholder-contestant.jpg'}" style="width:60px; height:60px; border-radius:var(--radius-sm); object-fit:cover;" />
      <div>
        <h4 style="font-size:1.15rem; color:var(--color-navy-dark);">${escapeHtml(selectedContestant.full_name)}</h4>
        <div style="font-size:0.85rem; color:var(--color-text-muted);">Candidate #${selectedContestant.candidate_number} • ${escapeHtml(selectedContestant.department)}</div>
      </div>
    </div>
    <table class="data-table" style="margin-bottom:1.25rem;">
      <thead>
        <tr>
          <th>Criterion</th>
          <th style="text-align:center;">Weight</th>
          <th style="text-align:right;">Raw Score</th>
          <th style="text-align:right;">Weighted Pts</th>
        </tr>
      </thead>
      <tbody>
  `;

  currentCriteria.forEach(cr => {
    const raw = currentScores[cr.id] || 0;
    const weighted = raw * (cr.weight_percent / 100);
    totalScore += weighted;

    breakdownHtml += `
      <tr>
        <td><strong>${escapeHtml(cr.name)}</strong></td>
        <td style="text-align:center;">${cr.weight_percent}%</td>
        <td style="text-align:right; font-weight:700;">${raw.toFixed(1)}</td>
        <td style="text-align:right; font-weight:800; color:var(--color-gold-muted);">${weighted.toFixed(2)}</td>
      </tr>
    `;
  });

  const overallContribution = totalScore * (selectedSegment.weight_percent / 100);

  breakdownHtml += `
      </tbody>
      <tfoot>
        <tr style="background:#FAFBFD; border-top:2px solid var(--color-gold);">
          <th colspan="3" style="text-align:right; font-size:1rem;">SEGMENT SCORE:</th>
          <th style="text-align:right; font-size:1.2rem; color:var(--color-navy-dark); font-weight:800;">${totalScore.toFixed(2)} / 100</th>
        </tr>
        <tr>
          <td colspan="4" style="text-align:right; font-size:0.82rem; color:var(--color-text-muted);">
            Overall Pageant Contribution (${selectedSegment.weight_percent}%): <strong>${overallContribution.toFixed(2)} pts</strong>
          </td>
        </tr>
      </tfoot>
    </table>
  `;

  const notesVal = document.getElementById('judge-notes-input')?.value.trim();
  if (notesVal) {
    breakdownHtml += `
      <div style="background:#F5F8FC; padding:0.85rem; border-radius:var(--radius-sm); border-left:3px solid var(--color-gold); font-size:0.85rem;">
        <strong>Segment Notes (AES-256 Encrypted):</strong> ${escapeHtml(notesVal)}
      </div>
    `;
  }

  breakdownHtml += `
    <div style="margin-top:1.25rem; font-size:0.82rem; color:var(--color-danger); display:flex; align-items:center; gap:0.5rem;">
      <span>⚠️</span>
      <span><strong>Important:</strong> Submitting will cryptographically lock your scores for <strong>${escapeHtml(selectedSegment.name)}</strong> only. You can continue scoring other segments independently.</span>
    </div>
  `;

  modalBody.innerHTML = breakdownHtml;
  openModal('review-score-modal');
};

async function submitScores() {
  if (!selectedSegment || !selectedContestant) return;

  const confirmBtn = document.getElementById('confirm-submit-btn');
  confirmBtn.disabled = true;
  confirmBtn.innerText = 'Submitting & Locking...';

  const scoresPayload = currentCriteria.map(cr => ({
    criterionId: cr.id,
    score: currentScores[cr.id]
  }));

  const notes = document.getElementById('judge-notes-input')?.value.trim() || '';

  try {
    const res = await API.post('/scores/submit', {
      contestantId: selectedContestant.id,
      segmentId: selectedSegment.id,
      scores: scoresPayload,
      notes
    });

    closeModal('review-score-modal');
    showToast(res.message || 'Segment scores submitted successfully!', 'success');

    // Update local state for this contestant in this segment
    let segTotal = 0;
    currentCriteria.forEach(cr => {
      segTotal += (currentScores[cr.id] || 0) * (cr.weight_percent / 100);
    });

    isLockedSubmission = true;
    selectedContestant.isSubmitted = true;
    selectedContestant.isLocked = true;
    selectedContestant.segmentScore = parseFloat(segTotal.toFixed(2));
    selectedSegment.completedContestantsCount = (selectedSegment.contestants || []).filter(c => c.isSubmitted).length;

    renderSegmentSelector();
    updateSegmentBanner();
    renderContestantChips();
    renderScoringForm();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    confirmBtn.disabled = false;
    confirmBtn.innerText = 'Confirm & Lock Segment Scores';
  }
}
