const express = require('express');
const multer = require('multer');
const sharp = require('sharp');
const path = require('path');
const fs = require('fs');
const { exec } = require('child_process');
const ffmpegPath = require('ffmpeg-static');
const cors = require('cors');

const app = express();
const PORT = 3000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/output', express.static(path.join(__dirname, 'output')));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Setup upload
const storage = multer.diskStorage({
  destination: 'uploads/',
  filename: (req, file, cb) => {
    const uniqueName = Date.now() + '-' + Math.round(Math.random() * 1E9) + path.extname(file.originalname);
    cb(null, uniqueName);
  },
});
const upload = multer({ 
  storage,
  limits: {
    fileSize: 10 * 1024 * 1024 // 10MB limit
  },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('Only image files are allowed!'), false);
    }
  }
});

// Routes
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.get('/api/videos', (req, res) => {
  try {
    const outputDir = path.join(__dirname, 'output');
    if (!fs.existsSync(outputDir)) {
      return res.json({ videos: [] });
    }
    
    const files = fs.readdirSync(outputDir);
    const videos = files
      .filter(file => file.endsWith('.mp4'))
      .map(file => ({
        name: file,
        path: `/output/${file}`,
        createdAt: fs.statSync(path.join(outputDir, file)).mtime
      }))
      .sort((a, b) => b.createdAt - a.createdAt);
    
    res.json({ videos });
  } catch (error) {
    console.error('Error fetching videos:', error);
    res.status(500).json({ error: 'Failed to fetch videos' });
  }
});

app.post('/api/upload', upload.single('image'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No image file provided' });
    }

    const userImg = req.file.path;
    const template = path.join(__dirname, 'assets', 'template.jpg');
    const outputDir = path.join(__dirname, 'output');

    if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir);

    // Generate unique output filename
    const timestamp = Date.now();
    const outputVideo = path.join(outputDir, `video-${timestamp}.mp4`);

    // 1. Overlay user image on template.jpg
    const frame1 = path.join(outputDir, `frame1-${timestamp}.jpg`);
    
    // Resize user image to fit on template (assuming template is 1920x1080)
    const resizedUserImg = path.join(outputDir, `resized-user-${timestamp}.jpg`);
    await sharp(userImg)
      .resize(400, 400, { fit: 'cover', position: 'center' })
      .toFile(resizedUserImg);
    
    await sharp(template)
      .composite([{ input: resizedUserImg, top: 380, left: 60 }])
      .toFile(frame1);

    // 2. Copy remaining frames
    const additionalFrames = ['Freestyle.jpg', 'Battery.jpg', '4k.jpg', 'Display.jpg'];
    const allFrames = [frame1];

    additionalFrames.forEach((file, i) => {
      const src = path.join(__dirname, 'assets', file);
      const dest = path.join(outputDir, `frame${i + 2}-${timestamp}.jpg`);
      fs.copyFileSync(src, dest);
      allFrames.push(dest);
    });

    // 3. Create ffmpeg input file list
    const fileListPath = path.join(outputDir, `images-${timestamp}.txt`);
    const fileListContent =
      allFrames.map(f => `file '${f.replace(/\\/g, '/')}'\nduration 2`).join('\n') +
      `\nfile '${allFrames[allFrames.length - 1].replace(/\\/g, '/')}'`;

    fs.writeFileSync(fileListPath, fileListContent);

    // 4. Create video from image sequence
    const tempVideo = path.join(outputDir, `temp-${timestamp}.mp4`);
    const createVideoCmd = `"${ffmpegPath}" -f concat -safe 0 -i "${fileListPath}" -vsync vfr -pix_fmt yuv420p "${tempVideo}"`;

    exec(createVideoCmd, (err, stdout, stderr) => {
      if (err) {
        console.error('FFmpeg error:', stderr);
        return res.status(500).json({ error: 'Error creating video.' });
      }

      // 5. Add audio
      const audio = path.join(__dirname, 'assets', 'audio1.mp3');
      const addAudioCmd = `"${ffmpegPath}" -i "${tempVideo}" -i "${audio}" -shortest -c:v copy -c:a aac "${outputVideo}"`;

      exec(addAudioCmd, (err2, stdout2, stderr2) => {
        if (err2) {
          console.error('Audio merge error:', stderr2);
          return res.status(500).json({ error: 'Error adding audio.' });
        }

        // 6. Append closing video
        const closingVideo = path.join(__dirname, 'assets', 'closing_1.mp4');
        const concatListPath = path.join(outputDir, `concat-${timestamp}.txt`);
        const finalWithClose = path.join(outputDir, `final-${timestamp}.mp4`);

        fs.writeFileSync(
          concatListPath,
          `file '${outputVideo.replace(/\\/g, '/')}'\nfile '${closingVideo.replace(/\\/g, '/')}'`
        );

        const concatCmd = `"${ffmpegPath}" -f concat -safe 0 -i "${concatListPath}" -c copy "${finalWithClose}"`;

        exec(concatCmd, (err3, stdout3, stderr3) => {
          if (err3) {
            console.error('Concat error:', stderr3);
            return res.status(500).json({ error: 'Error appending closing video.' });
          }

          // Clean up temporary files
          try {
            fs.unlinkSync(tempVideo);
            fs.unlinkSync(fileListPath);
            fs.unlinkSync(concatListPath);
            fs.unlinkSync(resizedUserImg);
            allFrames.forEach(frame => {
              if (fs.existsSync(frame)) fs.unlinkSync(frame);
            });
          } catch (cleanupErr) {
            console.error('Cleanup error:', cleanupErr);
          }

          const videoName = `final-${timestamp}.mp4`;
          res.json({ 
            success: true,
            message: 'Video created successfully!', 
            video: {
              name: videoName,
              path: `/output/${videoName}`,
              createdAt: new Date()
            }
          });
        });
      });
    });
  } catch (err) {
    console.error('Unexpected error:', err);
    res.status(500).json({ error: 'Internal server error.' });
  }
});

// Error handling middleware
app.use((error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'File too large. Maximum size is 10MB.' });
    }
  }
  console.error('Error:', error);
  res.status(500).json({ error: 'Something went wrong!' });
});

app.listen(PORT, () => {
  console.log(`🚀 Server running at http://localhost:${PORT}`);
});
