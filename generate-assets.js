const fs = require('fs');
const path = require('path');

const assetsDir = path.join(__dirname, 'frontend', 'assets');

// Helper to create an SVG portrait
function generateCandidateSvg(type, number, name, colorTheme) {
  const sashText = type === 'MR' ? `MR. UA #${number}` : `MRS. UA #${number}`;
  const crownOrBow = type === 'MR' 
    ? `<polygon points="90,135 110,135 100,128" fill="#F2B93B" /><circle cx="100" cy="132" r="3" fill="#D4A62A" />` 
    : `<polygon points="85,62 92,50 100,58 108,50 115,62" fill="#F2B93B" /><circle cx="100" cy="48" r="3" fill="#FFF" />`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 380" width="100%" height="100%">
  <defs>
    <linearGradient id="bgGrad_${type}_${number}" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0B2A5B" />
      <stop offset="60%" stop-color="#0A2147" />
      <stop offset="100%" stop-color="#041126" />
    </linearGradient>
    <linearGradient id="sashGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#F2B93B" />
      <stop offset="50%" stop-color="#FFF3C4" />
      <stop offset="100%" stop-color="#D4A62A" />
    </linearGradient>
    <radialGradient id="stageLight" cx="50%" cy="30%" r="50%">
      <stop offset="0%" stop-color="rgba(242, 185, 59, 0.25)" />
      <stop offset="100%" stop-color="rgba(11, 42, 91, 0)" />
    </radialGradient>
  </defs>

  <!-- Background with stage ambiance -->
  <rect width="300" height="380" fill="url(#bgGrad_${type}_${number})" />
  <circle cx="150" cy="120" r="140" fill="url(#stageLight)" />

  <!-- Pageant decorative frame -->
  <rect x="10" y="10" width="280" height="360" rx="8" fill="none" stroke="#F2B93B" stroke-width="1.5" stroke-opacity="0.4" />
  <rect x="14" y="14" width="272" height="352" rx="6" fill="none" stroke="#F2B93B" stroke-width="0.8" stroke-dasharray="4,4" stroke-opacity="0.6" />

  <!-- Silhouette / Stylized Portrait -->
  <!-- Head & Hair -->
  <circle cx="150" cy="100" r="42" fill="#E8C39E" />
  ${type === 'MR' 
    ? `<path d="M110,95 Q150,55 190,95 Q190,65 150,60 Q110,65 110,95 Z" fill="#2C221E" />` 
    : `<path d="M102,110 Q95,60 150,55 Q205,60 198,110 Q205,150 190,160 Q175,130 150,130 Q125,130 110,160 Q95,150 102,110 Z" fill="#3B2616" />`}

  <!-- Neck -->
  <rect x="138" y="135" width="24" height="25" fill="#DCB48D" />

  <!-- Shoulders & Formal Wear -->
  ${type === 'MR'
    ? `<path d="M75,230 L100,160 L200,160 L225,230 L235,320 L65,320 Z" fill="#1A1F2C" />
       <!-- White Tuxedo Shirt -->
       <polygon points="135,160 165,160 160,240 140,240" fill="#FFFFFF" />
       <!-- Bowtie -->
       <polygon points="135,165 165,165 150,175" fill="#0A2147" />
       <circle cx="150" cy="170" r="4" fill="#F2B93B" />`
    : `<path d="M80,240 L105,160 L195,160 L220,240 L230,320 L70,320 Z" fill="#2E1C3B" />
       <path d="M115,160 Q150,195 185,160 L175,220 Q150,230 125,220 Z" fill="#DCB48D" />
       <!-- Gown neckline accent -->
       <path d="M115,160 Q150,195 185,160" stroke="#F2B93B" stroke-width="3" fill="none" />`}

  <!-- Pageant Sash diagonally across torso -->
  <path d="M90,160 L210,280 L180,310 L60,190 Z" fill="url(#sashGrad)" opacity="0.92" />
  <text x="145" y="240" transform="rotate(45, 145, 240)" font-family="'Playfair Display', serif" font-size="11" font-weight="bold" fill="#0B2A5B" letter-spacing="2" text-anchor="middle">
    ${sashText}
  </text>

  <!-- Crown / Headpiece -->
  ${crownOrBow}

  <!-- Candidate Badge Badge Card at Bottom -->
  <rect x="25" y="315" width="250" height="45" rx="6" fill="#0B2A5B" stroke="#F2B93B" stroke-width="1.5" />
  <text x="45" y="337" font-family="'Inter', sans-serif" font-size="13" font-weight="900" fill="#F2B93B">#${number}</text>
  <text x="75" y="335" font-family="'Playfair Display', serif" font-size="13" font-weight="bold" fill="#FFFFFF">${name}</text>
  <text x="75" y="349" font-family="'Inter', sans-serif" font-size="9" fill="#F5F8FC" opacity="0.8">${type === 'MR' ? 'Mr. UA 2026 Candidate' : 'Mrs. UA 2026 Candidate'}</text>
</svg>`;
}

// Generate files
const mrNames = ['Julian David', 'Ethan Morales', 'Angelo Reyes', 'Gabriel Santos', 'Christian Torres'];
const mrsNames = ['Sophia Lopez', 'Beatrice Mendoza', 'Alyssa Fernandez', 'Camille Ramos', 'Danielle Garcia'];

mrNames.forEach((name, i) => {
  const content = generateCandidateSvg('MR', i + 1, name, '#0B2A5B');
  fs.writeFileSync(path.join(assetsDir, `mr_candidate_${i + 1}.svg`), content);
});

mrsNames.forEach((name, i) => {
  const content = generateCandidateSvg('MRS', i + 1, name, '#0B2A5B');
  fs.writeFileSync(path.join(assetsDir, `mrs_candidate_${i + 1}.svg`), content);
});

// Default placeholder for new uploads
const placeholderContent = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 380" width="100%" height="100%">
  <rect width="300" height="380" fill="#0A2147" />
  <circle cx="150" cy="140" r="50" fill="#1C3D6E" />
  <path d="M80,290 C80,210 220,210 220,290 Z" fill="#1C3D6E" />
  <text x="150" y="330" font-family="'Inter', sans-serif" font-size="14" fill="#F2B93B" text-anchor="middle">Contestant Photo</text>
</svg>`;
fs.writeFileSync(path.join(assetsDir, 'placeholder-contestant.jpg'), placeholderContent);

// Duplicate logo.svg to logo.png placeholder
fs.copyFileSync(path.join(assetsDir, 'logo.svg'), path.join(assetsDir, 'logo.png'));

console.log('Generated candidate graphics and assets successfully!');
