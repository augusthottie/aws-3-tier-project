# 3-Tier Architecture on AWS with Terraform Modules

A production-grade 3-tier architecture running on AWS, built entirely with Terraform modules. A Node.js/Express API on ECS Fargate connects to PostgreSQL (RDS) and Redis (ElastiCache), all deployed in private subnets behind an Application Load Balancer.

![Architecture](/docs/architecture.png)

## What This Project Demonstrates

- **3-tier network isolation**: Public subnets for ALB, private subnets for application and database tiers
- **ECS Fargate**: Serverless containers — no EC2 instances to manage
- **RDS PostgreSQL**: Managed relational database with Secrets Manager for credentials
- **ElastiCache Redis**: In-memory caching with automatic cache invalidation
- **Terraform modules**: 6 reusable modules, 37 resources, one `terraform apply`
- **Security group boundaries**: Each tier only accepts traffic from the tier above it
- **VPC from scratch**: Custom VPC with public/private subnets across 2 AZs, NAT Gateway, IGW, and route tables

## Architecture

```
Internet → ALB (public subnets)
              ↓ :3000
         ECS Fargate (private subnets)
         Bun + Express API containers
              ↓ :5432          ↓ :6379
         RDS PostgreSQL    ElastiCache Redis
         (private subnets) (private subnets)
```

### Network Design

| Subnet | CIDR | Purpose |
|--------|------|---------|
| Public 1a | 10.0.0.0/20 | ALB, NAT Gateway |
| Public 1b | 10.0.16.0/20 | ALB (multi-AZ) |
| Private 1a | 10.0.32.0/20 | ECS tasks, RDS |
| Private 1b | 10.0.48.0/20 | ECS tasks, ElastiCache |

### Security Group Rules

| Security Group | Inbound | From |
|---------------|---------|------|
| alb-sg | TCP 80 | 0.0.0.0/0 |
| ecs-sg | TCP 3000 | alb-sg |
| rds-sg | TCP 5432 | ecs-sg |
| redis-sg | TCP 6379 | ecs-sg |

No tier can be reached except through the tier above it. RDS and ElastiCache have zero public internet access.

## Tech Stack

| Layer | Technology | Details |
|-------|-----------|---------|
| Application | Node.js, Express, Bun | REST API with CRUD operations |
| Containers | ECS Fargate | 256 CPU, 512 MB, linux/amd64 |
| Container Registry | Amazon ECR | Image scanning enabled |
| Database | RDS PostgreSQL 16 | db.t3.micro, 20 GB gp3, SSL enabled |
| Cache | ElastiCache Redis 7.1 | cache.t3.micro, items cached 30s |
| Load Balancer | ALB | HTTP :80, health check /health |
| Networking | Custom VPC | 2 AZs, public + private subnets, NAT GW |
| Secrets | Secrets Manager | Auto-generated DB password |
| Logging | CloudWatch Logs | 14-day retention, /ecs/three-tier |
| IaC | Terraform | 6 modules, 37 resources |

## API Endpoints

| Endpoint | Description |
|----------|-------------|
| `GET /` | Welcome message with all available endpoints |
| `GET /health` | Service health — verifies DB and Redis connectivity |
| `GET /info` | App version, environment, runtime, uptime, memory |
| `GET /items` | List all items (cached in Redis for 30s) |
| `GET /items/:id` | Get single item (cached for 60s) |
| `POST /items` | Create item `{ name, description }` — invalidates cache |
| `PUT /items/:id` | Update item — invalidates cache |
| `DELETE /items/:id` | Delete item — invalidates cache |
| `GET /stats` | Redis key count and database item count |

The caching pattern: first `GET /items` hits PostgreSQL and caches the result in Redis. Subsequent requests within 30 seconds return from cache (`"source": "cache"`). Any write operation (POST/PUT/DELETE) invalidates the cache so the next read gets fresh data.

## Project Structure

```
├── src/
│   ├── app.js          # Express routes — CRUD, health checks, caching
│   ├── server.js       # Entry point — initializes DB then starts Express
│   ├── db.js           # PostgreSQL pool, auto-creates items table, health check
│   └── cache.js        # Redis client with retry strategy and health check
├── tests/
│   └── app.test.js     # Bun test runner
├── terraform/
│   ├── main.tf         # Root orchestration — wires all modules together
│   ├── variables.tf    # Global inputs (region, instance sizes, app port)
│   ├── outputs.tf      # ALB URL, ECR URL, endpoints
│   ├── terraform.tfvars
│   └── modules/
│       ├── vpc/            # VPC, subnets, NAT GW, IGW, route tables
│       ├── security-groups/ # 4 SGs enforcing tier boundaries
│       ├── alb/            # Load balancer, target group, listener
│       ├── ecs/            # Cluster, task def, service, IAM roles
│       ├── rds/            # PostgreSQL, subnet group, Secrets Manager
│       └── elasticache/    # Redis cluster, subnet group
├── docs/
│   ├── architecture.png
├── Dockerfile          # Bun alpine, multi-stage, amd64
├── .dockerignore
├── package.json
└── bun.lockb
```

## Terraform Modules

