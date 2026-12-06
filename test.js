const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');

// Isolate test database & backups so production pageant.sqlite is never touched
const tempTestDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mr-ms-ua-2027-test-'));
process.env.DB_PATH = path.join(tempTestDir, 'test-pageant.sqlite');
process.env.BACKUP_DIR = path.join(tempTestDir, 'backups');

const app = require('./backend/server');
const db = require('./backend/config/db');
const seed = require('./backend/database/seed');
const { verifyScoreIntegrity, decrypt } = require('./backend/services/crypto');

const TEST_PORT = 3098;
let server;

function request(method, reqPath, body = null, token = null) {
  return new Promise((resolve, reject) => {
    const payload = body ? (typeof body === 'string' ? body : JSON.stringify(body)) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (payload) headers['Content-Length'] = Buffer.byteLength(payload);
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const req = http.request(
      { hostname: 'localhost', port: TEST_PORT, path: reqPath, method, headers },
      (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          let json = null;
          try { json = JSON.parse(data); } catch (_) { json = data; }
          resolve({ status: res.statusCode, headers: res.headers, data: json });
        });
      }
    );

    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function runTestSuite() {
  console.log('================================================================');
  console.log(' MR. & MS. UA 2027 - END-TO-END PER-SEGMENT & TWO-STAGE TEST SUITE');
  console.log('================================================================\n');

  await seed();

  await new Promise((resolve) => {
    server = app.listen(TEST_PORT, resolve);
  });
  console.log(`✓ Test server running on http://localhost:${TEST_PORT}\n`);

  let passedTests = 0;
  let failedTests = 0;

  function assert(condition, testName) {
    if (condition) {
      console.log(`  [PASS] ${testName}`);
      passedTests++;
    } else {
      console.error(`  [FAIL] ${testName}`);
      failedTests++;
    }
  }

  try {
    /* -------------------------------------------------------------
       TEST 1: Authentication, RBAC & Account Lockout
    ------------------------------------------------------------- */
    console.log('--- TEST GROUP 1: Authentication, RBAC & Account Lockout ---');

    const failRes = await request('POST', '/api/auth/login', { username: 'admin', password: 'WrongPassword!' });
    assert(failRes.status === 401 && failRes.data.success === false, 'Invalid password returns 401 Unauthorized');

    for (let i = 0; i < 4; i++) {
      await request('POST', '/api/auth/login', { username: 'admin', password: 'WrongPassword!' });
    }
    const lockedRes = await request('POST', '/api/auth/login', { username: 'admin', password: 'WrongPassword!' });
    assert(lockedRes.status === 403 && lockedRes.data.message.includes('locked'), 'Account is locked after 5 consecutive failed attempts');

    await db.run('UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE username = ?', 'admin');

    const adminLogin = await request('POST', '/api/auth/login', { username: 'admin', password: 'AdminPass123!' });
    assert(adminLogin.status === 200 && adminLogin.data.user.role === 'admin', 'Admin login successful with valid JWT');
    const adminToken = adminLogin.data.token;

    const j1Login = await request('POST', '/api/auth/login', { username: 'judge1', password: 'JudgePass123!' });
    assert(j1Login.status === 200 && j1Login.data.user.role === 'judge', 'Judge 1 login successful');
    const j1Token = j1Login.data.token;

    const j2Token = (await request('POST', '/api/auth/login', { username: 'judge2', password: 'JudgePass123!' })).data.token;
    const j3Token = (await request('POST', '/api/auth/login', { username: 'judge3', password: 'JudgePass123!' })).data.token;

    const tabLogin = await request('POST', '/api/auth/login', { username: 'tabulator', password: 'TabulatorPass123!' });
    assert(tabLogin.status === 200 && tabLogin.data.user.role === 'tabulator', 'Tabulator login successful');
    const tabToken = tabLogin.data.token;

    const logoutRes = await request('POST', '/api/auth/logout', null, j1Token);
    assert(logoutRes.status === 200, 'Logout endpoint executes cleanly');

    /* -------------------------------------------------------------
       TEST 2: Mr. & Ms. UA 2027 Categories, 10 Departments & Segments
    ------------------------------------------------------------- */
    console.log('\n--- TEST GROUP 2: Categories (Mr. & Ms. UA 2027), 10 Depts & Segment Weights ---');

    const catListRes = await request('GET', '/api/categories');
    const mrCat = catListRes.data.categories.find(c => c.code === 'MR_UA');
    const msCat = catListRes.data.categories.find(c => c.code === 'MS_UA');
    assert(mrCat && msCat && !catListRes.data.categories.some(c => c.code === 'MRS_UA'),
      'Categories updated cleanly to MR_UA (Mr. UA 2027) and MS_UA (Ms. UA 2027)');

    const deptRes = await request('GET', '/api/contestants/departments');
    assert(deptRes.status === 200 && deptRes.data.departments.length === 10, 'Returns all 10 official UA departments');

    const mrContestantsRes = await request('GET', `/api/contestants?categoryId=${mrCat.id}`);
    const mrContestants = mrContestantsRes.data.contestants;
    assert(mrContestants.length === 10, 'Mr. UA has 10 seeded candidates representing all 10 departments');

    const segCatRes = await request('GET', `/api/segments/category/${mrCat.id}`);
    assert(
      segCatRes.data.prePageantWeight === 50 &&
      segCatRes.data.coronationWeight === 50 &&
      segCatRes.data.preliminaryWeight === 100 &&
      segCatRes.data.finalFourWeight === 100 &&
      segCatRes.data.isValid100Percent === true,
      'Weights match UA 2027 spec: Pre-Pageant 50% + Coronation 50% = 100%, Final Four Q&A = 100%'
    );
    assert(segCatRes.data.segments.length === 9, 'Category has all 9 segments (5 Pre-Pageant + 3 Coronation + 1 Final Four Q&A)');

    const critValRes = await request('POST', `/api/criteria/validate-category/${mrCat.id}`);
    assert(critValRes.data.isValid === true && critValRes.data.preliminaryWeight === 100 && critValRes.data.finalFourWeight === 100,
      'All Preliminary, Final Four, and within-segment criteria validate cleanly');

    const mrSegsDetailed = (await request('GET', `/api/criteria/category/${mrCat.id}`)).data.segments;
    const preSegs = mrSegsDetailed.filter(s => s.round_stage === 'pre_pageant');
    const corSegs = mrSegsDetailed.filter(s => s.round_stage === 'coronation');
    const f4Seg = mrSegsDetailed.find(s => s.round_stage === 'final_four');
    assert(preSegs.length === 5 && corSegs.length === 3 && f4Seg && f4Seg.criteria.length === 2,
      '5 Pre-Pageant, 3 Coronation, and Final Four (Beauty 50% + Wit 50%) segments configured');

    const excessSegRes = await request('POST', '/api/segments', {
      categoryId: mrCat.id,
      roundStage: 'coronation',
      name: 'Overflow Segment',
      weightPercent: 5
    }, adminToken);
    assert(excessSegRes.status === 400 && excessSegRes.data.message.includes('exceed 100%'), 'Blocks Preliminary segment exceeding 100%');

    /* -------------------------------------------------------------
       TEST 3: Pre-Pageant Encoding + Coronation Night Live Judging
    ------------------------------------------------------------- */
    console.log('\n--- TEST GROUP 3: Pre-Pageant Encoding & Coronation Per-Segment Judging ---');

    // Encode Pre-Pageant scores for all 10 Mr. UA candidates prior to Coronation Night
    // Give Candidate #1..#10 distinct scores so Candidate #10 is highest, #9 second, #8 third, #7 fourth
    const encodeEntries = [];
    mrContestants.forEach((con, idx) => {
      const preBase = 80 + idx; // Candidate #1=80 ... Candidate #10=89
      preSegs.forEach(seg => {
        encodeEntries.push({ contestantId: con.id, segmentId: seg.id, score: preBase });
      });
    });

    const encodeRes = await request('POST', '/api/scores/encode-pre-pageant', {
      categoryId: mrCat.id,
      entries: encodeEntries
    }, tabToken);
    assert(encodeRes.status === 200 && encodeRes.data.encodedCount === 50,
      'Tabulator encoded all 50 Pre-Pageant scores prior to Coronation Night');

    // Verify encrypted notes & hash on an encoded row
    const preRow = await db.get(
      'SELECT * FROM scores WHERE contestant_id = ? AND criterion_id = ? LIMIT 1',
      mrContestants[0].id, preSegs[0].criteria[0].id
    );
    assert(preRow && preRow.is_encoded === 1 && verifyScoreIntegrity(preRow),
      'Encoded Pre-Pageant score carries is_encoded=1 and valid SHA-256 hash');

    // Closed pre-pageant segment still blocks direct judge submission
    const judgePreAttempt = await request('POST', '/api/scores/submit', {
      contestantId: mrContestants[0].id,
      segmentId: preSegs[0].id,
      scores: preSegs[0].criteria.map(cr => ({ criterionId: cr.id, score: 90 }))
    }, j1Token);
    assert(judgePreAttempt.status === 403 && judgePreAttempt.data.message.includes('closed'),
      'Pre-Pageant closed segment prevents live judge tampering');

    // Judges score all 3 Coronation Night segments per segment for all 10 candidates
    // Give Candidate #1..#10 Coronation scores = 80 + idx -> Preliminary Total = 80 + idx (so Top 4 are #10, #9, #8, #7)
    for (let idx = 0; idx < mrContestants.length; idx++) {
      const con = mrContestants[idx];
      const corScore = 80 + idx;
      for (const seg of corSegs) {
        for (const tok of [j1Token, j2Token, j3Token]) {
          const r = await request('POST', '/api/scores/submit', {
            contestantId: con.id,
            segmentId: seg.id,
            scores: seg.criteria.map(cr => ({ criterionId: cr.id, score: corScore })),
            notes: idx === 0 && tok === j1Token ? 'Great stage presence in Coronation Night.' : undefined
          }, tok);
          if (r.status !== 200) throw new Error(`Coronation submit failed: ${JSON.stringify(r.data)}`);
        }
      }
    }

    const liveAfterPrelim = await request('GET', `/api/results/live/${mrCat.id}`, null, tabToken);
    const prelimTab = liveAfterPrelim.data.tabulation.preliminary;
    assert(prelimTab.allJudgesCompleted === true && prelimTab.rankings[0].candidateNumber === 10 && Math.abs(prelimTab.rankings[0].finalAggregateScore - 89.0) < 0.001,
      'Preliminary Round completes at exact combined Pre-Pageant (50%) + Coronation (50%) score (Top 1 = #10 at 89.00)');

    // Check AES-256 note encryption on Coronation score
    const corNoteRow = await db.get(
      'SELECT * FROM scores WHERE judge_id = 1 AND contestant_id = ? AND criterion_id = ?',
      mrContestants[0].id, corSegs[0].criteria[0].id
    );
    assert(decrypt(corNoteRow.encrypted_notes) === 'Great stage presence in Coronation Night.',
      'Coronation judge notes are encrypted & decrypted accurately with AES-256-GCM');

    // Attempting verify before selecting/scoring Final Four is blocked cleanly
    const earlyVerify = await request('POST', `/api/results/verify/${mrCat.id}`, null, tabToken);
    assert(earlyVerify.status === 400 && earlyVerify.data.message.includes('Final Four'),
      'Blocks final category verification until Final Four Q&A is completed');

    /* -------------------------------------------------------------
       TEST 4: Final Four Advancement & Question and Answer (Reset to 0)
    ------------------------------------------------------------- */
    console.log('\n--- TEST GROUP 4: Final Four Advancement & Q&A Reset to Zero ---');

    const advRes = await request('POST', `/api/contestants/advance-top4/${mrCat.id}`, { limit: 4 }, adminToken);
    assert(advRes.status === 200 && advRes.data.finalistIds.length === 4,
      'Admin/Tabulator advances Top 4 Preliminary leaders into Final Four');

    // Check judge assignments only show the 4 finalists in Q&A segment
    const j1AssignAfterTop4 = await request('GET', '/api/scores/my-assignments', null, j1Token);
    const j1F4Seg = j1AssignAfterTop4.data.assignments.find(a => a.category.id === mrCat.id).segments.find(s => s.round_stage === 'final_four');
    assert(j1F4Seg.contestants.length === 4 && j1F4Seg.contestants.every(c => [7, 8, 9, 10].includes(c.candidate_number)),
      'Judge Final Four Q&A console scopes strictly to Top 4 Finalists (#7, #8, #9, #10)');

    // In Q&A Reset to Zero: Candidate #7 gets 96 (Beauty=94, Wit=98 -> 96.00), while #10 gets 85 -> #7 wins 1st Place!
    // This proves Preliminary scores (where #10 was #1 and #7 was #4) did NOT carry over (Reset to Zero!).
    const beautyCrit = f4Seg.criteria.find(c => c.name === 'Beauty');
    const witCrit = f4Seg.criteria.find(c => c.name === 'Wit');
    const qnaTargetScores = {
      7: { beauty: 94, wit: 98 }, // 96.00 -> Grand Winner!
      8: { beauty: 90, wit: 92 }, // 91.00 -> Rank 2
      9: { beauty: 88, wit: 88 }, // 88.00 -> Rank 3
      10: { beauty: 85, wit: 85 } // 85.00 -> Rank 4
    };

    for (const con of mrContestants.filter(c => [7, 8, 9, 10].includes(c.candidate_number))) {
      const sc = qnaTargetScores[con.candidate_number];
      for (const tok of [j1Token, j2Token, j3Token]) {
        const res = await request('POST', '/api/scores/submit', {
          contestantId: con.id,
          segmentId: f4Seg.id,
          scores: [
            { criterionId: beautyCrit.id, score: sc.beauty },
            { criterionId: witCrit.id, score: sc.wit }
          ]
        }, tok);
        if (res.status !== 200) throw new Error(`F4 submit failed: ${JSON.stringify(res.data)}`);
      }
    }

    // Unlock Judge 1 Q&A for Candidate #7 and re-submit to verify per-segment unlock works on Q&A too
    const cand7 = mrContestants.find(c => c.candidate_number === 7);
    const unlockQna = await request('POST', '/api/scores/unlock', { judgeId: 1, contestantId: cand7.id, segmentId: f4Seg.id }, adminToken);
    assert(unlockQna.status === 200, 'Admin can unlock Final Four Q&A score independently');
    await request('POST', '/api/scores/submit', {
      contestantId: cand7.id,
      segmentId: f4Seg.id,
      scores: [
        { criterionId: beautyCrit.id, score: 94 },
        { criterionId: witCrit.id, score: 98 }
      ]
    }, j1Token);

    const liveFinal = await request('GET', `/api/results/live/${mrCat.id}`, null, tabToken);
    const tabFinal = liveFinal.data.tabulation;
    assert(
      tabFinal.allJudgesCompleted === true &&
      tabFinal.rankings[0].candidateNumber === 7 &&
      Math.abs(tabFinal.rankings[0].finalAggregateScore - 96.0) < 0.001 &&
      Math.abs(tabFinal.rankings[0].preliminaryScore - 86.0) < 0.001,
      'Final Four scores reset to zero cleanly (#7 wins at 96.00 despite 86.00 Preliminary score)'
    );

    /* -------------------------------------------------------------
       TEST 5: Verification, Finalization, Public Results, CSV & Integrity
    ------------------------------------------------------------- */
    console.log('\n--- TEST GROUP 5: Verification, Finalization, Public Results, CSV & Security ---');

    const verifyRes = await request('POST', `/api/results/verify/${mrCat.id}`, null, tabToken);
    assert(verifyRes.status === 200, 'Tabulator marks category Verified across Preliminary + Final Four');

    const finalizeRes = await request('POST', `/api/results/finalize/${mrCat.id}`, null, adminToken);
    assert(finalizeRes.status === 200, 'Admin finalizes and publishes official results');

    const pubRes = await request('GET', '/api/results/public');
    const mrPub = pubRes.data.results.find(r => r.categoryCode === 'MR_UA');
    assert(
      pubRes.data.title.includes('Mr. & Ms. UA 2027') &&
      mrPub.isFinalized === true &&
      mrPub.winner.candidate_number === 7 &&
      mrPub.segmentWinners.length === 9,
      'Public results show Mr. & Ms. UA 2027 Grand Winner (#7) and all 9 Segment Award winners'
    );

    const csvPrelim = await request('GET', `/api/reports/csv/${mrCat.id}?stage=preliminary`, null, tabToken);
    const csvF4 = await request('GET', `/api/reports/csv/${mrCat.id}?stage=final_four`, null, tabToken);
    const csvAll = await request('GET', `/api/reports/csv/${mrCat.id}`, null, tabToken);
    assert(
      csvPrelim.status === 200 && csvPrelim.data.includes('Preliminary') &&
      csvF4.status === 200 && csvF4.data.includes('Final Four') &&
      csvAll.status === 200 && csvAll.data.includes('MR. & MS. UA 2027'),
      'CSV exports generate cleanly for Preliminary, Final Four, and Overall UA 2027 sheets'
    );

    const backupRes = await request('POST', '/api/system/backup', null, adminToken);
    assert(backupRes.status === 200 && backupRes.data.backup.filename.endsWith('.enc'), 'AES-256-GCM encrypted backup created');

    const integrityRes = await request('GET', '/api/system/verify-integrity', null, adminToken);
    assert(integrityRes.data.isTampered === false && integrityRes.data.verifiedCount > 0, 'SHA-256 integrity check passed with zero tampering');

    console.log('\n================================================================');
    console.log(` SUMMARY: ${passedTests} passed, ${failedTests} failed.`);
    console.log('================================================================\n');

  } catch (err) {
    console.error('Fatal Test Exception:', err);
    failedTests++;
  } finally {
    if (server) server.close();
    try {
      await db.close();
      fs.rmSync(tempTestDir, { recursive: true, force: true });
    } catch (_) {}
  }

  process.exit(failedTests > 0 ? 1 : 0);
}

runTestSuite();
