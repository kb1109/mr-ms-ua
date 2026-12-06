/**
 * Homepage JavaScript - Dynamic Data Loading, Pre-Pageant / Coronation / Final Four Segments & Category Toggles
 */

document.addEventListener('DOMContentLoaded', async () => {
  await loadContestants();
  await loadCriteriaOverview();
});

let allContestants = [];
let currentCategoryFilter = 'all';

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getStageMeta(roundStage) {
  if (roundStage === 'pre_pageant') {
    return { label: 'Pre-Pageant (Encoded)', badgeColor: '#4A5568', border: '#64748B' };
  }
  if (roundStage === 'final_four') {
    return { label: 'Final Four Q&A (Reset to 0)', badgeColor: '#B45309', border: '#D97706' };
  }
  return { label: 'Coronation Night (Live)', badgeColor: '#0B2A5B', border: '#F2B93B' };
}

async function loadContestants() {
  const container = document.getElementById('contestants-grid');
  if (!container) return;

  try {
    const res = await API.get('/contestants');
    allContestants = res.contestants || [];
    renderContestants();
  } catch (err) {
    container.innerHTML = `<div style="grid-column: 1/-1; text-align:center; padding: 2rem; color: #dc3545;">Failed to load contestants: ${escapeHtml(err.message)}</div>`;
  }
}

function renderContestants() {
  const container = document.getElementById('contestants-grid');
  if (!container) return;

  const filtered = currentCategoryFilter === 'all'
    ? allContestants
    : allContestants.filter(c => c.category_code === currentCategoryFilter);

  if (filtered.length === 0) {
    container.innerHTML = `
      <div style="grid-column: 1/-1; text-align: center; padding: 4rem 2rem; background: #ffffff; border-radius: var(--radius-md); border: 1.5px dashed var(--color-gold); box-shadow: var(--shadow-sm); max-width: 650px; margin: 1rem auto;">
        <div style="font-size: 2.75rem; margin-bottom: 0.75rem;">👑</div>
        <h3 style="font-family: var(--font-serif); color: var(--color-navy-dark); font-size: 1.35rem; margin-bottom: 0.5rem; letter-spacing: 0.5px;">Official Candidates Announcement</h3>
        <p style="color: var(--color-text-muted); font-size: 0.95rem; line-height: 1.6; margin: 0 auto; max-width: 480px;">
          The official candidate profiles for Mr. &amp; Ms. UA 2027 will appear here once registered by the Pageant Committee.
        </p>
      </div>
    `;
    return;
  }

  container.innerHTML = filtered.map(c => `
    <div class="contestant-card">
      <div class="contestant-photo-wrap">
        <img src="${c.photo_url || '/assets/placeholder-contestant.jpg'}" alt="${escapeHtml(c.full_name)}" class="contestant-photo" loading="lazy" />
        <span class="candidate-number-badge">Candidate #${c.candidate_number}</span>
        <span class="candidate-category-badge">${escapeHtml(c.category_name)}</span>
      </div>
      <div class="contestant-info">
        <h4 class="contestant-name">${escapeHtml(c.full_name)}</h4>
        <div class="contestant-dept">${escapeHtml(c.department)}</div>
        <p style="font-size:0.8rem; color:var(--color-text-muted); margin-bottom:0; line-height:1.4;">${escapeHtml(c.biography || '')}</p>
      </div>
    </div>
  `).join('');
}

document.querySelectorAll('.cat-filter-btn').forEach(btn => {
  btn.addEventListener('click', (e) => {
    document.querySelectorAll('.cat-filter-btn').forEach(b => b.classList.remove('active', 'btn-gold'));
    document.querySelectorAll('.cat-filter-btn').forEach(b => b.classList.add('btn-outline'));

    e.currentTarget.classList.add('active', 'btn-gold');
    e.currentTarget.classList.remove('btn-outline');

    currentCategoryFilter = e.currentTarget.dataset.category;
    renderContestants();
  });
});

