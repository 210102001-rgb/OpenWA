# HANDOFF — next session (2026-09-08 → 09)

Context: OpenWA second-instance deployment (`siak`) + a committed-feature bugfix.

## Tugas besok (pending)

1. **Commit + push** dua file fix bug `datetime` → portabel (dipakai instance 2, postgres):
   - `src/modules/otp/entities/otp.entity.ts` (`expiresAt` pakai `dateColumnType()` + `DateTransformer`)
   - `src/database/migrations/1786200000000-CreateOtpTables.ts` (DDL cabang `isPostgres ? 'timestamp'+NOW() : 'datetime'+datetime('now')`)
   - Status: sudah diedit di working tree, tsc bersih, jest OTP 17/17, eslint bersih. Belum di-commit/push.
2. Setelah commit+push: deploy ke instance-2 di VPS (`/var/www/html/OpenWA`) — JANGAN `git pull` mentah (compose/.env di sana sudah diedit custom / nama "siak"). Tarik 2 file saja:
   ```bash
   git fetch origin && git show origin/main:src/modules/otp/entities/otp.entity.ts > src/modules/otp/entities/otp.entity.ts
   git show origin/main:src/database/migrations/1786200000000-CreateOtpTables.ts > src/database/migrations/1786200000000-CreateOtpTables.ts
   docker compose build openwa-api && docker compose up -d openwa-api
   ```
   Lalu cek `http://IP:2787` (port instance siak) + `curl localhost:2787/api/health/ready`.
3. Catatan sekuritas instance-1 & 2 yang belum dikerjakan user: `ENABLE_SWAGGER=false`, ganti `API_MASTER_KEY`/`DATABASE_PASSWORD` random, TLS proxy opsional.

## Aset yang sudah dibuat

- `docker-compose.openwa2.yml` (untracked di root repo) — versi rename untuk instance-2 (project `openwa2`, container `*-2`, volume `openwa2_*`). Instance siak di VPS sebenarnya memakai rename sendiri `*-siak` + port 2787 + MinIO 9002/9003 — menyesuaikan.
- Instance-1 (`~/OpenWA`): port 2785, jalan normal, JANGAN disentuh.

## Status umum

- Belum ada commit/push baru sejak fix ini (working tree: 2 file fix + `docker-compose.openwa2.yml` untracked).
