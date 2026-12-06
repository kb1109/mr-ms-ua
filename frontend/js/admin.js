/**
 * Administrator Dashboard Controller
 * Full system administration: Users, Contestants, Segments & Criteria (100% check), Per-Segment Scores, Audit, Backups, Finalization
 */

let activeCategoryIndex = 0;
let activePrePageantCategoryId = null;
let activeSegmentId = null; // null = All Segments (Overall)
let categoriesList = [];
let cachedUsers = [];
let cachedSegments = [];
let cachedCriteria = [];

function getRoundStageLabel(stage) {
  if (stage === 'pre_pageant') return 'Pre-Pageant';
  if (stage === 'final_four') return 'Final Four (Reset to 0)';
  return 'Coronation Night';
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

document.addEventListener('DOMContentLoaded', async () => {
  const user = await Auth.requireAuth('admin');
  if (!user) return;

  setupTabNavigation();
  try { await loadCategories(); } catch (e) { console.error(e); }
  try { await loadOverviewMatrix(); } catch (e) { console.error(e); }
  try { await loadContestants(); } catch (e) { console.error(e); }
  try { await loadCriteria(); } catch (e) { console.error(e); }
  try { await loadUsers(); } catch (e) { console.error(e); }
  try { await loadAuditLogs(); } catch (e) { console.error(e); }
  try { await loadBackups(); } catch (e) { console.error(e); }

  RealTime.connect();
  RealTime.on('score_submitted', (data) => {
    const segPart = data.segmentName ? ` [${data.segmentName}]` : '';
    showToast(`⚡ Real-time update: Judge submitted score for #${data.candidateNumber}${segPart}`, 'info');
    loadOverviewMatrix();
  });
  RealTime.on('score_unlocked', () => loadOverviewMatrix());
  RealTime.on('results_verified', () => loadOverviewMatrix());
  RealTime.on('finalists_updated', () => {
    loadOverviewMatrix();
    loadContestants();
  });
  RealTime.on('poll_refresh', () => loadOverviewMatrix());
});

function setupTabNavigation() {
  document.querySelectorAll('.tab-btn[data-tab]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      document.querySelectorAll('.tab-btn[data-tab]').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));

      e.currentTarget.classList.add('active');
      const targetId = e.currentTarget.dataset.tab;
      document.getElementById(targetId)?.classList.add('active');
    });
  });
}

async function loadCategories() {
  try {
    const res = await API.get('/categories');
    categoriesList = res.categories || [];
    if (categoriesList.length > 0 && !activePrePageantCategoryId) {
      activePrePageantCategoryId = categoriesList[0].id;
    }
    renderCategorySubTabs();
    populateCategoryDropdowns();
    renderPrePageantCategoryTabs();
  } catch (err) {
    showToast('Failed to load categories: ' + err.message, 'error');
  }
}

function renderPrePageantCategoryTabs() {
  const container = document.getElementById('prepageant-category-tabs');
  if (!container || categoriesList.length === 0) return;

  container.innerHTML = categoriesList.map(cat => `
    <button class="btn btn-sm ${cat.id === activePrePageantCategoryId ? 'btn-gold' : 'btn-outline'}"
            style="${cat.id !== activePrePageantCategoryId ? 'color:var(--color-navy-dark); border-color:var(--color-navy-dark);' : ''}"
            onclick="switchPrePageantCategory(${cat.id})">
      👑 ${escapeHtml(cat.name)}
    </button>
  `).join('');

  if (window.PrePageantEncoder && activePrePageantCategoryId) {
    PrePageantEncoder.loadAndRender('prepageant-encoder-body', activePrePageantCategoryId, () => {
      loadOverviewMatrix();
    });
  }
}

window.switchPrePageantCategory = function(catId) {
  activePrePageantCategoryId = catId;
  renderPrePageantCategoryTabs();
};

function populateCategoryDropdowns() {
  const contestantCatSelect = document.getElementById('contestant-category-select');
  if (contestantCatSelect && categoriesList.length > 0) {
    contestantCatSelect.innerHTML = categoriesList.map(cat => `
      <option value="${cat.id}">${escapeHtml(cat.name)}</option>
    `).join('');
  }

  const judgeCatList = document.getElementById('new-judge-categories-list');
  if (judgeCatList && categoriesList.length > 0) {
    judgeCatList.innerHTML = categoriesList.map(cat => `
      <label style="display:flex; align-items:center; gap:0.5rem; font-size:0.88rem; cursor:pointer; color:var(--color-navy-dark);">
        <input type="checkbox" name="judgeCategory" value="${cat.id}" checked />
        <span>${escapeHtml(cat.name)} (${escapeHtml(cat.code)})</span>
      </label>
    `).join('');
  }

  const editJudgeCatList = document.getElementById('edit-judge-categories-list');
  if (editJudgeCatList && categoriesList.length > 0) {
    editJudgeCatList.innerHTML = categoriesList.map(cat => `
      <label style="display:flex; align-items:center; gap:0.5rem; font-size:0.88rem; cursor:pointer; color:var(--color-navy-dark);">
        <input type="checkbox" name="editJudgeCategory" value="${cat.id}" />
        <span>${escapeHtml(cat.name)} (${escapeHtml(cat.code)})</span>
      </label>
    `).join('');
  }
}

window.toggleJudgeFields = function() {
  const roleSelect = document.getElementById('new-role-select');
  const judgeFields = document.getElementById('new-judge-fields');
  if (!roleSelect || !judgeFields) return;
  judgeFields.style.display = roleSelect.value === 'judge' ? 'block' : 'none';
};

window.toggleEditJudgeFields = function() {
  const roleSelect = document.getElementById('edit-user-role-select');
  const judgeFields = document.getElementById('edit-judge-fields');
  if (!roleSelect || !judgeFields) return;
  judgeFields.style.display = roleSelect.value === 'judge' ? 'block' : 'none';
};

