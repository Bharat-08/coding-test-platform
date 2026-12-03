# Deployment images

## Run the complete platform locally

Start Docker Desktop, then run these commands from the repository root:

```sh
docker build -t coding-runner-python:3.13 runners/python
docker build -t coding-runner-cpp:14 runners/cpp
docker compose -f docker-compose.yml -f docker-compose.app.yml up -d --build
docker compose -f docker-compose.yml -f docker-compose.app.yml exec -T api node database/seed.js
```

Open http://localhost:8080. The candidate is `candidate@example.com`, the admin
is `admin@example.com`, and both local demo passwords are `password123`.
Assessment ID: `00000000-0000-4000-8000-000000000010`.
The seeded question is **Double a Number** with Python and C++ support.
The seed refreshes the assessment end date but does not reset existing attempts.
An already expired candidate attempt will need a fresh local test candidate or
a deliberate local-only timer extension.

The local overlay uses development cookie settings to support HTTP on localhost;
AWS must use production settings, a fresh JWT secret, and HTTPS.
Keep Docker Desktop's file sharing enabled for the repository directory: the
worker shares `.runtime/workspaces` with runner containers at the same path.

Run the automated HTTP and execution smoke checks:

```sh
docker compose -f docker-compose.yml -f docker-compose.app.yml exec -T api node --input-type=module < scripts/smoke-local.mjs
```

These checks create a fresh local test candidate, submit six solutions through
Nginx, and verify Python/C++ accepted results, wrong answers, compile errors,
time/memory limits, duplicate protection, submission throttling, and admin access.
Test accounts/results are retained for inspection. This does not test the browser editor.

View logs or stop the local stack without removing database volumes:

```sh
docker compose -f docker-compose.yml -f docker-compose.app.yml logs --tail=100 api worker web
docker compose -f docker-compose.yml -f docker-compose.app.yml stop
```

Run all builds from the repository root. These commands create local images;
they do not deploy AWS resources or push anything to ECR.

```sh
docker build -f backend/Dockerfile -t coding-platform-api:local .
docker build -f frontend/Dockerfile -t coding-platform-web:local .
docker build -f worker/Dockerfile -t coding-platform-worker:local .
docker build -t coding-runner-python:3.13 runners/python
docker build -t coding-runner-cpp:14 runners/cpp
```

Use a matching image architecture for EC2: `linux/amd64` for x86 instances or
`linux/arm64` for Graviton instances. Builds on Apple Silicon default to ARM;
use Docker Buildx's `--platform` option when targeting a different architecture.

## Application

The web and API containers must share a Docker network. Give the API the
network alias `api`, which Nginx resolves at startup. Start the API before web.
Publish the web container's port 80; the API listens internally on port 3000.
Nginx serves React routes and forwards `/api/` requests without removing the
prefix. `/healthz` checks Nginx and `/api/health` checks the API process; neither
endpoint verifies database or Redis connectivity.

Pass `DATABASE_URL`, `REDIS_URL`, and a strong `JWT_SECRET` to the API at runtime.
The image includes database migrations, available with an overridden command:
`node database/migrate.js`. Run migrations once before accepting traffic.
No secrets are baked into the images. Docker builds exclude local `.env` files.

## Worker

Pass `DATABASE_URL` and `REDIS_URL` at runtime. The worker imports shared backend
database code, so its image includes `backend/src` as well as `worker/src`.

The worker controls the host Docker daemon. On the dedicated Linux worker EC2
instance, create `/var/lib/coding-platform/workspaces` and mount:

```text
/var/run/docker.sock:/var/run/docker.sock
/var/lib/coding-platform/workspaces:/var/lib/coding-platform/workspaces
```

The workspace is deliberately mounted at the identical absolute path on both
sides: the host daemon uses that path when mounting code into runner containers.
`TMPDIR` points Node's temporary-directory creation to this shared location.
Mounting a named volume only into the worker does not provide that same-path
host directory. For Docker Desktop, use an absolute host directory shared with
Docker Desktop, mount it at the same path inside the worker, and set `TMPDIR`
to that path at runtime.

The trusted worker controller runs as root to access the socket and prepare
runner workspace ownership. Docker socket access effectively grants host
control; attach it only to the worker, never to web, API, or candidate runners.
Run the worker on a separate EC2 host from the public application. Candidate
containers retain the executor's non-root user, network isolation, resource
limits, read-only root filesystem, and dropped capabilities.

Preload both runner images into the worker host's Docker daemon. After pulling
from ECR, tag them as `coding-runner-python:3.13` and `coding-runner-cpp:14`,
which are the names currently used by `worker/src/languages.js`.
These are sibling containers on the host, not Docker-in-Docker.

Use `--init` (or Compose `init: true`) for API and worker containers and allow
the worker sufficient shutdown time to finish active submissions.

## Dependencies

The root package lockfile currently contains both frontend and backend runtime
dependencies. API and worker use `npm ci --omit=dev` for reproducible installs;
splitting packages to reduce image size can be done separately.

## Upload to existing ECR repositories

Install AWS CLI v2, then authenticate with a dedicated local profile:

```sh
aws login --profile coding-platform --region ap-south-1
aws sts get-caller-identity --profile coding-platform
```

Complete the browser sign-in yourself. IAM identities need
`SignInLocalDevelopmentAccess` for this login flow and permission to push to
the five ECR repositories. Do not paste passwords or access keys into chat.

On this Mac, Homebrew's Python 3.15 currently needs its newer Expat library.
If an AWS command reports `XML_SetAllocTrackerActivationThreshold`, prefix that
command with `DYLD_LIBRARY_PATH=/opt/homebrew/opt/expat/lib`. This library has
been installed locally. Apply the prefix to the upload script as well:

```sh
DYLD_LIBRARY_PATH=/opt/homebrew/opt/expat/lib aws login --profile coding-platform --region ap-south-1
```

After confirming the account ID, run from the repository root:

```sh
AWS_PROFILE=coding-platform bash scripts/push-ecr.sh YOUR_12_DIGIT_ACCOUNT_ID
```

For this Mac's temporary library workaround:

```sh
DYLD_LIBRARY_PATH=/opt/homebrew/opt/expat/lib AWS_PROFILE=coding-platform bash scripts/push-ecr.sh YOUR_12_DIGIT_ACCOUNT_ID
```

The script uses the local images built above. It verifies account identity,
ARM64 architecture, repository existence and unused tags before pushing.
The default tag includes a UTC timestamp because the repositories use immutable
tags. It verifies each upload with ECR and prints the release tag to retain for
deployment. A failed partial upload should be retried with a new tag.

Current local images are `linux/arm64`; use matching ARM EC2 hosts (for example,
the t4g family). To target x86, rebuild **all five images** for `linux/amd64`,
test them, then set `ECR_IMAGE_ARCH=amd64` when running the upload script.
Uploading stores images in ECR and may incur storage charges; it does not start
EC2, RDS or ElastiCache resources.
