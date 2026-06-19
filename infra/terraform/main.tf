# =====================================================================
# Streamly — AWS Infrastructure (Terraform)
#
# Architecture:
#   Frontend  → S3 + CloudFront (static SPA)
#   Backend   → ECS Fargate (10 services) behind an ALB
#   Database  → Amazon DocumentDB (MongoDB-compat)
#   Cache     → Amazon ElastiCache Redis
#   Events    → Amazon MSK Serverless (Kafka)
#   Storage   → S3 for video uploads + HLS + thumbnails
#   CDN       → CloudFront distribution for media delivery
#
# Usage:
#   cd infra/terraform
#   cp terraform.tfvars.example terraform.tfvars  # fill in values
#   terraform init
#   terraform plan
#   terraform apply
# =====================================================================

terraform {
  required_version = ">= 1.5"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }

  # Uncomment for remote state:
  # backend "s3" {
  #   bucket         = "streamly-terraform-state"
  #   key            = "production/terraform.tfstate"
  #   region         = "us-east-1"
  #   dynamodb_table = "streamly-terraform-locks"
  #   encrypt        = true
  # }
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Project     = "streamly"
      Environment = var.environment
      ManagedBy   = "terraform"
    }
  }
}

# =====================================================================
# Variables
# =====================================================================
variable "aws_region" {
  type    = string
  default = "us-east-1"
}

variable "environment" {
  type    = string
  default = "production"
}

variable "app_name" {
  type    = string
  default = "streamly"
}

variable "domain_name" {
  description = "Primary domain (e.g. streamly.example.com)"
  type        = string
  default     = ""
}

variable "jwt_secret" {
  type      = string
  sensitive = true
}

variable "docdb_master_password" {
  type      = string
  sensitive = true
}

variable "stripe_secret_key" {
  type      = string
  sensitive = true
  default   = ""
}

# =====================================================================
# Data sources
# =====================================================================
data "aws_availability_zones" "available" {
  state = "available"
}

data "aws_caller_identity" "current" {}

# =====================================================================
# Networking — VPC + subnets
# =====================================================================
resource "aws_vpc" "main" {
  cidr_block           = "10.0.0.0/16"
  enable_dns_hostnames = true
  enable_dns_support   = true

  tags = { Name = "${var.app_name}-vpc" }
}

resource "aws_internet_gateway" "main" {
  vpc_id = aws_vpc.main.id
  tags   = { Name = "${var.app_name}-igw" }
}

resource "aws_subnet" "public" {
  count                   = 2
  vpc_id                  = aws_vpc.main.id
  cidr_block              = cidrsubnet(aws_vpc.main.cidr_block, 8, count.index)
  availability_zone       = data.aws_availability_zones.available.names[count.index]
  map_public_ip_on_launch = true
  tags                    = { Name = "${var.app_name}-public-${count.index}" }
}

resource "aws_subnet" "private" {
  count             = 2
  vpc_id            = aws_vpc.main.id
  cidr_block        = cidrsubnet(aws_vpc.main.cidr_block, 8, count.index + 10)
  availability_zone = data.aws_availability_zones.available.names[count.index]
  tags              = { Name = "${var.app_name}-private-${count.index}" }
}

resource "aws_eip" "nat" {
  domain = "vpc"
  tags   = { Name = "${var.app_name}-nat-eip" }
}

resource "aws_nat_gateway" "main" {
  allocation_id = aws_eip.nat.id
  subnet_id     = aws_subnet.public[0].id
  tags          = { Name = "${var.app_name}-nat" }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }
  tags = { Name = "${var.app_name}-public-rt" }
}

resource "aws_route_table" "private" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block     = "0.0.0.0/0"
    nat_gateway_id = aws_nat_gateway.main.id
  }
  tags = { Name = "${var.app_name}-private-rt" }
}

resource "aws_route_table_association" "public" {
  count          = 2
  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public.id
}

resource "aws_route_table_association" "private" {
  count          = 2
  subnet_id      = aws_subnet.private[count.index].id
  route_table_id = aws_route_table.private.id
}

