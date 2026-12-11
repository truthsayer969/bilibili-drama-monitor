# Bilibili Mainland 24/7 Monitor (GitHub Actions)

Monitors **Bilibili Mainland (`bilibili.com`)** every 10 minutes for:
- **Donghua** (`国创`, `season_type=4`, Chinese anime only)
- **Dramas & Mini Dramas** (`电视剧`, `season_type=5`)
- **Movies** (`电影`, `season_type=2`)

Automatically pauses while your Windows Desktop App is running (via `drama-monitor.truthsayer969.workers.dev/status`) and resumes when your PC is off.

## 3-Step Setup (Free & Unlimited)

1. **Create a new Public GitHub repository** (e.g. `bilibili-drama-monitor`).
   - *Important:* Make it **Public** so GitHub Actions minutes are 100% free and unlimited (your Telegram Bot Token is stored encrypted in GitHub Secrets, never in code).
2. **Add 2 Repository Secrets** in **Settings → Secrets and variables → Actions → New repository secret**:
   - `TELEGRAM_BOT_TOKEN` — your `@my_drama_watcher_bot` token
   - `TELEGRAM_CHAT_ID` — `-1005670574971` (`Drama & Donghua Alerts`)
3. **Push this folder to GitHub** and click **Actions → Bilibili Drama & Donghua Monitor → Run workflow** to test immediately:
   ```powershell
   cd "C:\Users\ANB\Documents\deepseek-harness\default-workspace\drama_monitor\github_bilibili_monitor"
   git init
   git add .
   git commit -m "Initial Bilibili GitHub Actions monitor"
   git branch -M main
   git remote add origin https://github.com/YOUR_USERNAME/bilibili-drama-monitor.git
   git push -u origin main
   ```
