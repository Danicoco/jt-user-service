# Synthetic recovery regression tests

These tests exercise the candidate legacy and recovery-v2 reset handlers against disposable records. They explicitly accept only `mongodb://database:27017/jamestown_auth_test` and must never be pointed at a production database. Mail and unrelated dependencies are simulated.

With a local Docker network named `jamestown-isolated-staging_staging` containing a synthetic MongoDB container with network alias `database`, and Node dependencies installed locally, run from the repository root:

```sh
docker run --rm --network jamestown-isolated-staging_staging --read-only \
  --cap-drop ALL --security-opt no-new-privileges \
  -e STAGING_DATABASE_URL=mongodb://database:27017/jamestown_auth_test \
  -e NODE_PATH=/deps/node_modules \
  -v "$PWD:/candidate:ro" -v "$PWD/node_modules:/deps/node_modules:ro" \
  -w /candidate node:22-alpine npm run test:recovery:synthetic
```

The tests check single-use reset codes, stored password hashes, session-version increments, and records with null or missing versions. A passing result does not validate production data, provider delivery, all account states, or a deployed service.