# =====================================================================
# Security Groups
# =====================================================================
resource "aws_security_group" "alb" {
  name_prefix = "${var.app_name}-alb-"
  vpc_id      = aws_vpc.main.id

  ingress {
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  ingress {
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_security_group" "ecs" {
  name_prefix = "${var.app_name}-ecs-"
  vpc_id      = aws_vpc.main.id

  ingress {
    from_port       = 0
    to_port         = 65535
    protocol        = "tcp"
    security_groups = [aws_security_group.alb.id]
  }
  # Service-to-service (within the same SG)
  ingress {
    from_port = 0
    to_port   = 65535
    protocol  = "tcp"
    self      = true
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_security_group" "data" {
  name_prefix = "${var.app_name}-data-"
  vpc_id      = aws_vpc.main.id

  ingress {
    from_port       = 27017
    to_port         = 27017
    protocol        = "tcp"
    security_groups = [aws_security_group.ecs.id]
  }
  ingress {
    from_port       = 6379
    to_port         = 6379
    protocol        = "tcp"
    security_groups = [aws_security_group.ecs.id]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

# =====================================================================
# ECR — One repo per service + frontend
# =====================================================================
locals {
  services = [
    "gateway",
    "auth-service",
    "video-service",
    "comment-service",
    "recommendation-service",
    "notification-service",
    "transcoder-worker",
    "subscription-service",
    "payment-service",
    "ads-service",
    "frontend",
  ]
}

resource "aws_ecr_repository" "services" {
  for_each             = toset(local.services)
  name                 = "${var.app_name}/${each.key}"
  image_tag_mutability = "MUTABLE"
  force_delete         = true

  image_scanning_configuration {
    scan_on_push = true
  }

  lifecycle {
    prevent_destroy = false
  }
}

# =====================================================================
# S3 — Video storage
# =====================================================================
resource "aws_s3_bucket" "videos" {
  bucket        = "${var.app_name}-videos-${data.aws_caller_identity.current.account_id}"
  force_destroy = false
  tags          = { Name = "${var.app_name}-videos" }
}

resource "aws_s3_bucket_versioning" "videos" {
  bucket = aws_s3_bucket.videos.id
  versioning_configuration { status = "Enabled" }
}

resource "aws_s3_bucket_cors_configuration" "videos" {
  bucket = aws_s3_bucket.videos.id
  cors_rule {
    allowed_headers = ["*"]
    allowed_methods = ["GET", "PUT", "HEAD"]
    allowed_origins = ["*"]
    expose_headers  = ["ETag"]
    max_age_seconds = 3600
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "videos" {
  bucket = aws_s3_bucket.videos.id
  rule {
    id     = "transition-originals"
    status = "Enabled"
    filter { prefix = "originals/" }
    transition {
      days          = 30
      storage_class = "STANDARD_IA"
    }
  }
}

# =====================================================================
# CloudFront — CDN for video delivery
# =====================================================================
resource "aws_cloudfront_origin_access_identity" "videos" {
  comment = "${var.app_name} video CDN"
}

resource "aws_s3_bucket_policy" "videos_cdn" {
  bucket = aws_s3_bucket.videos.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = aws_cloudfront_origin_access_identity.videos.iam_arn }
      Action    = "s3:GetObject"
      Resource  = "${aws_s3_bucket.videos.arn}/*"
    }]
  })
}

resource "aws_cloudfront_distribution" "videos" {
  enabled             = true
  is_ipv6_enabled     = true
  comment             = "${var.app_name} video CDN"
  default_root_object = ""

  origin {
    domain_name = aws_s3_bucket.videos.bucket_regional_domain_name
    origin_id   = "s3-videos"
    s3_origin_config {
      origin_access_identity = aws_cloudfront_origin_access_identity.videos.cloudfront_access_identity_path
    }
  }

  default_cache_behavior {
    allowed_methods        = ["GET", "HEAD", "OPTIONS"]
    cached_methods         = ["GET", "HEAD"]
    target_origin_id       = "s3-videos"
    viewer_protocol_policy = "redirect-to-https"
    compress               = true

    forwarded_values {
      query_string = false
      cookies { forward = "none" }
    }

    min_ttl     = 0
    default_ttl = 86400
    max_ttl     = 31536000
  }

  # HLS manifests — short TTL
  ordered_cache_behavior {
    path_pattern           = "*.m3u8"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    target_origin_id       = "s3-videos"
    viewer_protocol_policy = "redirect-to-https"

    forwarded_values {
      query_string = false
      cookies { forward = "none" }
    }

    min_ttl     = 0
    default_ttl = 10
    max_ttl     = 60
  }

  restrictions {
    geo_restriction { restriction_type = "none" }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
  }

  tags = { Name = "${var.app_name}-cdn" }
}

# =====================================================================
# DocumentDB (MongoDB compatible)
# =====================================================================
resource "aws_docdb_subnet_group" "main" {
  name       = "${var.app_name}-docdb"
  subnet_ids = aws_subnet.private[*].id
}

resource "aws_docdb_cluster" "main" {
  cluster_identifier     = "${var.app_name}-docdb"
  engine                 = "docdb"
  master_username        = "streamlyadmin"
  master_password        = var.docdb_master_password
  db_subnet_group_name   = aws_docdb_subnet_group.main.name
  vpc_security_group_ids = [aws_security_group.data.id]
  skip_final_snapshot    = true

  tags = { Name = "${var.app_name}-docdb" }
}

resource "aws_docdb_cluster_instance" "main" {
  count              = 2
  identifier         = "${var.app_name}-docdb-${count.index}"
  cluster_identifier = aws_docdb_cluster.main.id
  instance_class     = "db.r6g.large"
}

# =====================================================================
# ElastiCache Redis
# =====================================================================
resource "aws_elasticache_subnet_group" "main" {
  name       = "${var.app_name}-redis"
  subnet_ids = aws_subnet.private[*].id
}

resource "aws_elasticache_replication_group" "main" {
  replication_group_id = "${var.app_name}-redis"
  description          = "${var.app_name} Redis cluster"
  node_type            = "cache.r6g.large"
  num_cache_clusters   = 2
  engine_version       = "7.0"
  port                 = 6379
  subnet_group_name    = aws_elasticache_subnet_group.main.name
  security_group_ids   = [aws_security_group.data.id]
  at_rest_encryption_enabled = true
  transit_encryption_enabled = true

  tags = { Name = "${var.app_name}-redis" }
}

# =====================================================================
# MSK Serverless (Kafka)
# =====================================================================
resource "aws_msk_serverless_cluster" "main" {
  cluster_name = "${var.app_name}-kafka"

  vpc_config {
    subnet_ids         = aws_subnet.private[*].id
    security_group_ids = [aws_security_group.ecs.id]
  }

  client_authentication {
    sasl {
      iam { enabled = true }
    }
  }

  tags = { Name = "${var.app_name}-kafka" }
}

# =====================================================================
# ALB — Backend API load balancer
# =====================================================================
resource "aws_lb" "api" {
  name               = "${var.app_name}-api"
  internal           = false
  load_balancer_type = "application"
  security_groups    = [aws_security_group.alb.id]
  subnets            = aws_subnet.public[*].id
  tags               = { Name = "${var.app_name}-api-alb" }
}

resource "aws_lb_target_group" "gateway" {
  name        = "${var.app_name}-gateway"
  port        = 4000
  protocol    = "HTTP"
  vpc_id      = aws_vpc.main.id
  target_type = "ip"

  health_check {
    path                = "/health"
    healthy_threshold   = 2
    unhealthy_threshold = 3
    timeout             = 5
    interval            = 30
  }
}

resource "aws_lb_listener" "http" {
  load_balancer_arn = aws_lb.api.arn
  port              = 80
  protocol          = "HTTP"

  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.gateway.arn
  }
}

# =====================================================================
# ECS Cluster + IAM
# =====================================================================
resource "aws_ecs_cluster" "main" {
  name = "${var.app_name}-cluster"

  setting {
    name  = "containerInsights"
    value = "enabled"
  }
}

resource "aws_iam_role" "ecs_task_execution" {
  name = "${var.app_name}-ecs-execution"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action    = "sts:AssumeRole"
      Effect    = "Allow"
      Principal = { Service = "ecs-tasks.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "ecs_execution" {
  role       = aws_iam_role.ecs_task_execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role" "ecs_task" {
  name = "${var.app_name}-ecs-task"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action    = "sts:AssumeRole"
      Effect    = "Allow"
      Principal = { Service = "ecs-tasks.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy" "ecs_task_s3" {
  name = "${var.app_name}-s3-access"
  role = aws_iam_role.ecs_task.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:ListBucket"]
      Resource = [aws_s3_bucket.videos.arn, "${aws_s3_bucket.videos.arn}/*"]
    }]
  })
}

