/**
 * Shared Pre-Pageant Score Encoder UI helper (Admin & Tabulator)
 * Encodes manual Pre-Pageant segment scores prior to Coronation Night.
 */

window.PrePageantEncoder = {
  async loadAndRender(containerId, categoryId, onSaved) {
    const container = document.getElementById(containerId);
    if (!container) return;

    container.innerHTML = '<div style="padding:2rem; text-align:center;">Loading pre-pageant encoder...</div>';

    try {
      const res = await API.get(`/scores/pre-pageant/${categoryId}`);
      const segments = res.segments || [];
      const contestants = res.contestants || [];
      const values = res.values || {};

      if (segments.length === 0) {
        container.innerHTML = '<div style="padding:2rem; text-align:center; color:var(--color-text-muted);">No Pre-Pageant segments configured for this category. Add segments with round stage "Pre-Pageant" in Segments &amp; Criteria.</div>';
        return;
      }

      if (contestants.length === 0) {
        container.innerHTML = '<div style="padding:2rem; text-align:center; color:var(--color-text-muted);">No contestants registered in this category yet.</div>';
        return;
      }

      const escape = (str) => String(str || '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

      const totalWeight = segments.reduce((s, seg) => s + parseFloat(seg.weight_percent || 0), 0);

      let html = `
        <div style="margin-bottom:1rem; display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:0.75rem; background:#F4F7FC; padding:0.75rem 1rem; border-radius:var(--radius-sm); border-left:4px solid var(--color-navy-primary);">
          <div style="font-size:0.84rem; color:var(--color-navy-dark);">
            Enter official manual scores (<strong>0 – 100</strong>) from the Pre-Pageant judging sheets. Total Pre-Pageant weight: <strong>${totalWeight.toFixed(1)}%</strong>.
          </div>
          <button type="button" class="btn btn-gold btn-sm" id="${containerId}-save-btn">
            💾 Save &amp; Lock Pre-Pageant Scores
          </button>
        </div>
        <div class="data-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Candidate</th>
                ${segments.map(seg => `
                  <th style="text-align:center; min-width:125px;">
                    <div>${escape(seg.name)}</div>
                    <div style="font-size:0.72rem; color:var(--color-gold); font-weight:700;">${seg.weight_percent}%</div>
                  </th>
                `).join('')}
                <th style="text-align:right; min-width:110px;">Pre-Pageant<br><span style="font-size:0.7rem; color:var(--color-gold);">(out of ${totalWeight.toFixed(0)} pts)</span></th>
              </tr>
            </thead>
            <tbody>
      `;

      contestants.forEach(con => {
        let weightedSub = 0;
        html += `<tr>
          <td>
            <div style="font-weight:700; color:var(--color-navy-dark);">#${con.candidate_number} ${escape(con.full_name)}</div>
            <div style="font-size:0.74rem; color:var(--color-text-muted);">${escape(con.department)}</div>
          </td>`;

        segments.forEach(seg => {
          const existing = values[`${con.id}_${seg.id}`];
          const val = existing ? existing.score : '';
          if (val !== '' && !isNaN(val)) {
            weightedSub += parseFloat(val) * (parseFloat(seg.weight_percent) / 100.0);
          }
          html += `
            <td style="text-align:center;">
              <input type="number"
                     class="prepageant-score-input"
                     data-contestant-id="${con.id}"
                     data-segment-id="${seg.id}"
                     data-weight="${seg.weight_percent}"
                     min="0" max="100" step="0.01"
                     value="${val}"
                     placeholder="0 - 100"
                     style="width:88px; text-align:center; padding:0.4rem; border:1px solid var(--color-border); border-radius:var(--radius-sm); font-weight:700;" />
            </td>
          `;
        });

        html += `
          <td style="text-align:right; font-weight:800; color:var(--color-navy-dark);" id="${containerId}-sub-${con.id}">
            ${weightedSub.toFixed(2)} pts
          </td>
        </tr>`;
      });

      html += `</tbody></table></div>`;
      container.innerHTML = html;

      const updateRowSubtotal = (conId) => {
        const inputs = container.querySelectorAll(`.prepageant-score-input[data-contestant-id="${conId}"]`);
        let sub = 0;
        inputs.forEach(inp => {
          const v = parseFloat(inp.value);
          const w = parseFloat(inp.dataset.weight || 0);
          if (!isNaN(v)) sub += v * (w / 100.0);
        });
        const subEl = document.getElementById(`${containerId}-sub-${conId}`);
        if (subEl) subEl.innerText = `${sub.toFixed(2)} pts`;
      };

      container.querySelectorAll('.prepageant-score-input').forEach(inp => {
        inp.addEventListener('input', () => updateRowSubtotal(inp.dataset.contestantId));
      });

      document.getElementById(`${containerId}-save-btn`)?.addEventListener('click', async () => {
        const entries = [];
        for (const inp of container.querySelectorAll('.prepageant-score-input')) {
          const raw = inp.value.trim();
          if (raw === '') continue;
          const num = parseFloat(raw);
          if (isNaN(num) || num < 0 || num > 100) {
            showToast('All entered Pre-Pageant scores must be between 0 and 100.', 'error');
            inp.focus();
            return;
          }
          entries.push({
            contestantId: parseInt(inp.dataset.contestantId, 10),
            segmentId: parseInt(inp.dataset.segmentId, 10),
            score: num
          });
        }

        if (entries.length === 0) {
          showToast('Enter at least one score before saving.', 'warning');
          return;
        }

        const btn = document.getElementById(`${containerId}-save-btn`);
        btn.disabled = true;
        btn.innerText = 'Saving...';

        try {
          const saveRes = await API.post('/scores/encode-pre-pageant', {
            categoryId,
            entries
          });
          showToast(saveRes.message || 'Pre-Pageant scores encoded!', 'success');
          if (typeof onSaved === 'function') onSaved();
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          btn.disabled = false;
          btn.innerText = '💾 Save & Lock Pre-Pageant Scores';
        }
      });
    } catch (err) {
      container.innerHTML = `<div style="padding:2rem; text-align:center; color:var(--color-danger);">Failed to load pre-pageant encoder: ${err.message}</div>`;
    }
  }
};