| Module | Resources Created | Key Outputs |
|--------|------------------|-------------|
| **vpc** | VPC, 2 public subnets, 2 private subnets, IGW, NAT GW, EIP, 2 route tables, 4 route table associations | vpc_id, subnet IDs |
| **security-groups** | 4 security groups (ALB, ECS, RDS, ElastiCache) | SG IDs |
| **alb** | ALB, target group (IP type), HTTP listener | ALB DNS, target group ARN |
| **ecs** | Cluster, task definition, Fargate service, task execution role, task role, CloudWatch log group | Cluster name, service name |
| **rds** | DB instance, subnet group, Secrets Manager secret + version, random password | Endpoint, secret ARN |
| **elasticache** | Redis cluster, subnet group | Endpoint, port |

Root `main.tf` also creates an **ECR repository** for container images.

## Deploying

### Prerequisites

- [Terraform](https://developer.hashicorp.com/terraform/install) >= 1.5.0
- [Docker](https://docs.docker.com/get-docker/) for building container images
- [Bun](https://bun.sh/) for local development
- AWS CLI configured with appropriate permissions

### Step 1: Deploy Infrastructure

```bash
cd terraform/
terraform init
terraform plan
terraform apply
```

Takes about 10-15 minutes (RDS and ElastiCache are the slowest).

### Step 2: Build and Push Docker Image

```bash
# Get ECR URL from Terraform output
ECR_URL=$(terraform output -raw ecr_repository_url)

# Login to ECR
aws ecr get-login-password --region us-east-1 | docker login --username AWS --password-stdin $(echo $ECR_URL | cut -d/ -f1)

# Build for amd64 (required for Fargate)
docker build --platform linux/amd64 -t three-tier-api .

# Tag and push
docker tag three-tier-api:latest $ECR_URL:latest
docker push $ECR_URL:latest
```

### Step 3: Deploy to ECS

```bash
aws ecs update-service --cluster three-tier-cluster --service three-tier-service --force-new-deployment
```

### Step 4: Verify

Wait 2-3 minutes, then:

```bash
ALB_URL=$(terraform output -raw alb_url)

# Health check — should show database and cache both connected
curl $ALB_URL/health

# Create an item
curl -X POST $ALB_URL/items -H "Content-Type: application/json" -d '{"name":"Test","description":"From ALB"}'

# List items — first call from DB, second from Redis cache
curl $ALB_URL/items
curl $ALB_URL/items
```

### Tear Down

```bash
terraform destroy
```

## Local Development

```bash
bun install
bun run dev
```

Requires local PostgreSQL and Redis running. Set environment variables:

```bash
export DB_HOST=localhost DB_PORT=5432 DB_NAME=appdb DB_USER=appuser DB_PASSWORD=password
export REDIS_HOST=localhost REDIS_PORT=6379
```

Or use Docker Compose (optional):

```bash
docker compose up -d  # if you add a docker-compose.yml
bun run dev
```

## Lessons Learned

**Build for the right platform.** Apple Silicon Macs build ARM images by default. Fargate runs x86_64. Always use `docker build --platform linux/amd64` or you'll get `exec format error` at runtime with zero useful error messages.

**RDS requires SSL by default.** PostgreSQL connections without SSL get rejected with `no pg_hba.conf entry`. Add `ssl: { rejectUnauthorized: false }` to your connection pool config.

**ECS circuit breaker is aggressive.** If your image doesn't exist in ECR yet (common on first deploy), ECS tries to pull it, fails, retries 5 times, and trips the circuit breaker. After that, new deployments also fail because the breaker is tripped. Fix the image, then `force-new-deployment`.

**NAT Gateway is essential for private subnets.** Fargate tasks in private subnets need outbound internet to pull images from ECR. Without a NAT Gateway, tasks fail with `CannotPullContainerError` and no clear explanation.

**Secrets Manager for database passwords.** Never hardcode passwords in Terraform state or environment variables. Use `random_password` + Secrets Manager, and inject via ECS task definition `secrets` block — ECS resolves the secret at task launch.

**Target type matters.** Fargate requires `target_type = "ip"` on the ALB target group, not `"instance"`. Using the wrong type causes silent registration failures.

## Cost Considerations

| Resource | Estimated Monthly Cost |
|----------|----------------------|
| NAT Gateway | ~$32 (hourly + data) |
| ALB | ~$16 + data processing |
| RDS db.t3.micro | Free tier eligible |
| ElastiCache cache.t3.micro | ~$12 |
| ECS Fargate (256/512) | ~$9 |
| ECR | Minimal (storage only) |
| Secrets Manager | ~$0.40/secret/month |

**Total: ~$70/month** outside free tier. Use `terraform destroy` when not actively working.

## Future Improvements

- [ ] Multi-environment support (dev/staging/prod) via Terraform workspaces or tfvars
- [ ] Auto Scaling for ECS tasks based on CPU/memory metrics
- [ ] HTTPS with ACM certificate and Route53
- [ ] CI/CD pipeline to auto-build and deploy on push
- [ ] RDS Multi-AZ for production resilience
- [ ] ElastiCache replication group for Redis HA
- [ ] S3 + DynamoDB remote backend for Terraform state