resource "aws_iam_role_policy" "ecs_task_kafka" {
  name = "${var.app_name}-kafka-access"
  role = aws_iam_role.ecs_task.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["kafka-cluster:*"]
      Resource = ["*"]
    }]
  })
}

resource "aws_cloudwatch_log_group" "ecs" {
  name              = "/ecs/${var.app_name}"
  retention_in_days = 30
}

# =====================================================================
# ECS Service definitions
# =====================================================================
locals {
  # Service name → container port
  service_ports = {
    "gateway"                = 4000
    "auth-service"           = 4001
    "video-service"          = 4002
    "comment-service"        = 4003
    "recommendation-service" = 4004
    "notification-service"   = 4005
    "subscription-service"   = 4006
    "payment-service"        = 4007
    "ads-service"            = 4008
    "transcoder-worker"      = 4009
  }

  # Shared environment variables for all backend services
  shared_env = [
    { name = "NODE_ENV",        value = "production" },
    { name = "MONGO_URI",       value = "mongodb://streamlyadmin:${var.docdb_master_password}@${aws_docdb_cluster.main.endpoint}:27017/?tls=true&retryWrites=false" },
    { name = "REDIS_URL",       value = "rediss://${aws_elasticache_replication_group.main.primary_endpoint_address}:6379" },
    { name = "KAFKA_BROKERS",   value = aws_msk_serverless_cluster.main.arn },
    { name = "JWT_SECRET",      value = var.jwt_secret },
    { name = "STORAGE_DRIVER",  value = "s3" },
    { name = "S3_BUCKET",       value = aws_s3_bucket.videos.id },
    { name = "AWS_REGION",      value = var.aws_region },
    { name = "CDN_BASE_URL",    value = "https://${aws_cloudfront_distribution.videos.domain_name}" },
    { name = "STRIPE_SECRET_KEY", value = var.stripe_secret_key },
  ]
}

