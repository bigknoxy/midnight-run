#!/usr/bin/env python3
"""Static server for MIDNIGHT RUN - sends no-store so updates are never cached."""
import http.server, socketserver, os
os.chdir(os.path.dirname(os.path.abspath(__file__)))
class H(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control','no-store, no-cache, must-revalidate, max-age=0')
        self.send_header('Pragma','no-cache')
        super().end_headers()
    def log_message(self, fmt, *a):
        pass
socketserver.TCPServer.allow_reuse_address = True
with socketserver.TCPServer(('0.0.0.0', 8090), H) as httpd:
    httpd.serve_forever()