function renderCategorySubTabs() {
  const container = document.getElementById('admin-category-tabs');
  if (!container) return;

  container.innerHTML = categoriesList.map((cat, idx) => `
    <button class="btn btn-sm ${idx === activeCategoryIndex ? 'btn-gold' : 'btn-outline'}"
            style="${idx !== activeCategoryIndex ? 'color:var(--color-navy-dark); border-color:var(--color-navy-dark);' : ''}"
            onclick="switchCategoryTab(${idx})">
      👑 ${escapeHtml(cat.name)}
    </button>
  `).join('');
}

window.switchCategoryTab = function(idx) {
  activeCategoryIndex = idx;
  activeSegmentId = null;
  renderCategorySubTabs();
  loadOverviewMatrix();
};

window.switchAdminSegmentFilter = function(segmentId) {
  activeSegmentId = segmentId;
  loadOverviewMatrix();
};

/* -------------------------------------------------------------
   1. OVERVIEW & LIVE SUBMISSION MATRIX (PER-SEGMENT + OVERALL)
------------------------------------------------------------- */
async function loadOverviewMatrix() {
  if (categoriesList.length === 0) return;
  const currentCategory = categoriesList[activeCategoryIndex];
  if (!currentCategory) return;

  try {
    const querySuffix = activeSegmentId ? `?segmentId=${activeSegmentId}` : '';
    const matrixRes = await API.get(`/scores/matrix/${currentCategory.id}${querySuffix}`);
    const liveRes = await API.get(`/results/live/${currentCategory.id}`);

    renderSegmentFilterBar(matrixRes.segments || []);
    renderLiveMatrixTable(matrixRes, currentCategory.id);
    renderFinalizePanel(liveRes.tabulation, currentCategory.id);
    renderSegmentStandingsPreview(liveRes.tabulation);
  } catch (err) {
    console.error('Matrix error:', err);
  }
}

function renderSegmentFilterBar(segments) {
  const bar = document.getElementById('admin-segment-filter-bar');
  if (!bar) return;

  if (activeSegmentId && !segments.some(s => s.id === activeSegmentId)) {
    activeSegmentId = null;
  }

  let html = `
    <span style="font-size:0.78rem; font-weight:700; color:var(--color-navy-dark); text-transform:uppercase; margin-right:0.25rem;">Segment View:</span>
    <button class="btn btn-sm ${activeSegmentId === null ? 'btn-navy' : 'btn-outline'}"
            style="${activeSegmentId !== null ? 'color:var(--color-navy-dark); border-color:var(--color-border); background:#fff;' : ''}"
            onclick="switchAdminSegmentFilter(null)">
      All Segments (Overall)
    </button>
  `;

  html += segments.map(seg => `
    <button class="btn btn-sm ${activeSegmentId === seg.id ? 'btn-navy' : 'btn-outline'}"
            style="${activeSegmentId !== seg.id ? 'color:var(--color-navy-dark); border-color:var(--color-border); background:#fff;' : ''}"
            onclick="switchAdminSegmentFilter(${seg.id})">
      ${seg.display_order}. ${escapeHtml(seg.name)} (${seg.weight_percent}%)
    </button>
  `).join('');

  bar.innerHTML = html;
}

function renderLiveMatrixTable(matrixData, categoryId) {
  const container = document.getElementById('overview-matrix-container');
  if (!container) return;

  const isSingleSegment = matrixData.segmentId !== null;
  const segments = matrixData.segments || [];

  let tableHtml = `
    <table class="data-table">
      <thead>
        <tr>
          <th>Contestant</th>
          ${matrixData.judges.map(j => `<th style="text-align:center;">${escapeHtml(j.full_name)}</th>`).join('')}
          <th style="text-align:center;">Status</th>
        </tr>
      </thead>
      <tbody>
  `;

  if (matrixData.matrix.length === 0) {
    tableHtml += `
      <tr>
        <td colspan="${matrixData.judges.length + 2}" style="text-align:center; padding: 3rem 1.5rem; color: var(--color-text-muted);">
          <div style="font-size: 2rem; margin-bottom: 0.5rem;">👥</div>
          <strong>No candidates registered in this category yet.</strong>
          <p style="margin: 0.25rem 0 0; font-size: 0.85rem;">Click the "Contestant Management" tab above to register the official pageant contestants.</p>
        </td>
      </tr>
    `;
  } else {
    matrixData.matrix.forEach(row => {
      const judgeCells = matrixData.judges.map(j => {
        const st = row.judges[j.judge_id];
        if (!st) {
          return `<td class="matrix-status-cell"><span class="status-pending">⏳ Pending</span></td>`;
        }

        if (isSingleSegment) {
          if (st.isSubmitted) {
            return `
              <td class="matrix-status-cell">
                <span class="status-submitted">✓ Submitted</span>
                <button class="btn btn-sm" style="font-size:0.68rem; padding:0.1rem 0.4rem; color:var(--color-danger); border:1px solid #dc3545; margin-left:0.35rem;"
                        onclick="unlockJudgeScore(${j.judge_id}, ${row.contestantId}, ${matrixData.segmentId})" title="Unlock this segment score for re-submission">
                  Unlock
                </button>
              </td>
            `;
          }
          return `<td class="matrix-status-cell"><span class="status-pending">⏳ Pending</span></td>`;
        }

        // All Segments view: show per-segment badges only for segments applicable to this candidate
        const segBadges = segments.map((seg, idx) => {
          const segSt = st.segments && st.segments[seg.id];
          if (!segSt) return '';
          const done = segSt.isSubmitted;
          return done
            ? `<span title="${escapeHtml(seg.name)}: Submitted (Click to unlock)" onclick="unlockJudgeScore(${j.judge_id}, ${row.contestantId}, ${seg.id})" style="cursor:pointer; display:inline-block; font-size:0.68rem; font-weight:700; padding:0.1rem 0.35rem; border-radius:4px; background:#E8F5E9; color:#1E7E34; border:1px solid #1E7E34;">S${idx + 1} ✓</span>`
            : `<span title="${escapeHtml(seg.name)}: Pending" style="display:inline-block; font-size:0.68rem; font-weight:600; padding:0.1rem 0.35rem; border-radius:4px; background:#FFF8E1; color:#B78103; border:1px solid #F2B93B;">S${idx + 1} ⏳</span>`;
        }).filter(Boolean).join(' ');

        return `
          <td class="matrix-status-cell">
            <div style="display:flex; justify-content:center; flex-wrap:wrap; gap:0.25rem; margin-bottom:0.25rem;">
              ${segBadges}
            </div>
            <div style="font-size:0.72rem; color:var(--color-text-muted);">
              ${st.completedSegmentsCount}/${st.totalSegmentsCount} segments
              ${st.isSubmitted ? `<button class="btn btn-sm" style="font-size:0.65rem; padding:0.05rem 0.35rem; color:var(--color-danger); border:1px solid #dc3545; margin-left:0.25rem;" onclick="unlockJudgeScore(${j.judge_id}, ${row.contestantId}, null)">Unlock All</button>` : ''}
            </div>
          </td>
        `;
      }).join('');

      tableHtml += `
        <tr>
          <td>
            <div style="display:flex; align-items:center; gap:0.75rem;">
              <div style="font-weight:800; color:var(--color-gold-muted);">#${row.candidateNumber}</div>
              <div>
                <div style="font-weight:700; color:var(--color-navy-dark);">${escapeHtml(row.fullName)}</div>
                <div style="font-size:0.75rem; color:var(--color-text-muted);">${escapeHtml(row.department)}</div>
              </div>
            </div>
          </td>
          ${judgeCells}
          <td style="text-align:center;">
            ${row.isFullySubmitted ? '<span class="badge badge-success">Complete</span>' : '<span class="badge badge-warning">Incomplete</span>'}
          </td>
        </tr>
      `;
    });
  }

  tableHtml += `</tbody></table>`;
  container.innerHTML = tableHtml;
}

