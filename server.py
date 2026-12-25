"""Local development server. Run: python server.py, then open http://localhost:8000
See README.md for tests. Online play needs the real server: see server/README.md."""
import http.server

PORT = 8000

Handler = http.server.SimpleHTTPRequestHandler
Handler.extensions_map['.wasm'] = 'application/wasm'

# Threaded so the 7 MB Stockfish file doesn't block other requests; bound to this machine only.
with http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler) as httpd:
    print(f"Serving at http://localhost:{PORT}")
    httpd.serve_forever()
