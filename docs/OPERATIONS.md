# Operations and deployment notes

## Required production secrets

Set the following values in the hosting platform's server-side environment. Do not commit the values to this repository or expose them in browser variables.

- `GEMINI_API_KEY`: the server-side Gemini key used by the Central AI Brain.
- `API_KEY_ENCRYPTION_SECRET`: a persistent random secret with at least 32 characters. Generate one with:
  ```bash
  node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
  ```
  Keep exactly the same value across deployments and restarts. It encrypts third-party provider keys and signs private video media URLs.
- `VIDEO_STORAGE_DIR`: point this at a persistent mounted volume for generated MP4 files. For backward compatibility, the application defaults to the historical `/tmp/all-ai-videos` path; container temporary filesystems may be ephemeral.
- `ATTACHMENT_SIGNING_SECRET`: optional dedicated persistent key (32+ characters) for attachment preview/download URLs. When omitted, the application derives the attachment signing key from `API_KEY_ENCRYPTION_SECRET`.

### Existing provider-key migration warning

Older deployments used a process-generated encryption key when `API_KEY_ENCRYPTION_SECRET` was blank. Such ciphertext cannot be decrypted after the process that created it has restarted. Set the persistent secret before saving new provider keys. Re-enter any provider API keys that were saved by an earlier process without a persistent secret.

## Spreadsheet dependency security

- The project pins SheetJS Community Edition to version 0.20.3 from the official SheetJS CDN tarball. Do not change it back to the public npm registry `xlsx@0.18.5`; the registry package is stale and affected by CVE-2023-30533 (Prototype Pollution) and CVE-2024-22363 (ReDoS).
- Keep the matching tarball URL and SHA-512 integrity in both `package.json` and `bun.lock`. Update them together when changing SheetJS versions.
- Spreadsheet extraction disables formula and HTML parsing and caps rows/sheets before returning extracted text. Uploaded workbooks are still untrusted data; never add macro execution or formula evaluation to the import path.

## Upload handling and storage

- `ATTACHMENTS_STORAGE_DIR`: mount a persistent volume for uploaded documents, images, audio and video. For backward compatibility, the default remains `/tmp/all-ai-uploads`, which is ephemeral on many container platforms. Without a persistent mount, database records can outlive their file bytes after a deployment replacement.
- Multipart uploads are staged to private disk files rather than buffering every file in Node memory. The server reads and processes one staged file at a time, then removes the staging file.
- Limits: at most 5 files per request, 20 MB per file, 50 MB combined, 2 form fields, 1 KB per field, 7 multipart parts, and 100 header pairs.
- Upload rate limit: 10 requests/minute per signed-in user and 4 requests/minute per guest IP. These are process-local limits; use a shared gateway/WAF limiter when deploying multiple server replicas.
- Files are validated by extension and magic bytes before processing, stored under the private uploads directory with restrictive permissions, and served with `Cache-Control: private, no-store`.

## Provider usage and billing controls

- Auto and multi-model orchestration executes only catalog models explicitly marked with `autoRunAllowed: true`. A missing flag means the model is not eligible for automatic execution.
- Manual and Compare modes ask for one-turn confirmation before calling external providers whose catalog tier is limited-free or paid-only. A limited-free plan can still consume account quota or become billable depending on the provider's plan and balance.
- The server validates the same confirmation. A browser checkbox or confirmation dialog is not the only guard.
- Video Studio requires a separate one-generation confirmation for every provider tier except `completely_free`. The confirmation is not saved as a standing authorization.
- Chat does not automatically start a promotional-credit or paid video provider. Use Video Studio for those providers.

## Video storage and provider retention

- Local MP4 files are stored in `VIDEO_STORAGE_DIR` with restrictive directory/file permissions. Configure a persistent volume; otherwise files may disappear when a container is replaced.
- Replicate output URLs are archived only from `replicate.delivery`. Fal outputs are archived only from `fal.media`. Every redirect is revalidated, DNS must resolve to public addresses, content is streamed with a 100 MB cap, and the local copy is served through a user/job-bound signed URL.
- Hugging Face returns video bytes directly and those bytes are saved locally.
- SiliconFlow currently returns a temporary result URL. Its output host is not yet on the automatic archival allowlist, so the job keeps the provider URL; download important videos promptly. Do not add a broad host wildcard without confirming the provider's actual output domains.
- Fal LTX-2.5 Fast text-to-video and image-to-video use `lightricks/ltx-2.5/.../fast`, support 6–20 seconds in two-second steps, and are priced at $0.09/s (720p), $0.13/s (1080p), $0.19/s (1440p), and $0.30/s (2160p). At 1440p/4K, the UI restricts duration to 10 seconds. The older LTX-2.3 video-to-video endpoint remains separate.
- Fal requests set `X-Fal-Store-IO: 0` to disable request/response payload storage in fal's Recent History. This is not Zero Data Retention: CDN media and application-managed storage have separate policies.
- Fal LTX-2.3 and LTX-2.5 Fast image-to-video upload the selected reference image to Fal CDN using the user's Fal key. The upload is configured to expire after one hour. Fal CDN links are publicly accessible during that period; the UI warns users before submission. Do not submit images that should not be shared with Fal.
- ALL AI sends `X-Fal-Object-Lifecycle-Preference` with a seven-day expiry on generated outputs, and a one-hour expiry on uploaded reference images. Fal CDN files are publicly accessible during their retention window. ALL AI downloads fal outputs to private local storage after completion when the user is polling the job. If the app is not running/polling, do not assume the remote URL has already been archived.
- Local video files are removed when the corresponding job is deleted. Back up the mounted volume according to the product's retention policy.

## NVIDIA NIM preview provider

- NVIDIA API Catalog exposes selected NVIDIA-hosted Free Endpoints through the Developer Program, using `https://integrate.api.nvidia.com/v1` and OpenAI-compatible chat completions.
- The current Nemotron 3.5 Lightning 30B A3B model page reports its Free Endpoint as available. Rate limits vary by model and account; NVIDIA directs users to the API Catalog UI for their own limits rather than publishing one universal quota.
- NVIDIA states that Developer Program access is for prototyping, research, development and testing, not production. Its hosted preview terms warn that prompts and outputs may be logged and used to improve products. Do not send confidential or sensitive data.
- Save an NVIDIA API key in Settings → Connected Providers. The catalog marks the endpoint as limited-free and beta; it is not eligible for automatic routing.

## SambaCloud free-tier provider

- SambaCloud is connected through the OpenAI-compatible API at `https://api.sambanova.ai/v1`.
- The current no-card free tier documents `gpt-oss-120b` and `gemma-4-31B-it) at 20 RPM, 20 requests/day, and 200,000 tokens/day per model.
- These models are preview offerings; model availability and quotas can change. The directory marks them as limited-free and requires one-turn usage acknowledgement. Do not enable automatic routing for them.
- Save a SambaCloud API key in Settings → Connected Providers. Higher service tiers or changes to the provider account may be billable; review the provider dashboard before use.

## Verification

Run locally:

```bash
bun install --frozen-lockfile
bun run lint
bun run test
bun run build
```

GitHub Actions runs the same TypeScript, regression-test, and production-build checks on branch pushes and pull requests.

The automated tests mock provider HTTP responses. They verify payload shapes, routing policy, URL restrictions, signed-media tokens, upload flow, and rate limits; they do not prove that a real provider account has credits or that a live generation succeeds.
