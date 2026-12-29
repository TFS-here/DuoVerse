# Render deploy

## File রাখবে
Repo root-এ `deploy/render/` folder-এ: `Dockerfile`, `Caddyfile`, `start.sh`, `env.example`।
Root-এর `.dockerignore`-এ `**/node_modules`, `**/dist`, `**/dist-test`, `**/.env`, `**/.env.*` রাখা হয়েছে।

## Render
1. New -> Web Service -> তোমার repo, Instance type: Free, Region: Singapore
2. Language: Docker, Root Directory: খালি, Dockerfile Path: `deploy/render/Dockerfile`
3. Health Check Path: `/api/v1/health` (`ready` না)
4. Environment: `env.example` দেখে বসাও

## Vercel
- `NEXT_PUBLIC_API_MODE=http`
- `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_SOCKET_URL`: Render-এর address (path-এর format তোমার `.env.example`-এর মতো)
- `NEXT_PUBLIC_LIVEKIT_URL`: LiveKit project URL
- Env বদলানোর পর redeploy করো। App খুলবে সবসময় Render-এর address দিয়ে, `vercel.app` দিয়ে না।

## Supabase
- Data API বন্ধ রাখো
- Beta account-গুলো seed করো

## Deploy-এর পর যাচাই
- [ ] `/api/v1/health/ready` 200 দেয়
- [ ] Login-এ `dv_session`, `dv_csrf` cookie বসে, POST request 403 দেয় না
- [ ] Network tab-এ `/socket.io/` 101 (websocket)
- [ ] `/api/v1/admin/...` 404 দেয়
- [ ] LiveKit webhook `https://<service>.onrender.com/api/v1/voice/webhook` 2xx দেয় (signature verify হয়)
- [ ] দুটো আলাদা network থেকে: rate limit আলাদা client IP ধরছে (Express `trust proxy`)
- [ ] Render Metrics-এ memory 512 MB-এর নিচে
- [ ] ২৪ ঘণ্টা পর Supabase egress (মাসে 5 GB সীমা)
- [ ] Uptime monitor: ১০ মিনিট পরপর `/api/v1/health/ready`

## জানা সীমা
- Redis container-এর ভেতরে: deploy/restart হলে room, queue, pending revocation মুছে যায়।
  Browser voice (M13.6) চালুর আগে এটা আবার বিবেচনা করো: revocation pending অবস্থায় restart দিয়ে test করো।
- কেউ খেলার সময় deploy করো না (Auto-Deploy বন্ধ রাখতে পারো)।

## Test করা হয়েছে / হয়নি
Mock API দিয়ে (Caddy 2.10, Redis 7.0): routing, admin block, no-store, webhook body/header,
websocket, SIGTERM, process crash।
হয়নি: Docker image build, তোমার আসল code, Prisma migration, Render, Vercel।
