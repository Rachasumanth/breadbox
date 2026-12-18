## What & why

<!-- One or two sentences describing the change and the problem it solves. -->

## Type

- [ ] Catalog part (datasheet link: …)
- [ ] Verifier rule / deterministic fix (bench case added)
- [ ] Simulation model / board support (golden test added)
- [ ] Agent tool / UI / docs / infra
- [ ] Bug fix

## Verification

- [ ] `npm test` passes
- [ ] `npm run typecheck && npm run typecheck:web` clean
- [ ] `npm run bench` gate passes (if verifiers/catalog changed)
- [ ] `npm run catalog:validate` passes (if catalog changed)
- [ ] No secrets / `.env` / student data included
- [ ] License boundary respected (`cloud/*` is proprietary, no AGPL imports there)

## Notes for reviewers

<!-- Screenshots, diagnostics output, datasheet citations, open questions. -->
