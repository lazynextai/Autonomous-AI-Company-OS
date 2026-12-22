.PHONY: setup models dev dashboard test seed agents validate-env worker-resources worker-deploy worker-migrate slop-gate enquiry-demo founder-kit

PY := $(shell [ -x .venv/bin/python ] && echo .venv/bin/python || echo python3)

.PHONY: mapping-check closeout-demo demo company-demo delivery-demo delivery-test delivery-drill delivery-benchmark delivery-ui-test site-test companion-test study-test release-demo owner-demo company-recovery local-test local-api-test preview-demo reviewer-demo delivery-interruption
demo: company-demo owner-demo company-recovery delivery-demo

company-demo:
	node worker/scripts/company-demo.mjs

owner-demo:
	node worker/scripts/owner-demo.mjs

company-recovery:
	node worker/scripts/company-recovery.mjs

enquiry-demo:
	PYTHONPATH=. $(PY) -m verification.experiment --out .delivery/enquiries-$$(date +%Y%m%d-%H%M%S)

founder-kit:
	@dir=.delivery/founder-$$(date +%Y%m%d-%H%M%S) && \
	PYTHONPATH=. $(PY) -m verification.kit --out "$$dir" && \
	PYTHONPATH=. $(PY) scripts/check_founder_kit.py "$$dir" && \
	printf '%s\n' "Open $$dir/Start.html"

.PHONY: order-check order-study order-audit overlap-check overlap-audit
overlap-audit:
	node worker/scripts/overlap-audit.mjs

overlap-check:
	node worker/scripts/overlap-check.mjs

order-check:
	node worker/scripts/order-check.mjs

order-study:
	node worker/scripts/order-check.mjs --study


order-audit:
	node worker/scripts/retry-audit.mjs 3

mapping-check:
	node worker/scripts/mapping-check.mjs

delivery-demo:
	PYTHONPATH=. $(PY) -m verification demo

closeout-demo:
	mkdir -p .delivery
	PYTHONPATH=. $(PY) -m verification.closeout demo --out .delivery/removal-$$(date +%Y%m%d-%H%M%S).html

preview-demo:
	PYTHONPATH=. $(PY) -m verification.rehearsal --out .delivery/routing-$$(date +%Y%m%d-%H%M%S)

reviewer-demo:
	mkdir -p .delivery
	PYTHONPATH=. $(PY) -m verification.reviewer demo --out .delivery/reviewer-$$(date +%Y%m%d-%H%M%S).html

release-demo:
	PYTHONPATH=. $(PY) -m verification.release demo --out .delivery/review-$$(date +%Y%m%d-%H%M%S)

local-test:
	node worker/scripts/local-tests.mjs "$(PY)"

local-api-test:
	node worker/scripts/local-tests.mjs "$(PY)" --api-only

delivery-test:
	PYTHONPATH=. $(PY) -m pytest tests/delivery
	cd worker && node --test test/delivery*.test.mjs test/owner-review.test.mjs

delivery-drill:
	node worker/scripts/delivery-drill.mjs

delivery-interruption:
	PYTHONPATH=. $(PY) scripts/check_interrupted_delivery.py

delivery-benchmark:
	mkdir -p .delivery
	PYTHONPATH=. $(PY) -m verification.benchmark $(if $(wildcard products/accessibility-checker/src/scan_pipeline.js),--checker products/accessibility-checker) --output .delivery/benchmark-$$(date +%Y%m%d-%H%M%S).json

delivery-ui-test:
	npm run build --prefix dashboard
	PYTHONPATH=. $(PY) scripts/check_delivery_dashboard.py

.PHONY: workspace-test
workspace-test:
	cd worker && node --test test/workspace.test.mjs
	PYTHONPATH=. $(PY) -m pytest -q tests/delivery/test_workspace_practice.py tests/delivery/test_workspace_agency.py
	PYTHONPATH=. $(PY) scripts/check_workspace.py --audit

