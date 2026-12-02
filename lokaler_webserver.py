import http.server
import html
import os
import ssl
from urllib.parse import quote, urlsplit

server_address = ("0.0.0.0", 8443)  # Port 443 benötigt Admin-Rechte
root_directory = os.path.dirname(os.path.abspath(__file__))


class AppDirectoryHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=root_directory, **kwargs)

    def do_GET(self):
        if urlsplit(self.path).path != "/":
            return super().do_GET()

        with os.scandir(root_directory) as entries:
            directories = sorted(
                entry.name
                for entry in entries
                if entry.is_dir(follow_symlinks=False)
                and not entry.name.startswith(".")
                and entry.name != "__pycache__"
            )
        links = "\n".join(
            f'<li><a href="/{quote(name)}/">{html.escape(name)}</a></li>'
            for name in directories
        )
        page = f"""<!doctype html>
<html lang="de">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Apps</title>
  <style>
    body {{ max-width: 720px; margin: 2rem auto; padding: 0 1rem; font: 1rem/1.5 system-ui, sans-serif; }}
    li {{ margin: .6rem 0; }}
    a {{ display: inline-block; padding: .35rem 0; }}
  </style>
</head>
<body>
  <h1>Apps</h1>
  <ul>{links or "<li>Keine Apps gefunden.</li>"}</ul>
</body>
</html>"""
        content = page.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)


httpd = http.server.HTTPServer(server_address, AppDirectoryHandler)

context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain(
    certfile=os.path.join(root_directory, "cert.pem"),
    keyfile=os.path.join(root_directory, "key.pem"),
)
httpd.socket = context.wrap_socket(httpd.socket, server_side=True)

print("Server läuft auf https://localhost:8443")
httpd.serve_forever()
