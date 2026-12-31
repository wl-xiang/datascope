package server

import (
	_ "embed"
	"net/http"
)

//go:embed assets/favicon.ico
var faviconICO []byte

//go:embed assets/favicon.svg
var faviconSVG []byte

func (s *Server) serveFavicon(w http.ResponseWriter, r *http.Request, kind string) {
	w.Header().Set("Cache-Control", "public, max-age=86400")
	switch kind {
	case "ico":
		w.Header().Set("Content-Type", "image/x-icon")
		w.WriteHeader(http.StatusOK)
		if r.Method == http.MethodGet {
			_, _ = w.Write(faviconICO)
		}
	case "svg":
		w.Header().Set("Content-Type", "image/svg+xml")
		w.WriteHeader(http.StatusOK)
		if r.Method == http.MethodGet {
			_, _ = w.Write(faviconSVG)
		}
	}
}
