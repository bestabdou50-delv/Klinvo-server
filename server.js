const express = require('express');
const cors = require('cors');
const multer = require('multer');
const fs = require('fs');
const { execFile } = require('child_process');

const app = express();
const PORT = process.env.PORT || 3000;
const upload = multer({ dest: '/tmp/klinvo-uploads' });

app.use(cors());
app.use(express.json());

app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'klinvo-server' });
});

app.post('/api/download', async (req, res) => {
  const { url } = req.body || {};
  if (!url || typeof url !== 'string') {
    return res.status(400).json({ error: 'Missing media URL' });
  }

  const outPath = `/tmp/klinvo-${Date.now()}.mp4`;
  execFile('ffmpeg', ['-y', '-i', url, '-c', 'copy', outPath], (err) => {
    if (err || !fs.existsSync(outPath) || fs.statSync(outPath).size === 0) {
      if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
      return res.status(502).json({ error: 'Failed to download valid media' });
    }
    res.download(outPath, 'klinvo-media.mp4', () => {
      if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
    });
  });
});

app.post('/api/clean', upload.single('file'), (req, res) => {
  if (!req.file || !fs.existsSync(req.file.path) || fs.statSync(req.file.path).size === 0) {
    if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
    return res.status(400).json({ error: 'Uploaded file is missing or empty' });
  }

  const inputPath = req.file.path;
  const outputPath = `${inputPath}-clean.mp4`;

  execFile('ffmpeg', ['-y', '-i', inputPath, '-map_metadata', '-1', '-c', 'copy', outputPath], (err) => {
    if (fs.existsSync(inputPath)) fs.unlinkSync(inputPath);
    if (err || !fs.existsSync(outputPath) || fs.statSync(outputPath).size === 0) {
      if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);
      return res.status(500).json({ error: 'Failed to process valid media file' });
    }
    res.download(outputPath, 'klinvo-clean.mp4', () => {
      if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);
    });
  });
});

app.listen(PORT, () => {
  console.log(`Klinvo server listening on port ${PORT}`);
});
