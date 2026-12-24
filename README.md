<div align="center">
  <img src="build/icon.svg" alt="FramePort app icon" width="104" height="104">
  <h1>FramePort</h1>
  <p><strong>ดาวน์โหลดวิดีโอและแปลงไฟล์ให้ง่าย พร้อมใช้งานบน Windows และ Mac</strong></p>
  <p>
    <a href="https://CandyCoreProj.github.io/FramePort/">เว็บไซต์และดาวน์โหลด</a>
    · <a href="https://github.com/CandyCoreProj/FramePort/releases">รุ่นล่าสุด</a>
    · <a href="https://github.com/CandyCoreProj/FramePort/issues">แจ้งปัญหา</a>
  </p>
</div>

FramePort เป็นโปรแกรม Windows และ macOS สำหรับดาวน์โหลดวิดีโอหรือเสียงจากลิงก์ แล้วบันทึกเป็นไฟล์ที่พร้อมใช้งานต่อ เลือกคุณภาพ เลือกโฟลเดอร์ และแปลงวิดีโอด้วย CPU หรือ GPU ได้จากหน้าจอเดียว

## บิลด์ Rust (Windows และ macOS)

FramePort รุ่น 2.0.0 ใช้ Tauri v2 + Rust (WebView2 บน Windows และ WKWebView บน macOS) หน้าต่างเปิดตามพื้นที่ใช้งานของจอ และประวัติดาวน์โหลดใช้โฟลเดอร์ข้อมูลเดิมร่วมกับรุ่นก่อน (`%APPDATA%\FramePort` บน Windows และ `~/Library/Application Support/FramePort` บน macOS)

```powershell
npm ci
npm start
npm run dist      # Windows (NSIS Setup + frameport.exe)
npm run dist:mac  # macOS (.dmg) — รันบนเครื่อง Mac หรือ GitHub Actions
```

การบิลด์บน Windows ต้องมี Rust (MSVC) และ Visual Studio C++ Build Tools ตัวติดตั้งอยู่ใน `src-tauri/target/release/bundle/nsis` และไฟล์พกพาอยู่ที่ `src-tauri/target/release/frameport.exe` บนเครื่องที่มี WebView2

yt-dlp และ FFmpeg ติดตั้งเมื่อจำเป็น บิลด์ Windows x64 แนบ QuickJS-NG สำหรับ YouTube บนเครื่องที่ยังไม่ได้ติดตั้ง Node.js หรือ Deno

## มีอะไรใหม่ใน 2.0.0

