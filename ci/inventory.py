"""Temporary collection and independently verified HTTP receipts for GTK."""
import base64
import json
import secrets
from itertools import count

orders = count(1)


def check_auth(request, publish):
    credentials = "demo:secret-value".encode("utf-8")
    expected = {
        "/basic": "Basic " + base64.b64encode(credentials).decode(),
        "/bearer": "Bearer token-value",
    }
    if request.path not in expected or request.headers.get_all("Authorization") != [expected[request.path]]:
        publish("failed", "Unexpected authentication")
        return request.reply(401, "error", "denied")
    nonce = secrets.token_hex(4)
    request.reply(200, nonce, "authorized")
    publish(request.path[1:], nonce)


def check_order(request, publish):
    label = request.path.split("/")[-1]
    if (label not in ["London", "Rome"]
            or request.headers.get_all("X-Entry") != ["edited"]
            or request.headers.get_all("X-Scope") != ["folder"]
            or request.headers.get_all("X-Region") != ["request"]
            or "X-Disabled" in request.headers
            or request.rfile.read(int(request.headers.get("Content-Length", 0))) !=
               ('{"city":"' + label + '","items":3}').encode()):
        publish("failed", "Collection variable mismatch")
        return request.reply(422, "error", "invalid")
    nonce = secrets.token_hex(5)
    number = next(orders)
    request.reply(422 if number == 4 else 201, nonce, label)
    publish("order-" + str(number), label)
    publish(label, nonce)
    print("PASS collection scopes", label)


def prepare(directory, base):
    root = directory / "workspace"
    folder = root / "Orders"
    folder.mkdir(parents=True)
    (root / "environments").mkdir()
    (root / "bruno.json").write_text(json.dumps({"version": "1", "name": "Inventory",
        "type": "collection", "ignore": ["ignored.bru"]}))
    (root / "collection.bru").write_text("vars:pre-request {\n  scope: collection\n  count: 3\n}\n")
    (folder / "folder.bru").write_text("meta {\n  name: Orders\n  seq: 1\n  tags: [\n    daily\n  ]\n}\n\n"
                                       "vars:pre-request {\n  scope: folder\n  region: parent\n}\n")
    for name, city in [("Local", "Paris"), ("Staging", "Rome")]:
        (root / "environments" / (name + ".bru")).write_text(
            "vars {\n  city: " + city + "\n  host: " + base + "\n  path: {{host}}/inventory\n"
            "  scope: environment\n  region: default\n  ~off: ignored\n}\n")
    (folder / "order.bru").write_text("""meta {
  name: Create order
  type: http
  seq: 1
  tags: [
    smoke
  ]
}

post {
  url: {{path}}/{{city}}
  body: json
  auth: inherit
}

headers {
  X-Entry: original
  X-Scope: {{scope}}
  X-Region: {{region}}
  ~X-Disabled: {{unavailable}}
}

body:json {
  {"city":"{{city}}","items":{{count}}}
}

vars:pre-request {
  region: request
}

assert {
  res.status: eq 201
  res.body.reply: isString
  res.headers["bruno-id"]: isDefined
  ~res.status: eq 500
}
""")
    for seq, mode in enumerate(["basic", "bearer", "ignored"], 1):
        fields = "  username: demo\n  password: secret-value" if mode == "basic" else "  token: token-value"
        (root / (mode + ".bru")).write_text(
            "meta {\n  name: " + mode.title() + " access\n  type: http\n  seq: " + str(seq) +
            "\n}\n\nget {\n  url: " + base + "/" + mode + "\n  body: none\n  auth: " +
            mode + "\n}\n\nauth:" + mode + " {\n" + fields + "\n}\n")