window.unlockJudgeScore = async function(judgeId, contestantId, segmentId = null) {
  const msg = segmentId
    ? 'Are you sure you want to unlock this segment score? The judge will be allowed to re-enter scores for this segment.'
    : 'Are you sure you want to unlock ALL segment scores for this judge and contestant?';
  if (!confirm(msg)) return;

  try {
    const res = await API.post('/scores/unlock', { judgeId, contestantId, segmentId });
    showToast(res.message, 'success');
    loadOverviewMatrix();
  } catch (err) {
    showToast(err.message, 'error');
  }
};

function renderFinalizePanel(tabulation, categoryId) {
  const panel = document.getElementById('finalize-controls-wrap');
  if (!panel) return;

  const status = tabulation.status;
  const isVerified = status && status.is_verified === 1;
  const isFinalized = status && status.is_finalized === 1;
  const prelimDone = tabulation.preliminary && tabulation.preliminary.allJudgesCompleted;

  panel.innerHTML = `
    <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:1.5rem;">
      <div>
        <h3 style="font-size:1.15rem; color:var(--color-navy-dark); margin-bottom:0.25rem;">
          Results &amp; Final Four Status (${escapeHtml(tabulation.categoryName)})
        </h3>
        <div style="display:flex; align-items:center; gap:0.75rem; margin-top:0.35rem; flex-wrap:wrap;">
          ${prelimDone ? '<span class="badge badge-success">✓ Preliminary Complete (Pre-Pageant + Coronation)</span>' : '<span class="badge badge-warning">Preliminary In Progress</span>'}
          ${tabulation.hasFinalFour ? `<span class="badge ${tabulation.hasFinalistsSelected ? 'badge-navy' : 'badge-warning'}" style="${tabulation.hasFinalistsSelected ? 'background:#0B2A5B; color:#fff;' : ''}">Final Four Selected: ${tabulation.finalistsCount}</span>` : ''}
          ${isVerified ? '<span class="badge badge-success">✓ Tabulation Verified</span>' : '<span class="badge badge-warning">⚠️ Tabulation Unverified</span>'}
          ${isFinalized ? '<span class="badge badge-gold" style="font-weight:800;">👑 PUBLISHED TO PUBLIC</span>' : '<span class="badge badge-danger">🔒 UNPUBLISHED (Hidden from Public)</span>'}
        </div>
        ${isFinalized ? `<div style="font-size:0.8rem; color:var(--color-text-muted); margin-top:0.35rem;">Finalized by ${escapeHtml(status.finalized_by_name || 'Admin')} on ${formatDate(status.finalized_at)}</div>` : ''}
      </div>

      <div style="display:flex; gap:0.75rem; flex-wrap:wrap;">
        ${tabulation.hasFinalFour && !isFinalized ? `
          <button class="btn btn-navy btn-sm" onclick="advanceTop4Admin(${categoryId})" ${!prelimDone ? 'title="Best used after Preliminary (Pre-Pageant + Coronation) is complete"' : ''}>
            ⭐ Auto-Select Top 4 Finalists
          </button>
        ` : ''}
        ${!isFinalized ? `
          <button class="btn btn-gold" onclick="finalizeResults(${categoryId})" ${!isVerified ? 'disabled title="Tabulation must be verified first"' : ''}>
            👑 Finalize & Publish Official Results
          </button>
        ` : `
          <button class="btn btn-outline" style="color:var(--color-danger); border-color:var(--color-danger);" onclick="unfinalizeResults(${categoryId})">
            Unpublish & Re-open Scoring
          </button>
        `}
      </div>
    </div>
  `;
}

window.advanceTop4Admin = async function(categoryId) {
  if (!confirm('Advance the current Top 4 Preliminary leaders into the Final Four Q&A round (Reset to Zero)?')) return;
  try {
    const res = await API.post(`/contestants/advance-top4/${categoryId}`, { limit: 4 });
    showToast(res.message, 'success');
    loadOverviewMatrix();
    loadContestants();
  } catch (err) {
    showToast(err.message, 'error');
  }
};