- เขียนแบ็กเอนด์ใหม่ด้วย **Rust + Tauri v2** ขนาดไฟล์เล็กลงมาก เปิดโปรแกรมเร็วขึ้น และใช้หน่วยความจำน้อยลงกว่าเดิม
- หน้าจอเวิร์กสเปซใหม่ 2 ช่อง พร้อมประวัติการดาวน์โหลดแบบค้นหา/กรองได้ มุมมองรายการและกริด ธีมสว่าง/มืด และภาษาไทย/อังกฤษ
- รองรับดาวน์โหลดวิดีโอ (สูงสุด 8K, H.264 / H.265 / ProRes 422 MOV / ต้นฉบับ), เสียง (MP3 / M4A / FLAC / WAV) และข้อความคำบรรยาย/ถอดเสียง (รองรับ Whisper ในเครื่อง)
- คิวการดาวน์โหลดพร้อมกัน 1–3 งาน ยกเลิกรายงานหรือทั้งชุดได้ ตัดช่วงเวลา (Timeline) แสดง Heatmap ช่วงที่ดูบ่อย และรองรับลิงก์เพลง Spotify รวมถึงค้นหาเวอร์ชัน Instrumental
- มีไฟล์สำหรับ Windows x64, Mac ชิป Apple (arm64) และ Mac Intel (x64) ใน [Release 2.0.0](https://github.com/CandyCoreProj/FramePort/releases/tag/v2.0.0)

## ดาวน์โหลดและติดตั้ง

ไปที่ [เว็บไซต์ FramePort](https://CandyCoreProj.github.io/FramePort/) หรือ [หน้า Releases](https://github.com/CandyCoreProj/FramePort/releases) แล้วเลือกไฟล์ที่ต้องการ:

- **[Setup](https://github.com/CandyCoreProj/FramePort/releases/latest/download/FramePort-Setup.exe)**: ติดตั้งลงเครื่องและสร้างทางลัด
- **[Portable](https://github.com/CandyCoreProj/FramePort/releases/latest/download/FramePort.exe)**: เปิดโปรแกรมจากไฟล์โดยไม่ต้องติดตั้ง

รองรับ Windows x64 ทั้งสองแบบ ในการเปิดใช้งานครั้งแรก โปรแกรมต้องเชื่อมต่ออินเทอร์เน็ตเพื่อติดตั้งเครื่องมือที่จำเป็น:

- yt-dlp สำหรับดาวน์โหลด (ประมาณ 18 MB)
- FFmpeg สำหรับแปลงวิดีโอและเสียง (ประมาณ 150 MB)

FramePort ดาวน์โหลดเครื่องมือเหล่านี้เมื่อจำเป็น แทนการรวมไว้ในตัวติดตั้งหลัก

### Windows ด้วยคำสั่งเดียว

ถ้าไม่อยากเจอหน้า SmartScreen "Windows protected your PC" ที่ต้องกด More info → Run anyway ให้คลิกขวาที่ปุ่ม Start เลือก **Terminal** (หรือ PowerShell) วางคำสั่งนี้แล้วกด Enter:

```powershell
irm https://raw.githubusercontent.com/CandyCoreProj/FramePort/main/install-windows.ps1 | iex
```

คำสั่งนี้ดาวน์โหลดตัวติดตั้งรุ่นล่าสุด ติดตั้งให้เฉพาะผู้ใช้นี้โดยไม่ต้องขอสิทธิ์ admin แล้วเปิดโปรแกรมให้ทันที รันคำสั่งเดิมอีกครั้งเพื่ออัปเดต

### macOS

รองรับ macOS 12 ขึ้นไป วิธีที่ง่ายที่สุดคือเปิด **Terminal** (กด ⌘ Space แล้วพิมพ์ Terminal) วางคำสั่งนี้แล้วกด Enter:

```bash
curl -fsSL https://raw.githubusercontent.com/CandyCoreProj/FramePort/main/install-mac.sh | bash
```

คำสั่งนี้เลือกไฟล์ให้ตรงกับชิปของเครื่อง ติดตั้ง FramePort ลงใน Applications แล้วเปิดโปรแกรมให้ทันที โดยไม่ต้องไปกด Open Anyway ใน System Settings เมื่อมีรุ่นใหม่ รันคำสั่งเดิมอีกครั้งเพื่ออัปเดต

หรือดาวน์โหลดเอง: [Mac ชิป Apple (M1 ขึ้นไป)](https://github.com/CandyCoreProj/FramePort/releases/latest/download/FramePort-mac-arm64.dmg) หรือ [Mac Intel](https://github.com/CandyCoreProj/FramePort/releases/latest/download/FramePort-mac-x64.dmg) แล้วลาก FramePort ไปไว้ใน Applications ตัวโปรแกรมยังไม่ได้เซ็นด้วยใบรับรอง Apple Developer ครั้งแรกที่เปิด macOS จะบล็อกไว้ ให้ไปที่ **System Settings → Privacy & Security** แล้วกด **Open Anyway**

บน macOS โปรแกรมจะแจ้งเมื่อมีรุ่นใหม่และเปิดหน้า Releases ให้ เพราะอัปเดตอัตโนมัติไม่ได้

## ความสามารถ

- ดาวน์โหลดวิดีโอเป็น MP4 หรือเลือกดาวน์โหลดเฉพาะเสียงเป็น MP3, FLAC หรือ WAV
- เลือกความละเอียด Best, 4K, 2K, 1080p, 720p หรือ 480p ตามไฟล์ต้นทาง
- เลือก H.264 หรือ H.265 เพื่อแปลงวิดีโอด้วยค่าคุณภาพสูง หรือเลือก “ต้นฉบับ” เพื่อเก็บภาพโดยไม่เข้ารหัสใหม่
- เลือกการเข้ารหัสอัตโนมัติ, CPU x264 หรือโหมด CPU ถอดรหัสร่วมกับ GPU เข้ารหัส
- รองรับ NVIDIA NVENC/CUDA, Intel Quick Sync และ AMD AMF เมื่ออุปกรณ์และไดรเวอร์รองรับ
- สลับใช้ CPU ได้เมื่อ GPU encoder ใช้ไม่ได้
- ดาวน์โหลดทั้งเพลย์ลิสต์ได้เมื่อเลือกตัวเลือกนี้
- ใช้ชื่อคลิปเป็นชื่อไฟล์ หากมีชื่อเดิมอยู่แล้วจะเพิ่มเลขท้ายชื่อ เช่น `ชื่อคลิป 2.mp4`, `ชื่อคลิป 3.mp4` ในโฟลเดอร์เดิม
- ใช้งานหน้าจอได้ทั้งภาษาไทยและภาษาอังกฤษ พร้อมธีมสว่างและมืด
- ตั้งภาษาเริ่มต้นตามประเทศของ IP เป็นไทยหรืออังกฤษ และจำภาษาที่ผู้ใช้เลือกเอง

การรองรับวิดีโอขึ้นอยู่กับเว็บไซต์และ yt-dlp รุ่นที่ใช้งาน ความเร็วการแปลงด้วย GPU ขึ้นอยู่กับฮาร์ดแวร์ ไดรเวอร์ และรูปแบบวิดีโอต้นทาง

## วิธีใช้งาน

1. เปิด FramePort แล้ววางลิงก์วิดีโอ
2. เลือกวิดีโอหรือเสียง คุณภาพ และตำแหน่งบันทึก
3. ถ้าต้องการแปลงวิดีโอ ให้เลือกโหมด CPU/GPU ที่ต้องการ
4. กดดาวน์โหลดและติดตามความคืบหน้าในโปรแกรม

ไฟล์จะบันทึกในโฟลเดอร์ Downloads เป็นค่าเริ่มต้น และเปลี่ยนโฟลเดอร์ได้จากหน้าหลัก

### เมื่อ YouTube ขอให้ยืนยันว่าไม่ใช่บอท

โปรแกรมจะลองดาวน์โหลดใหม่โดยไม่ต้องเข้าสู่ระบบให้ก่อน ถ้ายังไม่ผ่าน กด **เข้าสู่ระบบ YouTube** บนข้อความแจ้งข้อผิดพลาด แล้วเข้าสู่ระบบในหน้าต่างที่เปิดขึ้น โปรแกรมจะบันทึกคุกกี้ไว้ในเครื่องและลองดาวน์โหลดอีกครั้งให้อัตโนมัติ

เมื่อต้องการลบคุกกี้ที่ใช้ดาวน์โหลด กด **ออกจากระบบ YouTube** ที่ด้านบนของโปรแกรม การดาวน์โหลดโดยไม่เข้าสู่ระบบอาจยังใช้ไม่ได้บนบางเครือข่าย ขึ้นอยู่กับการตรวจสอบของ YouTube

## สร้างโปรแกรมจากซอร์สโค้ด

ต้องติดตั้ง Node.js ก่อน จากนั้นเปิด PowerShell ในโฟลเดอร์โปรเจกต์:

```powershell
npm install
npm start
```

สร้างตัวติดตั้ง Windows x64 และรุ่น Portable:

```powershell
npm run dist
```

สร้าง `.dmg` สำหรับ macOS ต้องรันบนเครื่อง Mac ด้วย `npm run dist:mac` หรือสั่ง workflow **Build macOS** ใน GitHub Actions (ทำงานเองเมื่อ push tag `v*`) แล้วดาวน์โหลดไฟล์จาก Artifacts

ไฟล์ที่สร้างจะอยู่ใน `dist/` โฟลเดอร์นี้ถูกละเว้นโดย Git เพื่อไม่เก็บตัวติดตั้งขนาดใหญ่ไว้ในประวัติซอร์สโค้ด

ตรวจภาษา อัปเดต ชื่อไฟล์ และการเปิดหน้าจอได้ด้วย `npm run test:language`, `npm run test:updater`, `npm run test:download-path` และ `npm run test:startup`

บน Windows ใช้ `npm run test:download-quality` เพื่อตรวจการแปลงวิดีโอและเสียง หรือ `npm run test:youtube-pot` เพื่อทดสอบดาวน์โหลด YouTube จริงผ่าน PO Token ทั้งสองคำสั่งต้องมีเครื่องมือของ FramePort ติดตั้งในเครื่องแล้ว ส่วนเทสต์ YouTube ต้องเชื่อมต่ออินเทอร์เน็ตและใช้เซสชันผู้เยี่ยมชมแยกจากบัญชีของผู้ใช้ เปลี่ยนคลิปทดสอบได้ด้วยตัวแปร `FRAMEPORT_TEST_YOUTUBE_URL`

## โครงสร้างโปรเจกต์

| ไฟล์/โฟลเดอร์ | หน้าที่ |
| --- | --- |
| `main.js` | Electron main process, ดาวน์โหลดไฟล์ และเรียก FFmpeg |
| `youtube-pot.js` | สร้าง PO Token และคุกกี้สำหรับดาวน์โหลด YouTube |
| `vendor/`, `THIRD_PARTY_NOTICES.md` | ปลั๊กอินที่แนบมากับแอปและข้อความไลเซนส์ |
| `preload.js` | สะพาน API ระหว่างหน้าจอกับ main process |
| `index.html`, `renderer.js` | หน้าจอโปรแกรมและการโต้ตอบ |
| `docs/language.js` | ตรวจประเทศจาก IP และเลือกภาษาเริ่มต้น |
| `test-language.js` | ตรวจการเลือกภาษาตามประเทศและ fallback |
| `build/` | ไอคอนโปรแกรมและสคริปต์สร้างไอคอน |
| `docs/` | เว็บไซต์แนะนำและดาวน์โหลด FramePort |
| `.github/workflows/pages.yml` | เผยแพร่เว็บไซต์ด้วย GitHub Pages |
| `.github/workflows/build-mac.yml` | สร้างตัวติดตั้ง macOS บน GitHub Actions |
| `install-mac.sh` | ติดตั้งหรืออัปเดต macOS ด้วยคำสั่งเดียว |
| `install-windows.ps1` | ติดตั้งหรืออัปเดต Windows ด้วยคำสั่งเดียว |
| `.github/workflows/build-windows.yml` | สร้างและเซ็นตัวติดตั้ง Windows บน GitHub Actions ผ่าน SignPath |
| `.signpath/` | ค่าตั้ง artifact configuration ของ SignPath (ใส่ในเว็บ SignPath) |

## Code signing policy

ไฟล์ Windows (Setup และ Portable) เซ็นด้วย code signing certificate เพื่อให้ Windows ไม่ขึ้นหน้าเตือน SmartScreen
Free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/)

- ไฟล์ที่เซ็นทุกไฟล์สร้างจากซอร์สโค้ดใน repo นี้บน GitHub Actions ([build-windows.yml](.github/workflows/build-windows.yml)) ไม่ได้สร้างในเครื่องของผู้พัฒนา
- Committers และ reviewers: [สมาชิก CandyCoreProj](https://github.com/orgs/CandyCoreProj/people)
- Approvers: owner ของ [CandyCoreProj](https://github.com/CandyCoreProj) ต้องกดอนุมัติทุกครั้งก่อนเซ็น

### Privacy policy

FramePort ไม่มีระบบเก็บสถิติ ไม่ส่งข้อมูลการใช้งานหรือรายชื่อไฟล์ของคุณไปที่ไหน โปรแกรมเชื่อมต่อเครือข่ายเฉพาะกรณีต่อไปนี้:

- ดาวน์โหลดจากลิงก์ที่คุณวาง โดยส่งคำขอไปยังเว็บไซต์ของลิงก์นั้นผ่าน yt-dlp
- YouTube: สร้าง PO Token ผ่านเซิร์ฟเวอร์ของ Google และถ้าคุณกดเข้าสู่ระบบ YouTube ในแอป คุกกี้จะเก็บไว้ในเครื่องเท่านั้น
- ติดตั้งและอัปเดต yt-dlp และ FFmpeg จาก GitHub (และ ffmpeg.martin-riedl.de บน Mac)
- ตรวจรุ่นใหม่ของ FramePort จาก GitHub Releases เป็นระยะ
- ตรวจประเทศจาก IP ผ่าน [ipwho.is](https://ipwhois.io/) เพื่อเลือกภาษาเริ่มต้น (ดูหมายเหตุด้านล่าง)

บริการเหล่านี้อยู่ภายใต้นโยบายความเป็นส่วนตัวของผู้ให้บริการแต่ละราย

## หมายเหตุ

FramePort ใช้ [yt-dlp](https://github.com/yt-dlp/yt-dlp) และ [FFmpeg](https://ffmpeg.org/) ซึ่งดาวน์โหลดเมื่อติดตั้งเครื่องมือครั้งแรก โปรดปฏิบัติตามข้อกำหนดของเว็บไซต์และดาวน์โหลดเฉพาะเนื้อหาที่คุณมีสิทธิ์ใช้งาน

แอปรวมปลั๊กอิน [bgutil-ytdlp-pot-provider](https://github.com/Brainicism/bgutil-ytdlp-pot-provider) โดยไม่แก้ไข ภายใต้ไลเซนส์ GPL-3.0 และใช้โค้ดบางส่วนจาก bgutils-js ภายใต้ไลเซนส์ MIT ดูรายละเอียดใน [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)

ผู้พัฒนาไม่มีส่วนรับผิดชอบต่อการนำซอฟต์แวร์นี้ไปใช้ในทางที่ผิดกฎหมายหรือละเมิดลิขสิทธิ์ การใช้งานทั้งหมดถือเป็นความรับผิดชอบและดุลยพินิจของผู้ใช้แต่เพียงผู้เดียว

ภาษาเริ่มต้นตรวจ country code ของ IP โดยประมาณผ่าน [ipwho.is](https://ipwhois.io/) และแคชรหัสประเทศไว้ในเครื่อง 24 ชั่วโมง บริการจะได้รับ public IP เพื่อระบุประเทศเท่านั้น ไม่ขอตำแหน่ง GPS หากตรวจไม่ได้จะใช้ภาษาอุปกรณ์หรือเขตเวลาแทน ผู้ใช้ยังเปลี่ยนภาษาเองได้

---

## English

FramePort is a Windows and macOS desktop app for downloading video or audio from a link and saving a file that is ready to use. Choose the quality, output folder, and CPU or GPU conversion mode from one simple screen.

### What's new in 1.0.9

- Support pasting multiple video links at once and downloading them all in a single batch.
- Auto-expanding multi-line link input with link counter badge and automatic deduplication.
- Sequential progress reporting with item counts and video titles during download and conversion.
- Resilient error handling: if some links fail, successfully downloaded clips are preserved and saved.
- Download Windows x64, Apple silicon, and Intel Mac builds from [Release 1.0.9](https://github.com/CandyCoreProj/FramePort/releases/tag/v1.0.9).

### Download

Get FramePort from the [website](https://CandyCoreProj.github.io/FramePort/) or the [GitHub Releases page](https://github.com/CandyCoreProj/FramePort/releases):

- **[Setup](https://github.com/CandyCoreProj/FramePort/releases/download/v1.0.9/FramePort-Setup.exe)** installs the app and creates shortcuts.
- **[Portable](https://github.com/CandyCoreProj/FramePort/releases/download/v1.0.9/FramePort.exe)** runs directly from the downloaded file without installation.

Both releases support Windows x64. On first launch, an internet connection is needed to install the required tools:

- yt-dlp for downloading (about 18 MB)
- FFmpeg for video and audio conversion (about 150 MB)

These tools are downloaded when needed instead of being bundled into the main installer.

#### Windows with one command

To skip the SmartScreen "Windows protected your PC" screen (More info → Run anyway), right-click the Start button, choose **Terminal** (or PowerShell), paste this command, and press Enter:

```powershell
irm https://raw.githubusercontent.com/CandyCoreProj/FramePort/main/install-windows.ps1 | iex
```

It downloads the latest installer, installs FramePort for the current user without admin rights, and opens it. Run the same command again to update.

#### macOS

Requires macOS 12 or later. The easiest way is to open **Terminal** (press ⌘ Space and type Terminal), paste this command, and press Enter:

```bash
curl -fsSL https://raw.githubusercontent.com/CandyCoreProj/FramePort/main/install-mac.sh | bash
```

It picks the right file for your chip, installs FramePort into Applications, and opens it, with no trip to System Settings for **Open Anyway**. Run the same command again to update.

Or download it yourself: [Apple silicon (M1 or later)](https://github.com/CandyCoreProj/FramePort/releases/download/v1.0.9/FramePort-mac-arm64.dmg) or [Intel Mac](https://github.com/CandyCoreProj/FramePort/releases/download/v1.0.9/FramePort-mac-x64.dmg), then drag FramePort into Applications. The app is not signed with an Apple Developer certificate, so macOS blocks the first launch: open **System Settings → Privacy & Security** and choose **Open Anyway**.

On macOS, FramePort tells you when a new version is out and opens the Releases page; it cannot install updates automatically.

### Features

- Download video as MP4 or audio as MP3, FLAC, or WAV.
- Choose Best, 4K, 2K, 1080p, 720p, or 480p when available from the source.
- Convert to high-quality H.264 or H.265, or choose Original to keep the video without re-encoding.
- Choose automatic encoding, CPU x264, or CPU decoding with GPU encoding.
- Use NVIDIA NVENC/CUDA, Intel Quick Sync, or AMD AMF when supported by the device and drivers.
- Fall back to CPU encoding when a GPU encoder is unavailable.
- Download an entire playlist when enabled.
- Keep the clip title as the filename; duplicates become `Clip 2.mp4`, `Clip 3.mp4` in the same folder.
- Use the app in Thai or English, with light and dark themes.
- Default to Thai or English based on the IP country, and remember a language chosen manually.

Website support depends on the site and the installed yt-dlp version. GPU conversion speed depends on your hardware, drivers, and source video format.

### Use the app

1. Open FramePort and paste a video link.
2. Choose video or audio, quality, and a save folder.
3. Select a CPU/GPU mode if you want to convert video.
4. Start the download and follow its progress in the app.

Files are saved in your Downloads folder by default. You can change the folder from the main screen.

#### When YouTube asks you to confirm you are not a bot

FramePort first retries without signing in. If that fails, click **Sign in to YouTube** on the error message and sign in through the window that opens. The app saves the cookies locally and retries the download automatically.

Click **Sign out of YouTube** at the top of the app to remove the download cookies. Some networks may still require sign-in, depending on YouTube's checks.

### Build from source

Install Node.js, then run these commands from the project directory:

```powershell
npm install
npm start
```

Build the Windows x64 installer and portable app:

```powershell
npm run dist
```

Building the macOS `.dmg` must run on a Mac: use `npm run dist:mac`, or run the **Build macOS** GitHub Actions workflow (it also runs when a `v*` tag is pushed) and download the files from its artifacts.

The generated files are saved to `dist/`. This folder is ignored by Git so large installers stay out of the source history.

Run the focused checks with `npm run test:language`, `npm run test:updater`, `npm run test:download-path`, and `npm run test:startup`.

On Windows, `npm run test:download-quality` checks video and audio conversion, and `npm run test:youtube-pot` checks a live YouTube download with PO Tokens. Both need locally installed FramePort tools. The YouTube check also needs internet access and uses an isolated guest session. Set `FRAMEPORT_TEST_YOUTUBE_URL` to test another video you have permission to download.

### Project structure

| File/folder | Purpose |
| --- | --- |
| `main.js` | Electron main process, file downloads, and FFmpeg conversion |
| `youtube-pot.js` | YouTube PO Token generation and cookie export |
| `vendor/`, `THIRD_PARTY_NOTICES.md` | Bundled plugin and license notices |
| `preload.js` | API bridge between the app UI and main process |
| `index.html`, `renderer.js` | App interface and interactions |
| `docs/language.js` | IP country lookup and default language selection |
| `test-language.js` | Checks country-based language selection and fallback behavior |
| `build/` | App icon and icon generation script |
| `docs/` | FramePort product and download website |
| `.github/workflows/pages.yml` | GitHub Pages publishing workflow |
| `.github/workflows/build-mac.yml` | Build macOS installers in GitHub Actions |
| `install-mac.sh` | Install or update macOS with one command |
| `install-windows.ps1` | Install or update Windows with one command |
| `.github/workflows/build-windows.yml` | Build and sign Windows installers in GitHub Actions via SignPath |
| `.signpath/` | SignPath artifact configurations (entered on the SignPath website) |

### Code signing policy

Windows files (Setup and Portable) are code signed so Windows does not show the SmartScreen warning.
Free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/)

- Every signed file is built from the source in this repository on GitHub Actions ([build-windows.yml](.github/workflows/build-windows.yml)), never on a developer's machine.
- Committers and reviewers: [members of CandyCoreProj](https://github.com/orgs/CandyCoreProj/people)
- Approvers: owners of [CandyCoreProj](https://github.com/CandyCoreProj), who approve every signing request manually

#### Privacy policy

FramePort has no analytics and does not send your usage data or file names anywhere. It connects to the network only for:

- Downloading from links you paste, by sending requests to that website through yt-dlp
- YouTube: generating PO Tokens through Google's servers, and, if you sign in to YouTube in the app, cookies that stay on your computer
- Installing and updating yt-dlp and FFmpeg from GitHub (and ffmpeg.martin-riedl.de on Mac)
- Checking GitHub Releases periodically for new FramePort versions
- Looking up the country of your IP through [ipwho.is](https://ipwhois.io/) to choose the default language (see the note below)

These services are covered by their own providers' privacy policies.

### Note

FramePort uses [yt-dlp](https://github.com/yt-dlp/yt-dlp) and [FFmpeg](https://ffmpeg.org/), which are downloaded when the tools are first installed. Follow the relevant website terms and only download content you have permission to use.

FramePort bundles the unmodified [bgutil-ytdlp-pot-provider](https://github.com/Brainicism/bgutil-ytdlp-pot-provider) plugin under GPL-3.0 and adapts parts of bgutils-js under MIT. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

The developer is not responsible for any misuse, illegal actions, or copyright infringement committed by the user. All use of this software is at your own discretion.

The default language checks the estimated IP country code through [ipwho.is](https://ipwhois.io/) and caches the country code locally for 24 hours. The service receives the public IP to identify the country; FramePort does not request GPS location. If the lookup fails, the app uses the device language or timezone. Users can still choose a language manually.
