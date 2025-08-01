const express = require('express');
const multer = require('multer');
const sharp = require('sharp');
const path = require('path');
const fs = require('fs');
const { exec } = require('child_process');
const ffmpegPath = require('ffmpeg-static');

const app = express();
const PORT = 3000;

// Serve output folder statically
app.use('/output', express.static(path.join(__dirname, 'output')));

// Setup upload
const storage = multer.diskStorage({
  destination: 'uploads/',
  filename: (_, file, cb) => cb(null, 'user.jpg'),
});
const upload = multer({ storage });

app.post('/upload', upload.single('image'), async (req, res) => {
  try {
    const userImg = path.join(__dirname, 'uploads', 'user.jpg');
    const template = path.join(__dirname, 'assets', 'template.jpg');
    const outputDir = path.join(__dirname, 'output');

    if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir);

    // 1. Overlay user image on template.jpg
    const frame1 = path.join(outputDir, 'frame1.jpg');
    await sharp(template)
      .composite([{ input: userImg, top: 380, left: 60 }])
      .toFile(frame1);

    // 2. Copy remaining frames
    const additionalFrames = ['Freestyle.jpg', 'Battery.jpg', '4k.jpg', 'Display.jpg'];
    const allFrames = [frame1];

    additionalFrames.forEach((file, i) => {
      const src = path.join(__dirname, 'assets', file);
      const dest = path.join(outputDir, `frame${i + 2}.jpg`);
      fs.copyFileSync(src, dest);
      allFrames.push(dest);
    });

    // 3. Create ffmpeg input file list
    const fileListPath = path.join(outputDir, 'images.txt');
    const fileListContent =
      allFrames.map(f => `file '${f.replace(/\\/g, '/')}'\nduration 2`).join('\n') +
      `\nfile '${allFrames[allFrames.length - 1].replace(/\\/g, '/')}'`;

    fs.writeFileSync(fileListPath, fileListContent);

    // 4. Create video from image sequence
    const tempVideo = path.join(outputDir, 'temp.mp4');
    const createVideoCmd = `"${ffmpegPath}" -f concat -safe 0 -i "${fileListPath}" -vsync vfr -pix_fmt yuv420p "${tempVideo}"`;

    exec(createVideoCmd, (err, stdout, stderr) => {
      if (err) {
        console.error('FFmpeg error:', stderr);
        return res.status(500).send('Error creating video.');
      }

      // 5. Add audio
      const finalVideo = path.join(outputDir, 'final-video.mp4');
      const audio = path.join(__dirname, 'assets', 'audio1.mp3');
      const addAudioCmd = `"${ffmpegPath}" -i "${tempVideo}" -i "${audio}" -shortest -c:v copy -c:a aac "${finalVideo}"`;

      exec(addAudioCmd, (err2, stdout2, stderr2) => {
        if (err2) {
          console.error('Audio merge error:', stderr2);
          return res.status(500).send('Error adding audio.');
        }

        // 6. Append closing video
        const closingVideo = path.join(__dirname, 'assets', 'closing_1.mp4');
        const concatListPath = path.join(outputDir, 'concat.txt');
        const finalWithClose = path.join(outputDir, 'final-with-close.mp4');

        fs.writeFileSync(
          concatListPath,
          `file '${finalVideo.replace(/\\/g, '/')}'\nfile '${closingVideo.replace(/\\/g, '/')}'`
        );

        const concatCmd = `"${ffmpegPath}" -f concat -safe 0 -i "${concatListPath}" -c copy "${finalWithClose}"`;

        exec(concatCmd, (err3, stdout3, stderr3) => {
          if (err3) {
            console.error('Concat error:', stderr3);
            return res.status(500).send('Error appending intro video.');
          }

          res.json({ message: 'Video created!', path: '/output/final-with-close.mp4' });
        });
      });
    });
  } catch (err) {
    console.error('Unexpected error:', err);
    res.status(500).send('Internal server error.');
  }
});

app.listen(PORT, () => {
  console.log(`🚀 Server running at http://localhost:${PORT}`);
});
