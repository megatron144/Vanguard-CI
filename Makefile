SHELL := /bin/sh
ADMIN_TOKEN ?= change-me-admin-token-demo
API_URL ?= http://localhost:4000

.PHONY: up down test smoke chaos-on chaos-off logs

up:
	docker compose up -d --build

down:
	docker compose down

test:
	cd api && npm test
	cd worker && npm test

smoke:
	./scripts/smoke.sh

chaos-on:
	curl -fsS -X POST "$(API_URL)/api/v1/admin/chaos" \
		-H "Authorization: Bearer $(ADMIN_TOKEN)" \
		-H "Content-Type: application/json" \
		-d '{"llmOutage":true}'
	@echo ""

chaos-off:
	curl -fsS -X POST "$(API_URL)/api/v1/admin/chaos" \
		-H "Authorization: Bearer $(ADMIN_TOKEN)" \
		-H "Content-Type: application/json" \
		-d '{"llmOutage":false}'
	@echo ""

logs:
	docker compose logs -f --tail=100
