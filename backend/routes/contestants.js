const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { body } = require('express-validator');
const db = require('../config/db');
const { authenticateToken } = require('../middleware/auth');
const { requireRole } = require('../middleware/rbac');
const { handleValidationErrors } = require('../middleware/validate');
const { OFFICIAL_DEPARTMENTS } = require('../database/ua2027Config');
const { calculateCategoryTabulation, recalculateAndStoreResults } = require('../services/tabulation');
const { broadcast } = require('../services/realtime');

const useCloudUpload = Boolean(process.env.VERCEL || process.env.BLOB_READ_WRITE_TOKEN);

const uploadsDir = path.resolve(__dirname, '..', 'uploads');
if (!useCloudUpload && !fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

const storage = useCloudUpload
  ? multer.memoryStorage()
  : multer.diskStorage({
      destination: (req, file, cb) => cb(null, uploadsDir),
      filename: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
        cb(null, `contestant-${uniqueSuffix}${ext}`);
      }
    });

const fileFilter = (req, file, cb) => {
  const allowedMime = ['image/jpeg', 'image/png', 'image/webp'];
  if (allowedMime.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error('Invalid image format. Allowed formats: JPG, PNG, WEBP.'), false);
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 5 * 1024 * 1024 }
});

async function resolveUploadedPhotoUrl(file) {
  if (!file) return null;

  if (!useCloudUpload) {
    return `/uploads/${file.filename}`;
  }

  if (process.env.BLOB_READ_WRITE_TOKEN && file.buffer) {
    const { put } = require('@vercel/blob');
    const ext = path.extname(file.originalname || '.jpg').toLowerCase() || '.jpg';
    const blobName = `contestants/contestant-${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`;
    const blob = await put(blobName, file.buffer, {
      access: 'public',
      contentType: file.mimetype || 'image/jpeg'
    });
    return blob.url;
  }

  if (file.buffer) {
    const mime = file.mimetype || 'image/jpeg';
    return `data:${mime};base64,${file.buffer.toString('base64')}`;
  }

  return null;
}

/**
 * GET /api/contestants/departments
 */
router.get('/departments', (req, res) => {
  res.json({ success: true, departments: OFFICIAL_DEPARTMENTS });
});

/**
 * GET /api/contestants
 */
