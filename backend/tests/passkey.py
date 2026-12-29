"""A passkey in software: makes the same signed messages a real one sends."""
import hashlib
import json
import os
import struct
from base64 import urlsafe_b64decode, urlsafe_b64encode

import cbor2
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec, padding, rsa

ORIGIN, RP_ID = "http://localhost:5173", "localhost"
ES256, RS256 = -7, -257


def b64(raw):
    return urlsafe_b64encode(raw).rstrip(b"=").decode()


class Passkey:
    def __init__(self, alg=ES256, credential_id=None):
        self.alg, self.id, self.uses = alg, credential_id or os.urandom(32), 0
        if alg == ES256:
            self.key = ec.generate_private_key(ec.SECP256R1())
        else:
            self.key = rsa.generate_private_key(public_exponent=65537, key_size=2048)

    def _public_key(self):
        n = self.key.public_key().public_numbers()
        if self.alg == ES256:
            return {1: 2, 3: ES256, -1: 1, -2: n.x.to_bytes(32, "big"), -3: n.y.to_bytes(32, "big")}
        return {1: 3, 3: RS256, -1: n.n.to_bytes(256, "big"), -2: n.e.to_bytes(3, "big")}

    def _client_data(self, kind, options):
        return json.dumps({"type": kind, "challenge": options["challenge"], "origin": ORIGIN}).encode()

    def _auth_data(self, flags):
        self.uses += 1
        return hashlib.sha256(RP_ID.encode()).digest() + bytes([flags]) + struct.pack(">I", self.uses)

    def _wrap(self, response):
        return {"id": b64(self.id), "rawId": b64(self.id), "type": "public-key", "response": response}

    def create(self, options):
        offered = [p["alg"] for p in options["pubKeyCredParams"]]
        assert self.alg in offered, f"the site does not accept this kind of passkey ({self.alg}): {offered}"
        auth = self._auth_data(0x45) + bytes(16) + struct.pack(">H", len(self.id)) + self.id + cbor2.dumps(self._public_key())
        return self._wrap({
            "clientDataJSON": b64(self._client_data("webauthn.create", options)),
            "attestationObject": b64(cbor2.dumps({"fmt": "none", "attStmt": {}, "authData": auth})),
            "transports": ["internal"],
        })

    def sign_in(self, options):
        client, auth = self._client_data("webauthn.get", options), self._auth_data(0x05)
        signed = auth + hashlib.sha256(client).digest()
        if self.alg == ES256:
            sig = self.key.sign(signed, ec.ECDSA(hashes.SHA256()))
        else:
            sig = self.key.sign(signed, padding.PKCS1v15(), hashes.SHA256())
        return self._wrap({"clientDataJSON": b64(client), "authenticatorData": b64(auth), "signature": b64(sig), "userHandle": None})


def sign_up(c, username, key):
    options = c.post("/api/webauthn/signup-options", json={"username": username})
    if options.status_code != 200:
        return options
    return c.post("/api/webauthn/signup", json=key.create(options.get_json()))
