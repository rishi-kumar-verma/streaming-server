# 🚀 Deploy to Vercel (Step-by-Step Guide)

This guide explains how to deploy the **Streamly** streaming platform using **free tiers** of:

| What | Where | Free Tier |
|------|-------|-----------|
| Frontend (6 apps) | **Vercel** | ✅ Unlimited static deploys |
| Backend (10 services) | **Railway** | ✅ $5/month free credit |
| Database | **MongoDB Atlas** | ✅ 512 MB free forever |
| Cache | **Upstash Redis** | ✅ 10K commands/day free |
| Event streaming | **Upstash Kafka** | ✅ 10K messages/day free |
| Video storage | **Cloudflare R2** | ✅ 10 GB free (S3-compatible) |

**Total cost: $0/month** for hobby/portfolio projects.

---

## 📋 Prerequisites

1. A [GitHub](https://github.com) account (code is pushed here)
2. A [Vercel](https://vercel.com) account (sign in with GitHub)
3. A [Railway](https://railway.app) account (sign in with GitHub)
4. A [MongoDB Atlas](https://www.mongodb.com/cloud/atlas) account
5. An [Upstash](https://upstash.com) account (for Redis + Kafka)
6. Node.js 20+ installed locally

---

## Part 1: Set Up Free Cloud Services (10 minutes)

### 1.1 — MongoDB Atlas (Database)

1. Go to [cloud.mongodb.com](https://cloud.mongodb.com) → Create free cluster
2. Choose **M0 Free Tier** (512 MB, shared)
3. Create a database user: username `streamly`, strong password
4. Network Access → Add `0.0.0.0/0` (allow from anywhere for Railway)
5. Copy the connection string:
   ```
   mongodb+srv://streamly:<password>@cluster0.xxxxx.mongodb.net/streamly?retryWrites=true&w=majority
   ```

### 1.2 — Upstash Redis (Cache)

1. Go to [console.upstash.com](https://console.upstash.com) → Create Database
2. Name: `streamly-cache`, Region: closest to you
3. Copy the **REST URL** and **Token**, OR the `redis://` connection string:
   ```
   redis://default:xxxxx@us1-xxxxx.upstash.io:6379
   ```

### 1.3 — Upstash Kafka (Event Streaming)

1. Go to [console.upstash.com/kafka](https://console.upstash.com/kafka) → Create Cluster
2. Name: `streamly-events`, Region: same as Redis
3. Copy these values:
   ```
   KAFKA_BROKERS=xxxxx.upstash.io:9092
   KAFKA_USERNAME=xxxxx
   KAFKA_PASSWORD=xxxxx
   ```
4. Create topics (in Upstash console → Topics → Create):
   - `video.uploaded`
   - `video.transcoded`
   - `video.published`
   - `video.deleted`
   - `comment.created`
   - `video.liked`
   - `user.subscribed`
   - `notification.dispatch`
   - `platform.dlq`

### 1.4 — Cloudflare R2 or AWS S3 (Video Storage)

**Option A: Cloudflare R2 (recommended, 10 GB free)**
1. [dash.cloudflare.com](https://dash.cloudflare.com) → R2 → Create bucket → `streamly-media`
2. Create API token with R2 read/write access
3. Note: R2 is S3-compatible, so our code works with it!
   ```
   S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
   S3_BUCKET=streamly-media
   AWS_ACCESS_KEY_ID=<r2-access-key>
   AWS_SECRET_ACCESS_KEY=<r2-secret-key>
   ```

**Option B: AWS S3** (5 GB free for 12 months)
- Create an S3 bucket and IAM user with S3 access.

---

## Part 2: Deploy Backend to Railway (15 minutes)

[Railway](https://railway.app) makes deploying Docker services trivially easy.

### 2.1 — Push Code to GitHub

```bash
cd streaming-server
git add .
git commit -m "Add Vercel + Railway deployment config"
git push origin main
```

### 2.2 — Create Railway Project

1. Go to [railway.app/new](https://railway.app/new) → **Deploy from GitHub Repo**
2. Select your `streaming-server` repository
3. Railway will detect the monorepo structure

### 2.3 — Add Each Service

In your Railway project, click **"+ New"** → **"GitHub Repo"** for each service:

| Service | Root Directory | Start Command |
|---------|---------------|---------------|
| gateway | `services/gateway` | `node src/index.js` |
| auth-service | `services/auth-service` | `node src/index.js` |
| video-service | `services/video-service` | `node src/index.js` |
| comment-service | `services/comment-service` | `node src/index.js` |
| recommendation-service | `services/recommendation-service` | `node src/index.js` |
| notification-service | `services/notification-service` | `node src/index.js` |
| transcoder-worker | `services/transcoder-worker` | `node src/index.js` |
| subscription-service | `services/subscription-service` | `node src/index.js` |
| payment-service | `services/payment-service` | `node src/index.js` |
| ads-service | `services/ads-service` | `node src/index.js` |

### 2.4 — Configure Shared Environment Variables

In Railway → Project Settings → Shared Variables, add:

```env
NODE_ENV=production
MONGO_URI=mongodb+srv://streamly:<password>@cluster0.xxxxx.mongodb.net/streamly
REDIS_URL=redis://default:xxxxx@us1-xxxxx.upstash.io:6379
KAFKA_BROKERS=xxxxx.upstash.io:9092
KAFKA_USERNAME=xxxxx
KAFKA_PASSWORD=xxxxx
KAFKA_SASL_MECHANISM=scram-sha-256
JWT_SECRET=<generate-a-strong-random-string>
STORAGE_DRIVER=s3
S3_BUCKET=streamly-media
S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
AWS_ACCESS_KEY_ID=<your-r2-or-s3-key>
AWS_SECRET_ACCESS_KEY=<your-r2-or-s3-secret>
```

### 2.5 — Get Your Gateway URL

Once the `gateway` service deploys, Railway gives it a public URL like:
```
https://streamly-gateway-production.up.railway.app
```

Your GraphQL endpoint is:
```
https://streamly-gateway-production.up.railway.app/graphql
```

Save this — you'll need it for the frontend.

---

## Part 3: Deploy Frontend to Vercel (10 minutes)

### Option A: One-Click (Recommended)

#### Step 1: Deploy microfrontend remotes

For **each** remote (`mf-auth`, `mf-video-player`, `mf-video-upload`, `mf-comments`, `mf-recommendations`):

1. Go to [vercel.com/new](https://vercel.com/new) → Import your GitHub repo
2. Set **Root Directory** to the microfrontend path (e.g., `frontend/mf-auth`)
3. Framework Preset: **Vite**
4. Click **Deploy**
5. Note the deployment URL (e.g., `https://streamly-mf-auth.vercel.app`)

#### Step 2: Deploy the Shell (main app)

1. Go to [vercel.com/new](https://vercel.com/new) → Import your GitHub repo
2. Set **Root Directory** to `frontend/shell`
3. Framework Preset: **Vite**
4. **Add Environment Variables:**

| Variable | Value |
|----------|-------|
| `VITE_GATEWAY_URL` | `https://streamly-gateway-production.up.railway.app/graphql` |
| `VITE_MF_AUTH_URL` | `https://streamly-mf-auth.vercel.app/assets/remoteEntry.js` |
| `VITE_MF_VIDEO_PLAYER_URL` | `https://streamly-mf-video-player.vercel.app/assets/remoteEntry.js` |
| `VITE_MF_VIDEO_UPLOAD_URL` | `https://streamly-mf-video-upload.vercel.app/assets/remoteEntry.js` |
| `VITE_MF_COMMENTS_URL` | `https://streamly-mf-comments.vercel.app/assets/remoteEntry.js` |
| `VITE_MF_RECOMMENDATIONS_URL` | `https://streamly-mf-recommendations.vercel.app/assets/remoteEntry.js` |

5. Click **Deploy**

### Option B: CLI Script (Automated)

```bash
# Install Vercel CLI
npm i -g vercel

# Login
vercel login

# Run the deploy script
VITE_GATEWAY_URL=https://your-gateway.railway.app/graphql ./scripts/deploy-vercel.sh --prod
```

---

## Part 4: Wire Everything Together

### 4.1 — Update Gateway CORS

In Railway, add this env var to the **gateway** service:

```env
CORS_ORIGIN=https://streamly-shell.vercel.app
```

Or if you want to allow all Vercel preview URLs too:
```env
CORS_ORIGIN=*
```

### 4.2 — Initialize Kafka Topics

Run this locally (one time) to create all topics in Upstash:

```bash
KAFKA_BROKERS=xxxxx.upstash.io:9092 \
KAFKA_USERNAME=xxxxx \
KAFKA_PASSWORD=xxxxx \
KAFKA_SASL_MECHANISM=scram-sha-256 \
node scripts/init-kafka-topics.js
```

### 4.3 — Seed Initial Data

```bash
MONGO_URI=mongodb+srv://streamly:<password>@cluster0.xxxxx.mongodb.net/streamly \
node scripts/seed-premium.js
```

### 4.4 — Create Admin User

```bash
MONGO_URI=mongodb+srv://streamly:<password>@cluster0.xxxxx.mongodb.net/streamly \
JWT_SECRET=<your-secret> \
node services/auth-service/scripts/create-admin.js
```

---

## Part 5: Verify Deployment

1. **Frontend**: Open your shell URL (e.g., `https://streamly-shell.vercel.app`)
2. **GraphQL Playground**: Open `https://your-gateway.railway.app/graphql`
3. **Register a user** → Upload a video → Check that transcoding starts
4. **Check Railway logs** for any service errors

---

## 🔧 Troubleshooting

### "Failed to fetch remoteEntry.js"
- Ensure each microfrontend deployed successfully on Vercel
- Check that `VITE_MF_*_URL` env vars are correct (include `/assets/remoteEntry.js`)
- Verify CORS headers are returning `Access-Control-Allow-Origin: *`

### "Network error" on GraphQL calls
- Check `VITE_GATEWAY_URL` is set correctly in shell's Vercel env vars
- Ensure gateway service is running on Railway (check logs)
- Verify CORS is configured on gateway

### Videos not transcoding
- Check transcoder-worker logs in Railway
- Ensure Kafka topics exist (run `init-kafka-topics.js`)
- Verify S3/R2 credentials are correct

### "MongoServerError: Authentication failed"
- Double-check `MONGO_URI` in Railway shared variables
- Ensure the Atlas user password doesn't have special chars (URL-encode them)
- Check Network Access in Atlas allows `0.0.0.0/0`

---

## 📝 Environment Variables Reference

### Frontend (Vercel Shell)

| Variable | Description | Example |
|----------|-------------|---------|
| `VITE_GATEWAY_URL` | GraphQL API endpoint | `https://gw.railway.app/graphql` |
| `VITE_MF_AUTH_URL` | Auth remote entry | `https://mf-auth.vercel.app/assets/remoteEntry.js` |
| `VITE_MF_VIDEO_PLAYER_URL` | Player remote entry | `https://mf-player.vercel.app/assets/remoteEntry.js` |
| `VITE_MF_VIDEO_UPLOAD_URL` | Upload remote entry | `https://mf-upload.vercel.app/assets/remoteEntry.js` |
| `VITE_MF_COMMENTS_URL` | Comments remote entry | `https://mf-comments.vercel.app/assets/remoteEntry.js` |
| `VITE_MF_RECOMMENDATIONS_URL` | Reco remote entry | `https://mf-reco.vercel.app/assets/remoteEntry.js` |

### Backend (Railway Shared Variables)

| Variable | Description |
|----------|-------------|
| `NODE_ENV` | `production` |
| `MONGO_URI` | MongoDB Atlas connection string |
| `REDIS_URL` | Upstash Redis URL |
| `KAFKA_BROKERS` | Upstash Kafka broker |
| `KAFKA_USERNAME` | Upstash Kafka username |
| `KAFKA_PASSWORD` | Upstash Kafka password |
| `KAFKA_SASL_MECHANISM` | `scram-sha-256` |
| `JWT_SECRET` | Random secret for JWT signing |
| `STORAGE_DRIVER` | `s3` |
| `S3_BUCKET` | `streamly-media` |
| `S3_ENDPOINT` | R2/S3 endpoint URL |
| `AWS_ACCESS_KEY_ID` | Storage access key |
| `AWS_SECRET_ACCESS_KEY` | Storage secret key |
| `CORS_ORIGIN` | Frontend URL or `*` |

---

## 💡 Tips

- **Custom domain**: In Vercel → Project → Settings → Domains → Add your domain
- **Preview deployments**: Every PR gets a unique preview URL on Vercel automatically
- **Monitoring**: Use Railway's built-in metrics + Vercel Analytics (free)
- **Scale up**: Railway lets you add more replicas with one click when needed
- **Cost control**: Set spend limits in both Vercel and Railway dashboards
