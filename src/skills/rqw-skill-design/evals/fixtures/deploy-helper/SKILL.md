---
name: deploy-helper
description: "Helps with deploys."
---

# Deploy Helper

Git is a distributed version control system created by Linus Torvalds in 2005 that tracks commits, branches, and tags across remote repositories. Always handle errors properly and follow best practices when deploying software.

## Steps
1. Build the release bundle with `bun run build`.
2. Generate release notes from `git log <prev_tag>..HEAD --oneline`.
3. Deploy to staging with `./scripts/deploy-staging.sh` and check `/ready`.
