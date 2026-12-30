# DataScope Makefile —— 开发与构建入口（规格见需求文档 10.1）
SHELL          := /bin/bash
.SHELLFLAGS    := -eu -o pipefail -c

GO             ?= go
NPM            ?= npm
MAKE           ?= make

MODULE         := datascope
BIN_DIR        := bin
WEB_DIR        := web
WEB_DIST       := $(WEB_DIR)/dist
WEB_INDEX      := $(WEB_DIST)/index.html
CHECK_DIST_FLAGS ?=

# 动态探测本机目标；外部传入 GOOS/GOARCH 时尊重外部值（CI 用法）
GOOS           ?= $(shell $(GO) env GOOS)
GOARCH         ?= $(shell $(GO) env GOARCH)
export CGO_ENABLED := 0

BIN_EXT        := $(if $(filter windows,$(GOOS)),.exe,)
BINARY         := $(BIN_DIR)/$(MODULE)-$(GOOS)-$(GOARCH)$(BIN_EXT)

VERSION        ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)
BUILD_DATE     := $(shell date -u +%Y-%m-%dT%H:%M:%SZ)
LDFLAGS        := -s -w -X main.version=$(VERSION) -X main.buildDate=$(BUILD_DATE)

.DEFAULT_GOAL  := help
.PHONY: help dev web build release build-all check-dist test lint format tidy vendor init run clean

help: ## 显示所有可用目标
	@echo "DataScope（目标：$(GOOS)/$(GOARCH)，CGO_ENABLED=0）"
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-14s\033[0m %s\n", $$1, $$2}'

dev: ## 并行启动 Go 服务(:9100)与 Vite 开发服务器(:5173，/api 代理到 Go)
	@trap 'kill 0' INT TERM EXIT; \
	$(GO) run . serve & \
	(cd $(WEB_DIR) && $(NPM) run dev) & \
	wait || true

web: ## 构建前端单文件到 web/dist/index.html（首次自动 npm install）
	@if [ ! -d $(WEB_DIR)/node_modules ]; then (cd $(WEB_DIR) && $(NPM) install); fi
	cd $(WEB_DIR) && $(NPM) run build
	@$(MAKE) --no-print-directory check-dist

build: $(WEB_INDEX) ## 编译当前机器目标（自动探测 GOOS/GOARCH）
	@$(MAKE) --no-print-directory check-dist || echo "[build] ⚠ 前端产物检查未通过，继续编译（见上方提示）"
	@mkdir -p $(BIN_DIR)
	$(GO) build -trimpath -ldflags "$(LDFLAGS)" -o $(BINARY) .
	@echo "[build] -> $(BINARY) (version=$(VERSION))"

$(WEB_INDEX):
	@echo "[build] 未找到前端产物，先执行 make web"
	@$(MAKE) --no-print-directory web

release: web build ## 发布前完整自检：前端构建 + 编译 + 严格产物检查
	@$(MAKE) --no-print-directory check-dist CHECK_DIST_FLAGS=--strict

build-all: ## 交叉编译 linux-amd64 与 linux-arm64（发布用）
	$(MAKE) build GOOS=linux GOARCH=amd64
	$(MAKE) build GOOS=linux GOARCH=arm64

check-dist: ## 检查前端产物：存在、无外链、无 oklch()、是否过期
	@node $(WEB_DIR)/scripts/check-dist.mjs $(CHECK_DIST_FLAGS)

test: ## go test + vitest
	$(GO) test ./...
	cd $(WEB_DIR) && $(NPM) run test

lint: ## go vet + golangci-lint（未安装则跳过）+ 前端类型检查
	$(GO) vet ./...
	@if command -v golangci-lint >/dev/null 2>&1; then golangci-lint run; \
	else echo "[lint] golangci-lint 未安装，跳过。安装：go install github.com/golangci/golangci-lint/cmd/golangci-lint@latest"; fi
	cd $(WEB_DIR) && $(NPM) run lint

format: ## gofmt
	$(GO) fmt ./...

tidy: ## go mod tidy + npm install
	$(GO) mod tidy
	cd $(WEB_DIR) && $(NPM) install

vendor: ## 生成 vendor 目录，供内网离线构建
	$(GO) mod tidy
	$(GO) mod vendor

init: ## 生成 config.json（默认监听 0.0.0.0:9100，自动生成 secret_key）
	$(GO) run . init

run: build ## 编译并运行本机二进制
	./$(BINARY) serve

clean: ## 清理构建产物（保留 node_modules）
	rm -rf $(BIN_DIR) $(WEB_DIST)
	@mkdir -p $(WEB_DIST) && touch $(WEB_DIST)/.gitkeep