resource "aws_ecs_task_definition" "services" {
  for_each = local.service_ports

  family                   = "${var.app_name}-${each.key}"
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = each.key == "transcoder-worker" ? "2048" : "512"
  memory                   = each.key == "transcoder-worker" ? "4096" : "1024"
  execution_role_arn       = aws_iam_role.ecs_task_execution.arn
  task_role_arn            = aws_iam_role.ecs_task.arn

  container_definitions = jsonencode([{
    name      = each.key
    image     = "${aws_ecr_repository.services[each.key].repository_url}:latest"
    essential = true

    portMappings = [{
      containerPort = each.value
      protocol      = "tcp"
    }]

    environment = concat(local.shared_env, [
      { name = "PORT", value = tostring(each.value) },
      # Service discovery: each service knows the others via env vars
      { name = "GATEWAY_PORT", value = "4000" },
      { name = "AUTH_PORT",    value = "4001" },
      { name = "VIDEO_PORT",   value = "4002" },
      { name = "COMMENT_PORT", value = "4003" },
      { name = "RECO_PORT",    value = "4004" },
      { name = "NOTIF_PORT",   value = "4005" },
      { name = "SUB_PORT",     value = "4006" },
      { name = "PAY_PORT",     value = "4007" },
      { name = "ADS_PORT",     value = "4008" },
    ])

    logConfiguration = {
      logDriver = "awslogs"
      options = {
        "awslogs-group"         = aws_cloudwatch_log_group.ecs.name
        "awslogs-region"        = var.aws_region
        "awslogs-stream-prefix" = each.key
      }
    }

    healthCheck = {
      command     = ["CMD-SHELL", "wget -qO- http://localhost:${each.value}/health || exit 1"]
      interval    = 30
      timeout     = 5
      retries     = 3
      startPeriod = 60
    }
  }])
}

resource "aws_ecs_service" "services" {
  for_each = local.service_ports

  name            = each.key
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.services[each.key].arn
  desired_count   = each.key == "transcoder-worker" ? 2 : 1
  launch_type     = "FARGATE"

  network_configuration {
    subnets          = aws_subnet.private[*].id
    security_groups  = [aws_security_group.ecs.id]
    assign_public_ip = false
  }

  # Only the gateway gets wired to the ALB
  dynamic "load_balancer" {
    for_each = each.key == "gateway" ? [1] : []
    content {
      target_group_arn = aws_lb_target_group.gateway.arn
      container_name   = "gateway"
      container_port   = 4000
    }
  }

  # Allow service-to-service via Cloud Map
  dynamic "service_registries" {
    for_each = []
    content {
      registry_arn = ""
    }
  }

  depends_on = [aws_lb_listener.http]
}

# =====================================================================
# Outputs
# =====================================================================
output "api_url" {
  value       = "http://${aws_lb.api.dns_name}"
  description = "ALB URL for the GraphQL gateway"
}

output "cdn_url" {
  value       = "https://${aws_cloudfront_distribution.videos.domain_name}"
  description = "CloudFront URL for video delivery"
}

output "s3_bucket" {
  value       = aws_s3_bucket.videos.id
  description = "S3 bucket for video storage"
}

output "ecr_repos" {
  value       = { for k, v in aws_ecr_repository.services : k => v.repository_url }
  description = "ECR repository URLs per service"
}

output "docdb_endpoint" {
  value       = aws_docdb_cluster.main.endpoint
  description = "DocumentDB cluster endpoint"
}

output "redis_endpoint" {
  value       = aws_elasticache_replication_group.main.primary_endpoint_address
  description = "ElastiCache Redis endpoint"
}