.PHONY: outcome-test
outcome-test:
	PYTHONPATH=. $(PY) -m verification.outcome_tools --check
	node --test worker/test/outcomes.test.mjs worker/test/outcome-groups.test.mjs worker/test/workspace-advice.test.mjs
	PYTHONPATH=. $(PY) scripts/check_outcome_tools.py

site-test: outcome-test
	cd marketing && node --test
	node scripts/slop_gate.mjs
	PYTHONPATH=. $(PY) scripts/check_delivery_site.py
	PYTHONPATH=. $(PY) scripts/check_copy_offline.py
	PYTHONPATH=. $(PY) scripts/check_company_widget.py
	PYTHONPATH=. $(PY) scripts/check_workspace.py --audit

study-test:
	PYTHONPATH=. $(PY) -m pytest tests/delivery/test_study.py
	PYTHONPATH=. $(PY) scripts/check_fieldbook.py

companion-test:
	cd ai-slop-checker && node --test
	cd products/accessibility-checker && node --test
	PYTHONPATH=. $(PY) scripts/check_companion.py

validate-env:
	@echo "Validating .env and API keys..."
	PYTHONPATH=. $(PY) scripts/validate_env.py

setup:
	@bash scripts/setup.sh

models:
	@echo "Brain: Cloudflare Workers AI — Llama-3.3-70b (via the company worker, free)."
	@echo "Needs CLOUDFLARE_API_URL + CLOUDFLARE_API_TOKEN in .env."
	@echo ""
	@echo "Embeddings: Free local sentence-transformers (no API key)"

# Cloudflare resource management (uses CLOUDFLARE_DEPLOY_TOKEN, or API_KEY+EMAIL)
worker-resources:
	@bash -lc 'set -a; . ./.env; set +a; \
		[ -n "$$CLOUDFLARE_DEPLOY_TOKEN" ] && export CLOUDFLARE_API_TOKEN=$$CLOUDFLARE_DEPLOY_TOKEN; \
		cd worker && \
		npx wrangler d1 create ai-company-db && \
		npx wrangler kv namespace create EPHEMERAL && \
		npx wrangler vectorize create company-knowledge --dimensions=384 --metric=cosine && \
		echo "Copy the printed IDs into worker/wrangler.toml"'

worker-migrate:
	@bash -lc 'set -a; . ./.env; set +a; \
		[ -n "$$CLOUDFLARE_DEPLOY_TOKEN" ] && export CLOUDFLARE_API_TOKEN=$$CLOUDFLARE_DEPLOY_TOKEN; \
		node worker/scripts/apply-schema.mjs --remote'

worker-deploy:
	@bash -lc 'set -a; . ./.env; set +a; \
		[ -n "$$CLOUDFLARE_DEPLOY_TOKEN" ] && export CLOUDFLARE_API_TOKEN=$$CLOUDFLARE_DEPLOY_TOKEN; \
		cd worker && npx wrangler deploy'

db-backup:
	@bash scripts/db_backup.sh

.PHONY: storage-check
storage-check:
	@$(PY) scripts/check_storage_privacy.py

.PHONY: archive-check
archive-check:
	@$(PY) -m scripts.check_backup_history

dev:
	PYTHONPATH=. $(PY) scripts/run_agents.py

dashboard:
	cd dashboard && npm run dev

test:
	PYTHONPATH=. $(PY) -m pytest tests/ -v
	cd worker && node --test

seed:
	PYTHONPATH=. $(PY) scripts/seed_knowledge.py

agents:
	PYTHONPATH=. $(PY) scripts/run_agents.py

# Marketing copy regression gate — fails if any user-facing page scores worse
# than the committed baseline in marketing/slop-baseline.json. After an
# intentional copy change, regenerate with: node scripts/slop_gate.mjs --update-baseline
slop-gate:
	@node scripts/slop_gate.mjs
