"""Minimal reader and writer for binary glTF. Standard library and numpy only."""
import json
import struct

import numpy as np

TYPES = {5120: "i1", 5121: "u1", 5122: "i2", 5123: "u2", 5125: "u4", 5126: "f4"}
SIZE = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


class Reader:
    def __init__(self, path):
        data = open(path, "rb").read()
        n = struct.unpack_from("<I", data, 12)[0]
        self.json = json.loads(data[20 : 20 + n])
        self.bin = data[28 + n :]

    def view(self, i):
        v = self.json["bufferViews"][i]
        o = v.get("byteOffset", 0)
        return self.bin[o : o + v["byteLength"]]

    def _read(self, view, offset, ctype, count, width):
        v = self.json["bufferViews"][view]
        dt = np.dtype("<" + TYPES[ctype])
        o = v.get("byteOffset", 0) + offset
        stride = v.get("byteStride", 0)
        if stride and stride != dt.itemsize * width:
            return np.stack([np.frombuffer(self.bin, dt, width, o + k * stride) for k in range(count)])
        return np.frombuffer(self.bin, dt, count * width, o).reshape(count, width).copy()

    def accessor(self, i):
        a = self.json["accessors"][i]
        w, n, t = SIZE[a["type"]], a["count"], a["componentType"]
        r = self._read(a["bufferView"], a.get("byteOffset", 0), t, n, w) if "bufferView" in a else np.zeros((n, w), "<" + TYPES[t])
        s = a.get("sparse")
        if s:
            at = self._read(s["indices"]["bufferView"], s["indices"].get("byteOffset", 0), s["indices"]["componentType"], s["count"], 1)[:, 0]
            r[at] = self._read(s["values"]["bufferView"], s["values"].get("byteOffset", 0), t, s["count"], w)
        return r


class Writer:
    def __init__(self):
        self.json = {"asset": {"version": "2.0", "generator": "SPEC avatar export"}, "accessors": [], "bufferViews": []}
        self.parts, self.length = [], 0
        self.seen = {}

    def view(self, data, **extra):
        data = bytes(data)
        pad = -len(data) % 4
        self.json["bufferViews"].append({"buffer": 0, "byteOffset": self.length, "byteLength": len(data), **extra})
        self.parts.append(data + b"\0" * pad)
        self.length += len(data) + pad
        return len(self.json["bufferViews"]) - 1

    def accessor(self, a, kind, bounds=False, sparse=False, target=None):
        a = np.ascontiguousarray(a)
        if a.ndim == 1:
            a = a[:, None]
        ctype = next(k for k, v in TYPES.items() if np.dtype("<" + v) == a.dtype)
        key = (kind, ctype, a.shape, a.tobytes())
        if key in self.seen:
            return self.seen[key]
        acc = {"componentType": ctype, "count": len(a), "type": kind}
        if bounds:
            acc["min"], acc["max"] = a.min(0).tolist(), a.max(0).tolist()
        used = np.flatnonzero(np.any(a != 0, 1)) if sparse else None
        if sparse and len(used) < len(a) * 0.7:
            if len(used):  # all zero needs no data at all
                it = np.uint16 if len(a) < 65536 else np.uint32
                acc["sparse"] = {
                    "count": len(used),
                    "indices": {"bufferView": self.view(used.astype(it).tobytes()), "componentType": 5123 if it is np.uint16 else 5125},
                    "values": {"bufferView": self.view(a[used].tobytes())},
                }
        else:
            acc["bufferView"] = self.view(a.tobytes(), **({"target": target} if target else {}))
        self.json["accessors"].append(acc)
        self.seen[key] = len(self.json["accessors"]) - 1
        return self.seen[key]

    def delta(self, d, bits):
        """Shape displacement as whole numbers of 1/32767 m (0.03 mm) or, for normals, 1/127"""
        t, top = (np.int16, 32767) if bits == 16 else (np.int8, 127)
        q = np.clip(np.round(d * top), -top, top).astype(t)
        key = ("delta", q.shape, bits, q.tobytes())
        if key in self.seen:
            return self.seen[key]
        ctype = 5122 if bits == 16 else 5120
        acc = {"componentType": ctype, "normalized": True, "count": len(q), "type": "VEC3", "min": q.min(0).tolist(), "max": q.max(0).tolist()}
        used = np.flatnonzero(np.any(q != 0, 1))
        if len(used):
            it = np.uint16 if len(q) < 65536 else np.uint32
            acc["sparse"] = {
                "count": len(used),
                "indices": {"bufferView": self.view(used.astype(it).tobytes()), "componentType": 5123 if it is np.uint16 else 5125},
                "values": {"bufferView": self.view(q[used].tobytes())},
            }
        self.json["accessors"].append(acc)
        self.seen[key] = len(self.json["accessors"]) - 1
        return self.seen[key]

    def image(self, data, mime, name):
        self.json.setdefault("images", []).append({"bufferView": self.view(data), "mimeType": mime, "name": name})
        return len(self.json["images"]) - 1

    def save(self, path):
        self.json["buffers"] = [{"byteLength": self.length}]
        j = json.dumps(self.json, separators=(",", ":")).encode()
        j += b" " * (-len(j) % 4)
        body = b"".join(self.parts)
        with open(path, "wb") as f:
            f.write(struct.pack("<III", 0x46546C67, 2, 28 + len(j) + len(body)))
            f.write(struct.pack("<II", len(j), 0x4E4F534A) + j)
            f.write(struct.pack("<II", len(body), 0x004E4942) + body)
        return 28 + len(j) + len(body)
