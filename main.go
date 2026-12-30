package main

import (
	"context"
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"runtime"
	"strings"
	"syscall"
	"time"

	"datascope/internal/config"
	"datascope/internal/cryptox"
	"datascope/internal/server"
	"datascope/internal/store"
)

// version and buildDate are injected via -ldflags.
var (
	version   = "dev"
	buildDate = "unknown"
)

//go:embed all:web/dist
var webDist embed.FS

func main() {
	os.Exit(run(os.Args[1:]))
}

func usage() {
	fmt.Fprint(os.Stderr, `DataScope —— 数据库数据预览与轻量编辑平台

用法:
  datascope [serve] [--config <path>]   启动服务（默认读取 ./config.json，不存在时自动生成）
  datascope init [--config <path>] [--force]   生成配置文件
  datascope migrate [--config <path>]   执行元数据库迁移
  datascope version                     输出版本信息
`)
}

func run(args []string) int {
	cmd := "serve"
	configPath := "config.json"
	force := false
	for i := 0; i < len(args); i++ {
		a := args[i]
		switch {
		case a == "init" || a == "serve" || a == "version" || a == "migrate":
			cmd = a
		case a == "--config" || a == "-c":
			if i+1 >= len(args) {
				fmt.Fprintln(os.Stderr, "参数 --config 缺少路径")
				return 2
			}
			i++
			configPath = args[i]
		case strings.HasPrefix(a, "--config="):
			configPath = strings.TrimPrefix(a, "--config=")
		case a == "--force" || a == "-f":
			force = true
		case a == "-h" || a == "--help":
			usage()
			return 0
		case a == "--version":
			cmd = "version"
		default:
			fmt.Fprintf(os.Stderr, "未知参数: %s\n", a)
			usage()
			return 2
		}
	}

	switch cmd {
	case "version":
		fmt.Printf("datascope %s (built %s, %s, %s/%s)\n", version, buildDate, runtime.Version(), runtime.GOOS, runtime.GOARCH)
		return 0
	case "init":
		return cmdInit(configPath, force)
	case "migrate":
		return cmdMigrate(configPath)
	default:
		return cmdServe(configPath)
	}
}

func initLogger(level string) {
	lv := slog.LevelInfo
	switch strings.ToLower(level) {
	case "debug":
		lv = slog.LevelDebug
	case "warn", "warning":
		lv = slog.LevelWarn
	case "error":
		lv = slog.LevelError
	}
	h := slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: lv})
	slog.SetDefault(slog.New(h))
}

func cmdInit(configPath string, force bool) int {
	if _, err := os.Stat(configPath); err == nil && !force {
		fmt.Fprintf(os.Stderr, "配置文件已存在: %s（如需覆盖请追加 --force）\n", configPath)
		return 1
	}
	cfg, err := config.Default()
	if err != nil {
		fmt.Fprintln(os.Stderr, "生成配置失败:", err)
		return 1
	}
	if err := config.WriteFile(configPath, cfg); err != nil {
		fmt.Fprintln(os.Stderr, "写入配置失败:", err)
		return 1
	}
	fmt.Printf("已生成配置文件: %s\n", configPath)
	return 0
}

func cmdMigrate(configPath string) int {
	cfg, _, err := config.Load(configPath, false)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	st, err := store.Open(cfg.DBFile)
	if err != nil {
		fmt.Fprintln(os.Stderr, "迁移失败:", err)
		return 1
	}
	_ = st.Close()
	fmt.Println("元数据库迁移完成:", cfg.DBFile)
	return 0
}

func cmdServe(configPath string) int {
	server.Version = version
	cfg, created, err := config.Load(configPath, true)
	if err != nil {
		fmt.Fprintln(os.Stderr, "加载配置失败:", err)
		return 1
	}
	initLogger(cfg.LogLevel)
	if created {
		slog.Info("已生成默认配置文件（含随机 secret_key，请妥善保管）", "module", "init", "config", configPath)
	}
	if err := cfg.Validate(); err != nil {
		fmt.Fprintln(os.Stderr, "配置校验失败:", err)
		return 1
	}
	st, err := store.Open(cfg.DBFile)
	if err != nil {
		fmt.Fprintln(os.Stderr, "打开元数据库失败:", err)
		return 1
	}
	defer st.Close()
	if err := seedAdmin(st); err != nil {
		slog.Error("初始化管理员失败", "module", "init", "error", err.Error())
		return 1
	}
	webFS, err := fs.Sub(webDist, ".")
	if err != nil {
		fmt.Fprintln(os.Stderr, "加载前端资源失败:", err)
		return 1
	}
	srv := server.New(cfg, st, webFS)
	defer srv.Close()

	addr := net.JoinHostPort(cfg.Host, fmt.Sprintf("%d", cfg.Port))
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		fmt.Fprintln(os.Stderr, "监听失败:", err)
		return 1
	}
	httpSrv := &http.Server{
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
	}
	slog.Info("DataScope 服务已启动", "module", "server", "addr", addr, "config", configPath, "db", cfg.DBFile, "version", version)

	errCh := make(chan error, 1)
	go func() {
		if err := httpSrv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
		close(errCh)
	}()

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	select {
	case <-ctx.Done():
		slog.Info("收到退出信号，开始优雅关闭", "module", "server")
	case err := <-errCh:
		if err != nil {
			slog.Error("HTTP 服务异常退出", "module", "server", "error", err.Error())
			return 1
		}
		return 0
	}
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := httpSrv.Shutdown(shutdownCtx); err != nil {
		slog.Warn("优雅关闭超时，强制关闭", "module", "server", "error", err.Error())
		_ = httpSrv.Close()
	}
	srv.Close()
	slog.Info("服务已停止", "module", "server")
	return 0
}

func seedAdmin(st *store.Store) error {
	n, err := st.CountUsers()
	if err != nil {
		return err
	}
	if n > 0 {
		return nil
	}
	hash, err := cryptox.HashPassword("admin@1234")
	if err != nil {
		return err
	}
	u := &store.User{Username: "admin", PasswordHash: hash, DisplayName: "管理员", Role: "admin", Enabled: true}
	if err := st.CreateUser(context.Background(), u); err != nil {
		return err
	}
	slog.Info("已初始化内置管理员账号 admin（初始密码 admin@1234，请登录后尽快修改）", "module", "init")
	return nil
}