function renderSegmentStandingsPreview(tabulation) {
  const wrap = document.getElementById('admin-segment-standings-wrap');
  if (!wrap) return;

  const segTabs = tabulation.segmentTabulations || [];
  if (segTabs.length === 0) {
    wrap.style.display = 'none';
    return;
  }

  wrap.style.display = 'block';
  wrap.innerHTML = `
    <div class="panel-header">
      <div>
        <h3>Per-Segment Leaders (${escapeHtml(tabulation.categoryName)})</h3>
        <p style="font-size:0.82rem; color:var(--color-text-muted); margin:0;">Live segment leaders across each judging segment.</p>
      </div>
    </div>
    <div class="panel-body" style="display:grid; grid-template-columns:repeat(auto-fit, minmax(240px, 1fr)); gap:1rem;">
      ${segTabs.map(st => `
        <div style="border:1px solid var(--color-border); border-left:4px solid var(--color-gold); border-radius:var(--radius-sm); padding:1rem; background:#FAFBFD;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.4rem;">
            <strong style="color:var(--color-navy-dark); font-size:0.95rem;">${escapeHtml(st.segmentName)}</strong>
            <span class="badge badge-gold">${st.weightPercent}%</span>
          </div>
          ${st.winner ? `
            <div style="font-size:0.85rem; font-weight:700; color:var(--color-success);">
              👑 #${st.winner.candidateNumber} ${escapeHtml(st.winner.fullName)}
            </div>
            <div style="font-size:0.78rem; color:var(--color-text-muted);">
              Segment Avg: <strong>${st.winner.finalAggregateScore.toFixed(2)} / 100</strong>
            </div>
          ` : `
            <div style="font-size:0.82rem; color:var(--color-text-muted);">Awaiting complete judge scores for this segment.</div>
          `}
        </div>
      `).join('')}
    </div>
  `;
}

