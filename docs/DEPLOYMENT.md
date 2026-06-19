# 🚀 Deployment Guide — Step by Step

> **Audience**: Non-technical users who want to get Streamly running on the internet.  
> **Time**: ~45 minutes for first-time setup, ~5 minutes for updates after that.  
> **Cost**: ~$150–300/month on AWS (depends on traffic).

---

## 📋 Before You Start — What You'll Need

| # | What | Where to get it | Cost |
|---|------|-----------------|------|
| 1 | **A computer** with a terminal (Mac/Linux/Windows) | You have this already | Free |
| 2 | **Docker Desktop** installed | [docker.com/get-started](https://www.docker.com/get-started/) | Free |
| 3 | **An AWS account** | [aws.amazon.com](https://aws.amazon.com/) | Pay-as-you-go |
| 4 | **A GitHub account** | [github.com](https://github.com/) | Free |
| 5 | **A Docker Hub account** _(optional)_ | [hub.docker.com](https://hub.docker.com/) | Free |

---

## Part 1: Run Locally First (10 min)

Before deploying, let's make sure everything works on your machine.

### Step 1.1 — Open your terminal

- **Mac**: Press `Cmd + Space`, type `Terminal`, hit Enter.
- **Windows**: Press `Win`, type `PowerShell`, hit Enter.

### Step 1.2 — Go to the project folder

```bash
cd /path/to/streaming-server
```

### Step 1.3 — Copy the environment file

```bash
cp .env.example .env
```

### Step 1.4 — Start infrastructure

Make sure Docker Desktop is running (the whale icon in your menu bar), then:

```bash
docker compose up -d
```

Wait about 30 seconds. You should see green "Started" messages.

### Step 1.5 — Install and bootstrap

```bash
npm install
npm run infra:init
```

### Step 1.6 — Start the app

Open **two** terminal windows:

```bash
# Terminal 1: Backend
npm run dev:services

# Terminal 2: Frontend
npm run dev:frontend
```

### Step 1.7 — Verify

Open your browser and go to:
- **App**: [http://localhost:3000](http://localhost:3000)
- **GraphQL**: [http://localhost:4000/graphql](http://localhost:4000/graphql)

If you see the Streamly UI → you're ready to deploy! 🎉

---

## Part 2: Push Docker Images (10 min)

Docker images are like "snapshots" of your app that can run anywhere.

### Step 2.1 — Login to Docker Hub

```bash
docker login
```

Enter your Docker Hub username and password when prompted.

### Step 2.2 — Run the publish script

We've included a helper script that builds and pushes everything for you:

```bash
# Replace YOUR_USERNAME with your Docker Hub username
./scripts/docker-publish.sh YOUR_USERNAME
```

This will:
- Build all 10 backend service images
- Build the frontend image
- Push all 11 images to Docker Hub
- Takes about 10–15 minutes on first run

### Step 2.3 — Verify your images

Go to [hub.docker.com](https://hub.docker.com/) → sign in → you should see
11 repositories like `YOUR_USERNAME/streamly-gateway`, `YOUR_USERNAME/streamly-auth-service`, etc.

---

## Part 3: Set Up AWS (15 min)

### Step 3.1 — Install required tools

```bash
# On Mac (using Homebrew):
brew install awscli terraform

# On Windows (using Chocolatey):
choco install awscli terraform

# Verify they're installed:
aws --version
terraform --version
```

### Step 3.2 — Configure AWS credentials

You need an AWS access key. To create one:

1. Log in to [AWS Console](https://console.aws.amazon.com/)
2. Click your name (top right) → **Security Credentials**
3. Scroll to **Access Keys** → **Create Access Key**
4. Copy the **Access Key ID** and **Secret Access Key**

Then run:

```bash
aws configure
```

Enter:
- **AWS Access Key ID**: _(paste your key)_
- **AWS Secret Access Key**: _(paste your secret)_
- **Default region**: `us-east-1`
- **Default output format**: `json`

### Step 3.3 — Configure Terraform

```bash
cd infra/terraform
cp terraform.tfvars.example terraform.tfvars
```

Open `terraform.tfvars` in any text editor and fill in:

```hcl
aws_region            = "us-east-1"
environment           = "production"
app_name              = "streamly"
jwt_secret            = "pick-a-long-random-string-here-at-least-32-chars"
docdb_master_password = "another-strong-password-here"
stripe_secret_key     = ""       # leave empty if you don't have Stripe
```

> 💡 **Tip**: For passwords, mash your keyboard — something like `xK9m#Lp2$vQ7nR4wBz!8` works. Just save it somewhere safe!

### Step 3.4 — Create the infrastructure

```bash
# Still in infra/terraform/

# Download required modules
terraform init

# Preview what will be created (nothing is charged yet)
terraform plan

# Actually create everything (this takes 10-15 min)
terraform apply
```

Terraform will show a list of resources and ask:

```
Do you want to perform these actions?
  Enter a value: yes
```

Type `yes` and press Enter. Go grab a coffee ☕ — it takes about 15 minutes.

### Step 3.5 — Save the outputs

When it finishes, Terraform prints important values:

```
Outputs:
  api_url      = "http://streamly-api-123456.us-east-1.elb.amazonaws.com"
  cdn_url      = "https://d1234567890.cloudfront.net"
  s3_bucket    = "streamly-videos-123456789"
  ...
```

**Copy and save these!** You'll need them next.

---

## Part 4: Set Up Automatic Deployments (10 min)

### Step 4.1 — Push your code to GitHub

If you haven't already:

```bash
cd /path/to/streaming-server
git init
git add .
git commit -m "Initial commit"
git remote add origin https://github.com/YOUR_USERNAME/streaming-server.git
git push -u origin main
```

### Step 4.2 — Add secrets to GitHub

1. Go to your repository on GitHub
2. Click **Settings** (tab at the top)
3. In the left sidebar: **Secrets and variables** → **Actions**
4. Click **New repository secret** for each of these:

| Secret name | Value |
|-------------|-------|
| `AWS_ACCESS_KEY_ID` | Your AWS access key (from Step 3.2) |
| `AWS_SECRET_ACCESS_KEY` | Your AWS secret key (from Step 3.2) |
| `AWS_ACCOUNT_ID` | Your 12-digit AWS account ID ¹ |
| `AWS_REGION` | `us-east-1` |
| `JWT_SECRET` | Same value you put in `terraform.tfvars` |
| `DOCDB_MASTER_PASSWORD` | Same value you put in `terraform.tfvars` |
| `VITE_GATEWAY_URL` | The `api_url` from Terraform output + `/graphql` |
| `KAFKA_BROKERS` | From Terraform output |
| `MONGO_URI` | The `docdb_endpoint` from Terraform output |

> ¹ Find your Account ID: [AWS Console](https://console.aws.amazon.com/) → click your name (top right) → the 12-digit number.

### Step 4.3 — Deploy!

Now just push to main:

```bash
git push origin main
```

Go to your GitHub repo → **Actions** tab → you'll see the pipeline running:

```
✅ Lint & Test           (1 min)
🔨 Build & Push Images   (5 min, runs 11 in parallel)
🚀 Deploy to ECS         (5 min)
🌱 Post-deploy Init      (1 min)
```

### Step 4.4 — Visit your live app!

Once the pipeline finishes (green ✅), open the `api_url` from Step 3.5 in your browser.

🎉 **Your streaming platform is live on the internet!**

---

## Part 5: Future Updates

Whenever you make changes, just:

```bash
git add .
git commit -m "describe your change"
git push origin main
```

GitHub Actions will automatically build, push, and deploy. Zero manual steps.

---

## 🔧 Troubleshooting

### "docker: command not found"
→ Install Docker Desktop from [docker.com](https://www.docker.com/get-started/)

### "terraform: command not found"
→ Install via `brew install terraform` (Mac) or [terraform.io/downloads](https://developer.hashicorp.com/terraform/downloads)

### "npm: command not found"
→ Install Node.js from [nodejs.org](https://nodejs.org/) (pick the LTS version)

### Terraform says "Error: creating resource..."
→ You might have hit an AWS service limit. Check the error message — it usually tells you which limit. Go to AWS Console → Service Quotas to request an increase.

### GitHub Actions pipeline fails
→ Click the red ❌ on the Actions tab → click the failed job → read the error log. Most common issues:
- Missing secret (check Step 4.2)
- AWS permissions (your IAM user needs ECS, ECR, S3 access)

### "I want to delete everything and stop charges"
```bash
cd infra/terraform
terraform destroy
```
Type `yes` when asked. This removes all AWS resources.

---

## 💰 Estimated Monthly Costs

| Service | Cost |
|---------|------|
| ECS Fargate (10 services) | ~$80–120 |
| DocumentDB (2 instances) | ~$60 |
| ElastiCache Redis | ~$30 |
| MSK Serverless | ~$10–20 |
| S3 + CloudFront | ~$5–15 |
| ALB | ~$20 |
| NAT Gateway | ~$35 |
| **Total** | **~$240–280/month** |

> 💡 To reduce costs, you can scale down DocumentDB/Redis to smaller instances in `infra/terraform/main.tf`.
