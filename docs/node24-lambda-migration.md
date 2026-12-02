# Node.js 24 Lambda migration

AWS Health identifies six functions in us-east-1. This branch prepares configuration and build changes only. Do not merge before staging and production runtime migration are validated; merging the true-dev workflow triggers a deployment.

## Before any change
- Verify AWS account and region, current runtime, architecture, handler, revision ID, code hash, aliases, published versions, layers and event source mappings. Record safe configuration metadata without environment secrets.
- Run radio and social API tests on Node 24; rebuild native dependencies for Lambda Linux and function architecture. Check TLS/database connections and SDK compatibility.
- Confirm legacy stashbox-radio-api-dev ownership and traffic before upgrading or retiring it. Do not delete it without separate approval.

## Development rollout
Upgrade one function at a time, wait for successful update, and verify application health before continuing:
- stashbox-radio-api-dev-v2
- stashbox-radio-api-dev
- stashbox-social-api-dev
- stashbox-social-chatgpt-import-worker-dev
- stashbox-social-publish-worker-dev

Social functions are CloudFormation managed; use reviewed stack change set from updated template and inspect changes before execution. Avoid manually creating drift. Check imports and publishing using non-public test content; do not publish real posts during tests. Verify queues, schedules and failure metrics.

Radio runtime update (authorized operator, after compatibility tests): use aws lambda update-function-configuration --function-name NAME --runtime nodejs24.x --revision-id REVISION --region us-east-1, then aws lambda wait function-updated. Check aliases and qualified integrations separately. If failures occur, stop and restore previous runtime/code and alias routing using recorded state.

## Production
Only after development regression checks pass: migrate stashbox-radio-api-prod-v2, verify public playback/API, authentication, Song CMS, Ads CMS, Visual Experience CMS and database connectivity. Keep existing deployment identity safeguards. Coordinate the runtime change with the updated deployment workflows; old workflows expect 22 and new workflows expect 24.

## Closure
Inspect all regions and published versions for Node 22, including aliases. Confirm the six AWS Health entities resolve after the dashboard refresh. Elettro OS and AR are outside this event's scope. No live AWS changes were made by preparing this branch.