router.get('/', async (req, res, next) => {
  try {
    const { categoryId } = req.query;

    let query = `
      SELECT con.id, con.category_id, con.candidate_number, con.full_name, con.department, con.photo_url, con.biography,
             COALESCE(con.is_finalist, 0) as is_finalist,
             cat.code as category_code, cat.name as category_name
      FROM contestants con
      JOIN categories cat ON con.category_id = cat.id
    `;
    const params = [];

    if (categoryId) {
      query += ' WHERE con.category_id = ?';
      params.push(parseInt(categoryId, 10));
    }

    query += ' ORDER BY con.category_id ASC, con.candidate_number ASC';

    const contestants = await db.all(query, ...params);
    res.json({ success: true, contestants });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/contestants/:id
 */
router.get('/:id', async (req, res, next) => {
  try {
    const contestantId = parseInt(req.params.id, 10);
    const contestant = await db.get(
      `SELECT con.*, COALESCE(con.is_finalist, 0) as is_finalist, cat.code as category_code, cat.name as category_name
       FROM contestants con
       JOIN categories cat ON con.category_id = cat.id
       WHERE con.id = ?`,
      contestantId
    );

    if (!contestant) return res.status(404).json({ success: false, message: 'Contestant not found.' });
    res.json({ success: true, contestant });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/contestants
 */
router.post(
  '/',
  authenticateToken,
  requireRole('admin'),
  upload.single('photo'),
  [
    body('categoryId').isInt().withMessage('Category ID is required'),
    body('candidateNumber').isInt({ min: 1 }).withMessage('Candidate number must be a positive integer'),
    body('fullName').trim().notEmpty().withMessage('Full name is required'),
    body('department').trim().notEmpty().withMessage('Department is required'),
    handleValidationErrors
  ],
  async (req, res) => {
    const { categoryId, candidateNumber, fullName, department, biography } = req.body;

    try {
      const duplicate = await db.get(
        'SELECT id FROM contestants WHERE category_id = ? AND candidate_number = ?',
        parseInt(categoryId, 10), parseInt(candidateNumber, 10)
      );
      if (duplicate) {
        return res.status(400).json({
          success: false,
          message: `Candidate number #${candidateNumber} already exists in this category.`
        });
      }

      const uploadedUrl = await resolveUploadedPhotoUrl(req.file);
      const photoUrl = uploadedUrl || req.body.photoUrl || '/assets/placeholder-contestant.jpg';

      const result = await db.run(
        `INSERT INTO contestants (category_id, candidate_number, full_name, department, photo_url, biography)
         VALUES (?, ?, ?, ?, ?, ?)`,
        parseInt(categoryId, 10), parseInt(candidateNumber, 10), fullName, department, photoUrl, biography || ''
      );

      req.auditLog('CONTESTANT_CREATED', `Added candidate #${candidateNumber} ${fullName} to category ID ${categoryId}`);

      res.status(201).json({
        success: true,
        message: 'Contestant registered successfully.',
        contestantId: result.lastInsertRowid
      });
    } catch (err) {
      console.error('Create contestant error:', err);
      res.status(500).json({ success: false, message: 'Failed to create contestant: ' + err.message });
    }
  }
);

/**
 * PUT /api/contestants/:id
 */
router.put(
  '/:id',
  authenticateToken,
  requireRole('admin'),
  upload.single('photo'),
  [
    body('fullName').optional().trim().notEmpty(),
    body('department').optional().trim().notEmpty(),
    body('candidateNumber').optional().isInt({ min: 1 }),
    handleValidationErrors
  ],
  async (req, res, next) => {
    try {
      const contestantId = parseInt(req.params.id, 10);
      const existing = await db.get('SELECT * FROM contestants WHERE id = ?', contestantId);

      if (!existing) return res.status(404).json({ success: false, message: 'Contestant not found.' });

      const { fullName, department, candidateNumber, biography, categoryId } = req.body;
      const uploadedUrl = await resolveUploadedPhotoUrl(req.file);
      const photoUrl = uploadedUrl || req.body.photoUrl || existing.photo_url;

      const targetCategoryId = categoryId !== undefined ? parseInt(categoryId, 10) : existing.category_id;
      const targetNumber = candidateNumber !== undefined ? parseInt(candidateNumber, 10) : existing.candidate_number;

      if (candidateNumber !== undefined || categoryId !== undefined) {
        const duplicate = await db.get(
          'SELECT id FROM contestants WHERE category_id = ? AND candidate_number = ? AND id != ?',
          targetCategoryId, targetNumber, contestantId
        );
        if (duplicate) {
          return res.status(400).json({
            success: false,
            message: `Candidate number #${targetNumber} already in use in this category.`
          });
        }
      }

      await db.run(
        `UPDATE contestants
         SET full_name = COALESCE(?, full_name),
             department = COALESCE(?, department),
             candidate_number = COALESCE(?, candidate_number),
             photo_url = COALESCE(?, photo_url),
             biography = COALESCE(?, biography),
             category_id = COALESCE(?, category_id)
         WHERE id = ?`,
        fullName ?? null,
        department ?? null,
        candidateNumber !== undefined ? parseInt(candidateNumber, 10) : null,
        photoUrl ?? null,
        biography ?? null,
        categoryId !== undefined ? parseInt(categoryId, 10) : null,
        contestantId
      );

      req.auditLog('CONTESTANT_UPDATED', `Updated contestant #${targetNumber} (${fullName || existing.full_name})`);

      res.json({ success: true, message: 'Contestant updated successfully.' });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * DELETE /api/contestants/:id
 */
router.delete('/:id', authenticateToken, requireRole('admin'), async (req, res, next) => {
  try {
    const contestantId = parseInt(req.params.id, 10);
    const existing = await db.get('SELECT * FROM contestants WHERE id = ?', contestantId);

    if (!existing) return res.status(404).json({ success: false, message: 'Contestant not found.' });

    const scoreRow = await db.get('SELECT COUNT(*) as count FROM scores WHERE contestant_id = ?', contestantId);
    const scoreCount = Number(scoreRow ? scoreRow.count : 0);
    if (scoreCount > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete contestant: ${scoreCount} judge scores recorded for this candidate. Delete scores first or reset tabulation.`
      });
    }

    await db.run('DELETE FROM contestants WHERE id = ?', contestantId);
    req.auditLog('CONTESTANT_DELETED', `Deleted contestant #${existing.candidate_number} (${existing.full_name})`);

    res.json({ success: true, message: 'Contestant deleted successfully.' });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/contestants/advance-top4/:categoryId
 */
router.post('/advance-top4/:categoryId', authenticateToken, requireRole('admin', 'tabulator'), async (req, res, next) => {
  try {
    const categoryId = parseInt(req.params.categoryId, 10);
    const { contestantIds, limit = 4 } = req.body || {};

    const category = await db.get('SELECT id, name FROM categories WHERE id = ?', categoryId);
    if (!category) {
      return res.status(404).json({ success: false, message: 'Category not found.' });
    }

    let selectedIds = [];
    if (Array.isArray(contestantIds) && contestantIds.length > 0) {
      selectedIds = contestantIds.map(id => parseInt(id, 10)).filter(id => !isNaN(id));
    } else {
      const tab = await calculateCategoryTabulation(categoryId);
      const completePrelim = (tab.preliminary && tab.preliminary.rankings || []).filter(r => r.isComplete);
      if (completePrelim.length === 0) {
        return res.status(400).json({
          success: false,
          message: 'Cannot auto-select Top 4: Preliminary (Pre-Pageant + Coronation) scores are not complete yet.'
        });
      }
      selectedIds = completePrelim.slice(0, Math.max(1, parseInt(limit, 10) || 4)).map(r => r.contestantId);
    }

    await db.transaction(async (tx) => {
      await tx.run('UPDATE contestants SET is_finalist = 0 WHERE category_id = ?', categoryId);
      for (const cId of selectedIds) {
        await tx.run('UPDATE contestants SET is_finalist = 1 WHERE id = ? AND category_id = ?', cId, categoryId);
      }
    });

    await recalculateAndStoreResults(categoryId);
    req.auditLog('FINAL_FOUR_SELECTED', `Selected ${selectedIds.length} Final Four candidate(s) for ${category.name} (IDs: ${selectedIds.join(', ')})`);
    broadcast('finalists_updated', { categoryId, finalistIds: selectedIds });

    res.json({
      success: true,
      message: `Final Four updated for ${category.name} (${selectedIds.length} candidate(s) selected for Q&A Reset to Zero).`,
      finalistIds: selectedIds
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/contestants/:id/finalist
 */
router.post('/:id/finalist', authenticateToken, requireRole('admin', 'tabulator'), async (req, res, next) => {
  try {
    const contestantId = parseInt(req.params.id, 10);
    const existing = await db.get('SELECT * FROM contestants WHERE id = ?', contestantId);
    if (!existing) return res.status(404).json({ success: false, message: 'Contestant not found.' });

    const nextVal = req.body && req.body.isFinalist !== undefined ? (req.body.isFinalist ? 1 : 0) : (existing.is_finalist ? 0 : 1);
    await db.run('UPDATE contestants SET is_finalist = ? WHERE id = ?', nextVal, contestantId);
    await recalculateAndStoreResults(existing.category_id);

    req.auditLog('FINALIST_TOGGLED', `Marked Candidate #${existing.candidate_number} (${existing.full_name}) Final Four = ${nextVal === 1}`);
    broadcast('finalists_updated', { categoryId: existing.category_id, contestantId, isFinalist: nextVal === 1 });

    res.json({
      success: true,
      isFinalist: nextVal === 1,
      message: nextVal === 1
        ? `Candidate #${existing.candidate_number} added to Final Four (Q&A).`
        : `Candidate #${existing.candidate_number} removed from Final Four.`
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