async function loadCriteriaOverview() {
  const container = document.getElementById('criteria-cards-wrap');
  if (!container) return;

  try {
    const [catRes, segRes, critRes] = await Promise.all([
      API.get('/categories'),
      API.get('/segments'),
      API.get('/criteria')
    ]);

    const categories = catRes.categories || [];
    const allSegments = segRes.segments || [];
    const allCriteria = critRes.criteria || [];

    container.innerHTML = categories.map(cat => {
      const catSegments = allSegments.filter(s => s.category_id === cat.id);
      const preSegs = catSegments.filter(s => (s.round_stage || 'coronation') === 'pre_pageant');
      const corSegs = catSegments.filter(s => (s.round_stage || 'coronation') === 'coronation');
      const f4Segs = catSegments.filter(s => (s.round_stage || 'coronation') === 'final_four');

      const renderGroup = (title, badgeText, segs) => {
        if (segs.length === 0) return '';
        return `
          <div style="margin-bottom:1.25rem;">
            <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:0.5rem; margin-bottom:0.65rem; padding-bottom:0.35rem; border-bottom:1px solid var(--color-border);">
              <strong style="color:var(--color-navy-dark); font-size:0.95rem;">${escapeHtml(title)}</strong>
              <span class="badge badge-gold">${escapeHtml(badgeText)}</span>
            </div>
            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 0.85rem;">
              ${segs.map(seg => {
                const segCrits = allCriteria.filter(c => c.segment_id === seg.id);
                const meta = getStageMeta(seg.round_stage);
                return `
                  <div style="border: 1px solid var(--color-border); border-radius: var(--radius-sm); padding: 0.9rem; border-left: 4px solid ${meta.border}; background:#FAFBFD;">
                    <div style="display: flex; justify-content: space-between; align-items: baseline; gap:0.5rem; margin-bottom: 0.3rem;">
                      <strong style="color: var(--color-navy-dark); font-size: 0.95rem;">${escapeHtml(seg.name)}</strong>
                      <span style="background: ${meta.badgeColor}; color: #fff; font-size: 0.78rem; font-weight: 800; padding: 0.15rem 0.55rem; border-radius: 9999px; white-space:nowrap;">${seg.weight_percent}%</span>
                    </div>
                    <div style="font-size: 0.78rem; color: var(--color-text-muted); margin-bottom:0.55rem;">${escapeHtml(seg.description || '')}</div>
                    <div style="border-top:1px dashed var(--color-border); padding-top:0.45rem; display:flex; flex-direction:column; gap:0.2rem;">
                      ${segCrits.map(cr => `
                        <div style="display:flex; justify-content:space-between; font-size:0.76rem;">
                          <span style="color:var(--color-navy-dark);">• ${escapeHtml(cr.name)}</span>
                          <span style="color:var(--color-gold-muted); font-weight:700;">${cr.weight_percent}%</span>
                        </div>
                      `).join('')}
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        `;
      };

      return `
        <div class="panel" style="margin-bottom: 1.5rem;">
          <div class="panel-header" style="background: var(--color-navy-dark); color: #fff;">
            <h3 style="color: var(--color-gold);">${escapeHtml(cat.name)} — Judging Segments & Criteria</h3>
            <span class="badge badge-gold">Pre-Pageant 50% + Coronation 50% → Final Four (Reset to 0)</span>
          </div>
          <div class="panel-body">
            <p style="font-size: 0.9rem; color: var(--color-text-muted); margin-bottom: 1.25rem;">${escapeHtml(cat.description)}</p>
            ${renderGroup('Part 1A: Pre-Pageant Segments (Manual Judging, Encoded Prior to Coronation Night)', '50% of Preliminary', preSegs)}
            ${renderGroup('Part 1B: Coronation Night Segments (Live Scoring Application)', '50% of Preliminary', corSegs)}
            ${renderGroup('Part 2: Question and Answer — Final Four (Scores Reset to Zero)', '100% Final Four', f4Segs)}
          </div>
        </div>
      `;
    }).join('');
  } catch (err) {
    console.error('Criteria overview load error:', err);
  }
}
