const express = require('express');
const multer = require('multer');
const { searchByBuffer, searchByUrl } = require('../services/saucenao');
const { log } = require('../logger');

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }
});

router.post('/', upload.single('image'), async (req, res) => {
  try {
    let results;
    if (req.file) {
      log('SAUCE', `Searching uploaded image (${req.file.originalname}, ${(req.file.size / 1024).toFixed(1)} KB)...`);
      results = await searchByBuffer(req.file.buffer, req.file.originalname, req.file.mimetype);
    } else if (req.body?.image_url) {
      const targetUrl = String(req.body.image_url).trim();
      log('SAUCE', `Searching image URL: ${targetUrl}`);
      results = await searchByUrl(targetUrl);
    } else {
      return res.status(400).json({ error: 'Please provide an image file or image URL' });
    }

    res.json({ results });
  } catch (err) {
    log('ERR', `Reverse image search failed: ${err.message}`);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;