window.finalizeResults = async function(categoryId) {
  if (!confirm('Are you sure you want to FINALIZE and PUBLISH the official results? This will make the winners and rankings visible on the public website.')) return;

  try {
    const res = await API.post(`/results/finalize/${categoryId}`);
    showToast(res.message, 'success');
    loadOverviewMatrix();
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.unfinalizeResults = async function(categoryId) {
  if (!confirm('Re-opening will remove the published results from public view. Continue?')) return;

  try {
    const res = await API.post(`/results/unfinalize/${categoryId}`);
    showToast(res.message, 'warning');
    loadOverviewMatrix();
  } catch (err) {
    showToast(err.message, 'error');
  }
};

/* -------------------------------------------------------------
   2. CONTESTANT MANAGEMENT
------------------------------------------------------------- */
async function loadContestants() {
  const tbody = document.getElementById('contestants-table-body');
  if (!tbody) return;

  try {
    const res = await API.get('/contestants');
    if (!res.contestants || res.contestants.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="5" style="text-align:center; padding: 3rem 1.5rem; color: var(--color-text-muted);">
            <div style="font-size: 2rem; margin-bottom: 0.5rem;">👑</div>
            <strong>No contestants registered yet.</strong>
            <p style="margin: 0.25rem 0 0; font-size: 0.85rem;">Click the "＋ Register Candidate" button above to add your first contestant.</p>
          </td>
        </tr>
      `;
      return;
    }
    tbody.innerHTML = res.contestants.map(c => `
      <tr>
        <td style="font-weight:800; color:var(--color-gold-muted);">#${c.candidate_number}</td>
        <td>
          <div style="display:flex; align-items:center; gap:0.75rem;">
            <img src="${c.photo_url || '/assets/placeholder-contestant.jpg'}" style="width:36px; height:36px; border-radius:var(--radius-sm); object-fit:cover;" />
            <div>
              <strong>${escapeHtml(c.full_name)}</strong>
              ${c.is_finalist ? ' <span class="badge badge-gold" style="font-size:0.68rem;">★ Final Four</span>' : ''}
            </div>
          </div>
        </td>
        <td><span class="badge badge-navy" style="background:#0B2A5B; color:#fff;">${escapeHtml(c.category_name)}</span></td>
        <td>${escapeHtml(c.department)}</td>
        <td style="text-align:right; white-space:nowrap;">
          <button class="btn btn-outline btn-sm" style="color:${c.is_finalist ? 'var(--color-success)' : 'var(--color-navy-dark)'}; border-color:${c.is_finalist ? 'var(--color-success)' : 'var(--color-navy-dark)'};" onclick="toggleFinalist(${c.id}, ${c.is_finalist ? 0 : 1})">${c.is_finalist ? '★ Finalist' : '+ Final Four'}</button>
          <button class="btn btn-outline btn-sm" style="color:var(--color-navy-dark); border-color:var(--color-navy-dark);" onclick="openEditContestantModal(${c.id})">Edit</button>
          <button class="btn btn-outline btn-sm" style="color:var(--color-danger); border-color:var(--color-danger);" onclick="deleteContestant(${c.id})">Delete</button>
        </td>
      </tr>
    `).join('');
  } catch (err) {
    console.error('Contestants load error:', err);
  }
}

window.openNewContestantModal = function() {
  document.getElementById('contestant-modal-form').reset();
  document.getElementById('contestant-id-input').value = '';
  document.getElementById('contestant-modal-title').innerText = 'Register New Contestant';

  populateCategoryDropdowns();
  const currentCategory = categoriesList[activeCategoryIndex];
  if (currentCategory) {
    const sel = document.getElementById('contestant-category-select');
    if (sel) sel.value = currentCategory.id;
  }
  openModal('contestant-modal');
};

window.openEditContestantModal = async function(id) {
  try {
    const res = await API.get(`/contestants/${id}`);
    const c = res.contestant;

    document.getElementById('contestant-id-input').value = c.id;
    document.getElementById('contestant-category-select').value = c.category_id;
    document.getElementById('contestant-number-input').value = c.candidate_number;
    document.getElementById('contestant-name-input').value = c.full_name;
    document.getElementById('contestant-dept-input').value = c.department;
    document.getElementById('contestant-bio-input').value = c.biography || '';
    document.getElementById('contestant-modal-title').innerText = `Edit Contestant #${c.candidate_number} - ${c.full_name}`;

    openModal('contestant-modal');
  } catch (err) {
    showToast('Failed to load contestant: ' + err.message, 'error');
  }
};

window.saveContestant = async function(e) {
  e.preventDefault();
  const id = document.getElementById('contestant-id-input').value;
  const formData = new FormData(document.getElementById('contestant-modal-form'));

  try {
    if (id) {
      await API.put(`/contestants/${id}`, formData);
      showToast('Contestant updated successfully.', 'success');
    } else {
      await API.post('/contestants', formData);
      showToast('Contestant created successfully.', 'success');
    }
    closeModal('contestant-modal');
    loadContestants();
    loadOverviewMatrix();
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.toggleFinalist = async function(id, nextState) {
  try {
    const res = await API.post(`/contestants/${id}/finalist`, { isFinalist: nextState === 1 });
    showToast(res.message, 'info');
    loadContestants();
    loadOverviewMatrix();
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.deleteContestant = async function(id) {
  if (!confirm('Are you sure you want to delete this contestant?')) return;
  try {
    await API.delete(`/contestants/${id}`);
    showToast('Contestant deleted.', 'success');
    loadContestants();
    loadOverviewMatrix();
  } catch (err) {
    showToast(err.message, 'error');
  }
};

/* -------------------------------------------------------------
   3. SEGMENTS & CRITERIA MANAGEMENT (100% WEIGHT VALIDATION)
------------------------------------------------------------- */
async function loadCriteria() {
  const container = document.getElementById('criteria-management-container');
  if (!container) return;

  try {
    const [catRes, segRes, critRes] = await Promise.all([
      API.get('/categories'),
      API.get('/segments'),
      API.get('/criteria')
    ]);

    cachedSegments = segRes.segments || [];
    cachedCriteria = critRes.criteria || [];

    container.innerHTML = catRes.categories.map(cat => {
      const catSegments = cachedSegments.filter(s => s.category_id === cat.id);
      const prelimSegs = catSegments.filter(s => (s.round_stage || 'coronation') !== 'final_four');
      const finalFourSegs = catSegments.filter(s => (s.round_stage || 'coronation') === 'final_four');
      const prelimWeight = prelimSegs.reduce((s, seg) => s + parseFloat(seg.weight_percent), 0);
      const finalFourWeight = finalFourSegs.reduce((s, seg) => s + parseFloat(seg.weight_percent), 0);
      const isPrelim100 = prelimSegs.length > 0 && Math.abs(prelimWeight - 100.0) < 0.001;
      const isFinal100 = finalFourSegs.length === 0 || Math.abs(finalFourWeight - 100.0) < 0.001;

      const segmentsHtml = catSegments.length === 0
        ? `<div style="padding:2rem; text-align:center; color:var(--color-text-muted);">No segments configured yet. Click "+ Add Segment" to create judging rounds.</div>`
        : catSegments.map((seg, segIdx) => {
            const list = cachedCriteria.filter(c => c.segment_id === seg.id);
            const totalCritWeight = list.reduce((s, c) => s + parseFloat(c.weight_percent), 0);
            const isCrit100 = list.length > 0 && Math.abs(totalCritWeight - 100.0) < 0.001;
            const isOpen = seg.is_open === 1;
            const stageLabel = getRoundStageLabel(seg.round_stage);

            return `
              <div class="segment-subcard">
                <div class="segment-subcard-header">
                  <div>
                    <div style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap;">
                      <span class="badge badge-navy" style="background:#0B2A5B; color:#fff;">${escapeHtml(stageLabel)}</span>
                      <strong style="font-size:1.05rem; color:var(--color-navy-dark);">${segIdx + 1}. ${escapeHtml(seg.name)}</strong>
                      <span class="badge badge-gold">${seg.weight_percent}% of ${seg.round_stage === 'final_four' ? 'Final Four' : 'Preliminary'}</span>
                      <span class="badge ${isOpen ? 'badge-success' : 'badge-danger'}">${isOpen ? '● Open' : '⛔ Closed'}</span>
                    </div>
                    ${seg.description ? `<div style="font-size:0.82rem; color:var(--color-text-muted); margin-top:0.25rem;">${escapeHtml(seg.description)}</div>` : ''}
                  </div>
                  <div style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap;">
                    <span class="badge ${isCrit100 ? 'badge-success' : 'badge-danger'}" style="font-size:0.78rem;">
                      ${isCrit100 ? '✓ Criteria: 100%' : `⚠️ Criteria: ${totalCritWeight.toFixed(1)}% (Need 100%)`}
                    </span>
                    <button class="btn btn-outline btn-sm" style="color:var(--color-navy-dark); border-color:var(--color-navy-dark);" onclick="toggleSegmentOpen(${seg.id}, ${isOpen ? 0 : 1})">
                      ${isOpen ? 'Close Segment' : 'Open Segment'}
                    </button>
                    <button class="btn btn-outline btn-sm" style="color:var(--color-navy-dark); border-color:var(--color-navy-dark);" onclick="openEditSegmentModal(${seg.id})">Edit Segment</button>
                    <button class="btn btn-outline btn-sm" style="color:var(--color-danger); border-color:var(--color-danger);" onclick="deleteSegment(${seg.id})">Delete</button>
                    <button class="btn btn-gold btn-sm" onclick="openNewCriterionModal(${seg.id}, ${cat.id})">+ Add Criterion</button>
                  </div>
                </div>
                <table class="data-table">
                  <thead>
                    <tr>
                      <th style="width:70px;">Order</th>
                      <th>Criterion Name</th>
                      <th>Description</th>
                      <th style="text-align:center;">Segment Weight %</th>
                      <th style="text-align:center;">Min/Max Score</th>
                      <th style="text-align:right;">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${list.length === 0 ? `
                      <tr><td colspan="6" style="text-align:center; padding:1.25rem; color:var(--color-text-muted);">No criteria in this segment yet. Add criteria totaling 100%.</td></tr>
                    ` : list.map(cr => `
                      <tr>
                        <td style="font-weight:700;">${cr.display_order}</td>
                        <td><strong>${escapeHtml(cr.name)}</strong></td>
                        <td style="color:var(--color-text-muted); font-size:0.85rem;">${escapeHtml(cr.description || '')}</td>
                        <td style="text-align:center;"><span class="badge badge-gold" style="font-size:0.85rem;">${cr.weight_percent}%</span></td>
                        <td style="text-align:center; font-size:0.82rem;">${cr.min_score} - ${cr.max_score}</td>
                        <td style="text-align:right;">
                          <button class="btn btn-outline btn-sm" style="color:var(--color-navy-dark); border-color:var(--color-navy-dark);" onclick="openEditCriterionModal(${cr.id})">Edit</button>
                          <button class="btn btn-outline btn-sm" style="color:var(--color-danger); border-color:var(--color-danger);" onclick="deleteCriterion(${cr.id})">Delete</button>
                        </td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            `;
          }).join('');

      return `
        <div class="panel" style="margin-bottom:2rem;">
          <div class="panel-header" style="background:#0A2147; color:#fff;">
            <div>
              <h3 style="color:var(--color-gold); font-size:1.15rem;">${escapeHtml(cat.name)} — Segments & Criteria</h3>
              <div style="font-size:0.8rem; color:#D1DEEE;">${escapeHtml(cat.description)}</div>
            </div>
            <div style="display:flex; align-items:center; gap:0.75rem; flex-wrap:wrap;">
              <span class="badge ${isPrelim100 ? 'badge-success' : 'badge-danger'}" style="font-size:0.82rem; padding:0.35rem 0.75rem;">
                ${isPrelim100 ? '✓ Preliminary Total: 100%' : `⚠️ Preliminary: ${prelimWeight.toFixed(1)}% (Need 100%)`}
              </span>
              ${finalFourSegs.length > 0 ? `
                <span class="badge ${isFinal100 ? 'badge-success' : 'badge-danger'}" style="font-size:0.82rem; padding:0.35rem 0.75rem;">
                  ${isFinal100 ? '✓ Final Four Q&A: 100%' : `⚠️ Final Four: ${finalFourWeight.toFixed(1)}% (Need 100%)`}
                </span>
              ` : ''}
              <button class="btn btn-gold btn-sm" onclick="openNewSegmentModal(${cat.id})">+ Add Segment</button>
            </div>
          </div>
          <div class="panel-body" style="padding:0.5rem 0;">
            ${segmentsHtml}
          </div>
        </div>
      `;
    }).join('');
  } catch (err) {
    console.error('Criteria load error:', err);
  }
}

window.openNewSegmentModal = function(catId) {
  document.getElementById('segment-modal-form').reset();
  document.getElementById('segment-id-input').value = '';
  document.getElementById('segment-category-id-input').value = catId;
  document.getElementById('segment-stage-input').value = 'coronation';
  document.getElementById('segment-open-checkbox').checked = true;
  const catSegs = cachedSegments.filter(s => s.category_id === catId);
  document.getElementById('segment-order-input').value = catSegs.length + 1;
  document.getElementById('segment-modal-title').innerText = 'Add Judging Segment';
  openModal('segment-modal');
};

window.openEditSegmentModal = function(segId) {
  const seg = cachedSegments.find(s => s.id === segId);
  if (!seg) return;

  document.getElementById('segment-id-input').value = seg.id;
  document.getElementById('segment-category-id-input').value = seg.category_id;
  document.getElementById('segment-stage-input').value = seg.round_stage || 'coronation';
  document.getElementById('segment-name-input').value = seg.name;
  document.getElementById('segment-weight-input').value = seg.weight_percent;
  document.getElementById('segment-order-input').value = seg.display_order;
  document.getElementById('segment-desc-input').value = seg.description || '';
  document.getElementById('segment-open-checkbox').checked = seg.is_open === 1;
  document.getElementById('segment-modal-title').innerText = `Edit Segment: ${seg.name}`;

  openModal('segment-modal');
};

window.saveSegment = async function(e) {
  e.preventDefault();
  const id = document.getElementById('segment-id-input').value;
  const payload = {
    categoryId: parseInt(document.getElementById('segment-category-id-input').value, 10),
    roundStage: document.getElementById('segment-stage-input').value,
    name: document.getElementById('segment-name-input').value.trim(),
    weightPercent: parseFloat(document.getElementById('segment-weight-input').value),
    displayOrder: parseInt(document.getElementById('segment-order-input').value, 10),
    description: document.getElementById('segment-desc-input').value.trim(),
    isOpen: document.getElementById('segment-open-checkbox').checked
  };

  try {
    if (id) {
      await API.put(`/segments/${id}`, payload);
      showToast('Segment updated successfully.', 'success');
    } else {
      await API.post('/segments', payload);
      showToast('Segment created successfully.', 'success');
    }
    closeModal('segment-modal');
    loadCriteria();
    loadOverviewMatrix();
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.toggleSegmentOpen = async function(segId, nextState) {
  try {
    await API.put(`/segments/${segId}`, { isOpen: nextState === 1 });
    showToast(nextState === 1 ? 'Segment opened for judging.' : 'Segment closed for judging.', 'info');
    loadCriteria();
    loadOverviewMatrix();
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.deleteSegment = async function(segId) {
  if (!confirm('Are you sure you want to delete this segment and its criteria?')) return;
  try {
    await API.delete(`/segments/${segId}`);
    showToast('Segment deleted.', 'success');
    loadCriteria();
    loadOverviewMatrix();
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.openNewCriterionModal = function(segmentId, categoryId) {
  document.getElementById('criterion-modal-form').reset();
  document.getElementById('criterion-id-input').value = '';
  document.getElementById('criterion-segment-id-input').value = segmentId;
  document.getElementById('criterion-category-id-input').value = categoryId;
  const segCrits = cachedCriteria.filter(c => c.segment_id === segmentId);
  document.getElementById('criterion-order-input').value = segCrits.length + 1;
  document.getElementById('criterion-modal-title').innerText = 'Add Judging Criterion to Segment';
  openModal('criterion-modal');
};

window.openEditCriterionModal = function(id) {
  const cr = cachedCriteria.find(c => c.id === id);
  if (!cr) return;

  document.getElementById('criterion-id-input').value = cr.id;
  document.getElementById('criterion-segment-id-input').value = cr.segment_id;
  document.getElementById('criterion-category-id-input').value = cr.category_id;
  document.getElementById('criterion-name-input').value = cr.name;
  document.getElementById('criterion-desc-input').value = cr.description || '';
  document.getElementById('criterion-weight-input').value = cr.weight_percent;
  document.getElementById('criterion-min-input').value = cr.min_score;
  document.getElementById('criterion-max-input').value = cr.max_score;
  document.getElementById('criterion-order-input').value = cr.display_order;
  document.getElementById('criterion-modal-title').innerText = `Edit Criterion: ${cr.name}`;

  openModal('criterion-modal');
};

window.saveCriterion = async function(e) {
  e.preventDefault();
  const id = document.getElementById('criterion-id-input').value;
  const payload = {
    segmentId: parseInt(document.getElementById('criterion-segment-id-input').value, 10),
    categoryId: parseInt(document.getElementById('criterion-category-id-input').value, 10),
    name: document.getElementById('criterion-name-input').value.trim(),
    description: document.getElementById('criterion-desc-input').value.trim(),
    weightPercent: parseFloat(document.getElementById('criterion-weight-input').value),
    minScore: parseFloat(document.getElementById('criterion-min-input').value),
    maxScore: parseFloat(document.getElementById('criterion-max-input').value),
    displayOrder: parseInt(document.getElementById('criterion-order-input').value, 10)
  };

  try {
    if (id) {
      await API.put(`/criteria/${id}`, payload);
      showToast('Criterion updated.', 'success');
    } else {
      await API.post('/criteria', payload);
      showToast('Criterion added.', 'success');
    }
    closeModal('criterion-modal');
    loadCriteria();
    loadOverviewMatrix();
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.deleteCriterion = async function(id) {
  if (!confirm('Are you sure you want to delete this criterion?')) return;
  try {
    await API.delete(`/criteria/${id}`);
    showToast('Criterion deleted.', 'success');
    loadCriteria();
    loadOverviewMatrix();
  } catch (err) {
    showToast(err.message, 'error');
  }
};

/* -------------------------------------------------------------
   4. USER ACCOUNTS MANAGEMENT
------------------------------------------------------------- */
async function loadUsers() {
  const tbody = document.getElementById('users-table-body');
  if (!tbody) return;

  try {
    const res = await API.get('/users');
    cachedUsers = res.users || [];

    tbody.innerHTML = cachedUsers.map(u => {
      let roleBadge;
      if (u.role === 'admin') roleBadge = '<span class="badge badge-gold">Admin</span>';
      else if (u.role === 'judge') roleBadge = '<span class="badge badge-navy" style="background:#0B2A5B; color:#fff;">Judge</span>';
      else roleBadge = '<span class="badge badge-success">Tabulator</span>';

      const isLocked = u.locked_until && new Date(u.locked_until) > new Date();

      let assignmentHtml = '<span style="color:var(--color-text-muted); font-size:0.8rem;">System-wide</span>';
      if (u.role === 'judge') {
        const cats = u.judgeDetails?.assignedCategories || [];
        assignmentHtml = cats.length > 0
          ? cats.map(c => `<span class="badge badge-gold" style="font-size:0.7rem; margin-right:0.25rem;">${escapeHtml(c.name)}</span>`).join('')
          : '<span class="badge badge-danger" style="font-size:0.7rem;">Unassigned</span>';
      }

      return `
        <tr>
          <td><strong>${escapeHtml(u.username)}</strong></td>
          <td>${escapeHtml(u.full_name)}</td>
          <td>${roleBadge}</td>
          <td>${assignmentHtml}</td>
          <td>
            ${isLocked
              ? `<span class="badge badge-danger">🔒 Locked (${u.failed_login_attempts} fails)</span>`
              : (u.is_active ? '<span class="badge badge-success">Active</span>' : '<span class="badge badge-warning">Inactive</span>')}
          </td>
          <td style="text-align:right; white-space:nowrap;">
            ${isLocked ? `<button class="btn btn-sm btn-gold" onclick="unlockUser(${u.id})">Unlock</button>` : ''}
            <button class="btn btn-outline btn-sm" style="color:var(--color-navy-dark); border-color:var(--color-navy-dark);" onclick="openEditUserModal(${u.id})">Edit</button>
            <button class="btn btn-outline btn-sm" style="color:var(--color-navy-dark); border-color:var(--color-navy-dark);" onclick="openResetPasswordModal(${u.id})">Reset Pwd</button>
            <button class="btn btn-outline btn-sm" style="color:var(--color-navy-dark); border-color:var(--color-navy-dark);" onclick="toggleUserActive(${u.id}, ${u.is_active ? 0 : 1})">
              ${u.is_active ? 'Deactivate' : 'Activate'}
            </button>
          </td>
        </tr>
      `;
    }).join('');
  } catch (err) {
    console.error('Users load error:', err);
  }
}

window.openNewUserModal = function() {
  document.getElementById('new-user-form').reset();
  populateCategoryDropdowns();
  toggleJudgeFields();
  document.querySelectorAll('#new-judge-categories-list input[type="checkbox"]').forEach(cb => cb.checked = true);
  openModal('new-user-modal');
};

window.saveNewUser = async function(e) {
  e.preventDefault();
  const role = document.getElementById('new-role-select').value;

  const checkedBoxes = Array.from(
    document.querySelectorAll('#new-judge-categories-list input[name="judgeCategory"]:checked')
  );
  const selectedCatIds = checkedBoxes.map(cb => parseInt(cb.value, 10));

  const payload = {
    username: document.getElementById('new-username-input').value.trim(),
    password: document.getElementById('new-password-input').value,
    fullName: document.getElementById('new-fullname-input').value.trim(),
    role: role,
    title: document.getElementById('new-title-input').value.trim(),
    bio: document.getElementById('new-bio-input').value.trim(),
    categoryIds: role === 'judge' ? (selectedCatIds.length > 0 ? selectedCatIds : categoriesList.map(c => c.id)) : []
  };

  try {
    const res = await API.post('/users', payload);
    showToast(res.message, 'success');
    closeModal('new-user-modal');
    loadUsers();
    loadOverviewMatrix();
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.openEditUserModal = function(userId) {
  const user = cachedUsers.find(u => u.id === userId);
  if (!user) return;

  populateCategoryDropdowns();
  document.getElementById('edit-user-id-input').value = user.id;
  document.getElementById('edit-user-fullname-input').value = user.full_name;
  document.getElementById('edit-user-role-select').value = user.role;
  document.getElementById('edit-user-title-input').value = user.judgeDetails?.title || '';
  document.getElementById('edit-user-bio-input').value = user.judgeDetails?.bio || '';
  document.getElementById('edit-user-modal-title').innerText = `Edit User: ${user.username}`;

  const assignedIds = new Set((user.judgeDetails?.assignedCategories || []).map(c => c.id));
  document.querySelectorAll('#edit-judge-categories-list input[name="editJudgeCategory"]').forEach(cb => {
    cb.checked = assignedIds.has(parseInt(cb.value, 10));
  });

  toggleEditJudgeFields();
  openModal('edit-user-modal');
};

window.saveEditedUser = async function(e) {
  e.preventDefault();
  const userId = parseInt(document.getElementById('edit-user-id-input').value, 10);
  const role = document.getElementById('edit-user-role-select').value;

  const selectedCatIds = Array.from(
    document.querySelectorAll('#edit-judge-categories-list input[name="editJudgeCategory"]:checked')
  ).map(cb => parseInt(cb.value, 10));

  const payload = {
    fullName: document.getElementById('edit-user-fullname-input').value.trim(),
    role,
    title: document.getElementById('edit-user-title-input').value.trim(),
    bio: document.getElementById('edit-user-bio-input').value.trim(),
    categoryIds: role === 'judge' ? selectedCatIds : []
  };

  try {
    const res = await API.put(`/users/${userId}`, payload);
    showToast(res.message || 'User updated successfully.', 'success');
    closeModal('edit-user-modal');
    loadUsers();
    loadOverviewMatrix();
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.toggleUserActive = async function(userId, newStatus) {
  try {
    await API.put(`/users/${userId}`, { isActive: !!newStatus });
    showToast('User status updated.', 'success');
    loadUsers();
    loadOverviewMatrix();
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.unlockUser = async function(userId) {
  try {
    const res = await API.post(`/users/${userId}/unlock`);
    showToast(res.message, 'success');
    loadUsers();
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.openResetPasswordModal = function(userId) {
  const user = cachedUsers.find(u => u.id === userId);
  const uname = user ? user.username : `User #${userId}`;
  const newPass = prompt(`Enter new password for ${uname} (min 8 chars):`);
  if (!newPass) return;
  if (newPass.length < 8) {
    alert('Password must be at least 8 characters.');
    return;
  }

  API.post(`/users/${userId}/reset-password`, { newPassword: newPass })
    .then(res => showToast(res.message, 'success'))
    .catch(err => showToast(err.message, 'error'));
};

/* -------------------------------------------------------------
   5. AUDIT LOGS
------------------------------------------------------------- */
async function loadAuditLogs() {
  const tbody = document.getElementById('audit-table-body');
  if (!tbody) return;

  try {
    const res = await API.get('/audit?limit=50');
    tbody.innerHTML = res.logs.map(log => `
      <tr>
        <td style="font-size:0.8rem; color:var(--color-text-muted);">${formatDate(log.timestamp)}</td>
        <td><strong>${escapeHtml(log.username)}</strong></td>
        <td><span class="badge badge-navy" style="background:#0E2F63; color:#F2B93B;">${escapeHtml(log.action)}</span></td>
        <td style="font-size:0.85rem;">${escapeHtml(log.details || '')}</td>
        <td style="font-size:0.75rem; color:var(--color-text-muted);">${escapeHtml(log.ip_address)}</td>
      </tr>
    `).join('');
  } catch (err) {
    console.error('Audit load error:', err);
  }
}

/* -------------------------------------------------------------
   6. BACKUPS & CRYPTOGRAPHIC INTEGRITY
------------------------------------------------------------- */
async function loadBackups() {
  const tbody = document.getElementById('backups-table-body');
  if (!tbody) return;

  try {
    const res = await API.get('/system/backups');
    tbody.innerHTML = res.backups.map(b => `
      <tr>
        <td><strong>${escapeHtml(b.filename)}</strong></td>
        <td>${escapeHtml(b.sizeFormatted)}</td>
        <td><span class="badge badge-gold">AES-256-GCM</span></td>
        <td style="font-size:0.85rem; color:var(--color-text-muted);">${formatDate(b.createdAt)}</td>
      </tr>
    `).join('');
  } catch (err) {
    console.error('Backups load error:', err);
  }
}

window.triggerBackup = async function() {
  try {
    showToast('Creating AES-256-GCM encrypted database snapshot...', 'info');
    const res = await API.post('/system/backup');
    showToast(res.message, 'success');
    loadBackups();
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.checkDatabaseIntegrity = async function() {
  try {
    showToast('Verifying SHA-256 cryptographic signatures across all score records...', 'info');
    const res = await API.get('/system/verify-integrity');

    if (res.isTampered) {
      alert(`⚠️ TAMPERING ALERT: ${res.message}`);
    } else {
      alert(`✓ INTEGRITY CONFIRMED:\n\n${res.message}\nTotal scores checked: ${res.totalScoresChecked}`);
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
};
