/**
 * Results Page Controller
 * Handles Public Official Winners/Rankings, Segment Awards, Unofficial Live Standings for authenticated staff,
 * and cryptographic SHA-256 verification badges.
 */

let currentUser = null;
let showStaffLiveStandings = false;

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

document.addEventListener('DOMContentLoaded', async () => {
  currentUser = API.getUser();

  if (currentUser && (currentUser.role === 'admin' || currentUser.role === 'tabulator')) {
    const toggleWrap = document.getElementById('staff-toggle-wrap');
    if (toggleWrap) {
      toggleWrap.style.display = 'flex';
      document.getElementById('staff-standings-toggle')?.addEventListener('change', (e) => {
        showStaffLiveStandings = e.target.checked;
        loadResults();
      });
    }
  }

  await loadResults();
});

async function loadResults() {
  const container = document.getElementById('results-content-area');
  if (!container) return;

  if (showStaffLiveStandings) {
    await loadStaffLiveStandings();
    return;
  }

  try {
    const res = await API.get('/results/public');
    const categories = res.results || [];

    container.innerHTML = categories.map(cat => {
      if (!cat.isFinalized) {
        return `
          <div class="panel" style="margin-bottom: 2.5rem; text-align: center; padding: 3.5rem 1.5rem;">
            <div style="font-size: 3rem; margin-bottom: 1rem;">👑</div>
            <h2 style="font-size: 1.85rem; color: var(--color-navy-dark); margin-bottom: 0.5rem;">${escapeHtml(cat.categoryName)}</h2>
            <div style="max-width: 500px; margin: 0 auto; background: #FFF8E1; border: 1px solid var(--color-gold); padding: 1rem 1.5rem; border-radius: var(--radius-md); color: var(--color-warning);">
              <strong>Official Announcement Pending:</strong>
              <p style="margin: 0.35rem 0 0; font-size: 0.95rem;">${escapeHtml(cat.message)}</p>
            </div>
          </div>
        `;
      }

      const winner = cat.winner;
      const rankings = cat.rankings || [];
      const segmentWinners = cat.segmentWinners || [];

      return `
        <div style="margin-bottom: 4rem;">
          <div class="section-header-flourish" style="margin-bottom: 2rem;">
            <div class="section-title-wrap">
              <span class="flourish-line"></span>
              <h2 class="section-title">${escapeHtml(cat.categoryName)}</h2>
              <span class="flourish-line"></span>
            </div>
            <p class="section-subtitle">Official Finalized Rankings & Pageant Titleholders</p>
          </div>

          ${winner ? `
            <div class="winner-card">
              <svg class="winner-crown-badge" viewBox="0 0 24 24" fill="currentColor">
                <path d="M5 16L3 5L8.5 10L12 4L15.5 10L21 5L19 16H5M19 19C19 19.6 18.6 20 18 20H6C5.4 20 5 19.6 5 19V18H19V19Z" />
              </svg>
              <div style="display: flex; align-items: center; gap: 2rem; flex-wrap: wrap;">
                <div style="width: 140px; height: 170px; border-radius: var(--radius-md); overflow: hidden; border: 3px solid var(--color-gold); box-shadow: 0 4px 15px rgba(0,0,0,0.4); flex-shrink: 0;">
                  <img src="${winner.photo_url || '/assets/placeholder-contestant.jpg'}" alt="${escapeHtml(winner.full_name)}" style="width:100%; height:100%; object-fit:cover;" />
                </div>
                <div>
                  <div class="winner-title">👑 Official Winner (${escapeHtml(cat.categoryName)})</div>
                  <div class="winner-name">${escapeHtml(winner.full_name)}</div>
                  <div style="font-size: 1.1rem; color: #D1DEEE; margin-bottom: 0.5rem;">
                    Candidate #${winner.candidate_number} • ${escapeHtml(winner.department)}
                  </div>
                  <div class="winner-score-pill">
                    ${winner.finalFourScore !== null && winner.finalFourScore !== undefined ? 'Final Four Q&A Score' : 'Final Official Score'}: ${parseFloat(winner.final_aggregate_score).toFixed(4)} / 100
                  </div>
                </div>
              </div>
            </div>
          ` : ''}

          ${segmentWinners.length > 0 ? `
            <div class="panel" style="margin-bottom:2rem;">
              <div class="panel-header">
                <h3>🏅 Segment Award Winners</h3>
                <span class="badge badge-gold">Best Per Segment</span>
              </div>
              <div class="panel-body" style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:1rem;">
                ${segmentWinners.map(sw => `
                  <div style="border:1px solid var(--color-border); border-left:4px solid var(--color-gold); border-radius:var(--radius-sm); padding:1rem; background:#FAFBFD;">
                    <div style="font-size:0.75rem; text-transform:uppercase; color:var(--color-text-muted); font-weight:700;">${escapeHtml(sw.segmentName)} (${sw.weightPercent}%)</div>
                    ${sw.winner ? `
                      <div style="font-weight:800; color:var(--color-navy-dark); margin-top:0.3rem;">#${sw.winner.candidateNumber} ${escapeHtml(sw.winner.fullName)}</div>
                      <div style="font-size:0.78rem; color:var(--color-text-muted);">${escapeHtml(sw.winner.department)}</div>
                      <div style="font-size:0.82rem; font-weight:700; color:var(--color-success); margin-top:0.25rem;">Score: ${parseFloat(sw.winner.score).toFixed(2)} / 100</div>
                    ` : '<div style="font-size:0.82rem; color:var(--color-text-muted);">N/A</div>'}
                  </div>
                `).join('')}
              </div>
            </div>
          ` : ''}

          <div class="panel">
            <div class="panel-header">
              <h3>Official Final Standings</h3>
              <div style="font-size: 0.8rem; color: var(--color-text-muted);">
                Verified by: <strong>${escapeHtml(cat.verifiedBy || 'Tabulator')}</strong> • Finalized by: <strong>${escapeHtml(cat.finalizedBy || 'Admin')}</strong>
              </div>
            </div>
            <div class="panel-body" style="padding:0;">
              <table class="data-table">
                <thead>
                  <tr>
                    <th style="width:100px; text-align:center;">Rank</th>
                    <th>Contestant</th>
                    <th>College / Department</th>
                    <th style="text-align:right;">Official Score</th>
                    <th style="text-align:center;">Cryptographic Hash (SHA-256)</th>
                  </tr>
                </thead>
                <tbody>
                  ${rankings.map(r => `
                    <tr style="${r.rank === 1 ? 'background: #FCF8EE; font-weight: bold;' : ''}">
                      <td style="text-align:center;">
                        ${r.rank === 1
                          ? '<span class="badge badge-gold">👑 WINNER</span>'
                          : (r.tie_status === 'TIED' ? `<span class="badge badge-warning">T-${r.rank}</span>` : `Rank ${r.rank}`)}
                        ${r.isFinalist ? '<div style="font-size:0.68rem; color:var(--color-navy-primary); margin-top:0.2rem;">Final Four</div>' : ''}
                      </td>
                      <td>
                        <div style="display:flex; align-items:center; gap:0.75rem;">
                          <img src="${r.photo_url || '/assets/placeholder-contestant.jpg'}" style="width:36px; height:36px; border-radius:var(--radius-sm); object-fit:cover;" />
                          <span>Candidate #${r.candidate_number} - ${escapeHtml(r.full_name)}</span>
                        </div>
                      </td>
                      <td>${escapeHtml(r.department)}</td>
                      <td style="text-align:right; font-weight:800; font-size:1.15rem; color:var(--color-navy-dark);">
                        ${parseFloat(r.final_aggregate_score).toFixed(4)}
                        ${r.stageLabel ? `<div style="font-size:0.7rem; font-weight:500; color:var(--color-text-muted);">${escapeHtml(r.stageLabel)}</div>` : ''}
                      </td>
                      <td style="text-align:center; font-family:monospace; font-size:0.75rem; color:var(--color-text-muted);">
                        <span title="${r.integrity_hash}">${r.integrity_hash.slice(0, 16)}...</span>
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      `;
    }).join('');
  } catch (err) {
    container.innerHTML = `<div style="text-align:center; padding:3rem; color:#dc3545;">Failed to load results: ${escapeHtml(err.message)}</div>`;
  }
}

async function loadStaffLiveStandings() {
  const container = document.getElementById('results-content-area');
  try {
    const catRes = await API.get('/categories');
    const categories = catRes.categories || [];

    let html = `
      <div style="background: #FFF8E1; border: 2px solid var(--color-gold); border-radius: var(--radius-md); padding: 1rem 1.5rem; margin-bottom: 2rem; display:flex; align-items:center; gap:1rem;">
        <span style="font-size:1.5rem;">🔒</span>
        <div>
          <strong style="color:var(--color-navy-dark);">Staff Live Standings Mode Active (Authenticated View):</strong>
          <div style="font-size:0.85rem; color:var(--color-text-muted);">Showing live per-segment and overall calculations. The public will only see official results after administrator finalization.</div>
        </div>
      </div>
    `;

    for (const cat of categories) {
      const liveRes = await API.get(`/results/live/${cat.id}`);
      const tab = liveRes.tabulation;

      html += `
        <div class="panel" style="margin-bottom:2.5rem;">
          <div class="panel-header" style="background:var(--color-navy-dark); color:#fff;">
            <h3 style="color:var(--color-gold);">${escapeHtml(cat.name)} - Live Standing Breakdown</h3>
            <div>
              ${tab.status.is_finalized ? '<span class="badge badge-gold">Published</span>' : '<span class="badge badge-warning">Unpublished</span>'}
            </div>
          </div>
          <div class="panel-body" style="padding:0;">
            <table class="data-table">
              <thead>
                <tr>
                  <th style="width:100px;">Rank</th>
                  <th>Candidate</th>
                  <th>Segment Scores</th>
                  <th style="text-align:right;">Final Aggregate</th>
                  <th style="text-align:center;">Status</th>
                </tr>
              </thead>
              <tbody>
                ${tab.rankings.map(c => `
                  <tr>
                    <td style="font-weight:700;">${c.isComplete ? (c.tieStatus === 'TIED' ? `T-${c.rank}` : `Rank ${c.rank}`) : 'N/A'}</td>
                    <td>
                      <strong>#${c.candidateNumber} - ${escapeHtml(c.fullName)}</strong>
                      <div style="font-size:0.75rem; color:var(--color-text-muted);">${escapeHtml(c.department)}</div>
                    </td>
                    <td>
                      ${Object.values(c.segmentAverages || {}).map(sa => `
                        <div style="font-size:0.78rem;">
                          <span style="color:var(--color-text-muted);">${escapeHtml(sa.segmentName)} (${sa.weightPercent}%):</span>
                          <strong>${sa.isComplete ? sa.average.toFixed(2) : 'Pending'}</strong>
                        </div>
                      `).join('')}
                    </td>
                    <td style="text-align:right; font-weight:800; font-size:1.1rem;">${c.isComplete ? c.finalAggregateScore.toFixed(4) : 'Pending'}</td>
                    <td style="text-align:center;">
                      ${c.isComplete ? '<span class="badge badge-success">Complete</span>' : '<span class="badge badge-danger">Incomplete</span>'}
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    }

    container.innerHTML = html;
  } catch (err) {
    container.innerHTML = `<div style="text-align:center; padding:3rem; color:#dc3545;">Failed to load staff standings: ${escapeHtml(err.message)}</div>`;
  }
}
