"""Offline assembly/checking of the v1.1.2 native compiler. See REPRODUCE.md."""

import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import struct
import subprocess
import sys


# This path is embedded in the pinned ELF bytes. It is not a configurable pin.
LOADER = b"/home/user/tmp/nc-7FDRlI/ld.so\0"


def sha256(payload):
    return hashlib.sha256(payload).hexdigest()


def hashes(root):
    if root.resolve() != root or not root.is_dir():
        raise ValueError("Use a canonical absolute compiler directory")
    tree = hashlib.sha256()

    def walk(folder, prefix):
        for path in sorted(folder.iterdir()):
            name = prefix + path.name
            info = path.lstat()
            if stat.S_ISDIR(info.st_mode):
                tree.update(f"d\0{name}\0".encode())
                walk(path, name + "/")
            elif stat.S_ISREG(info.st_mode) and not info.st_mode & 0o6000:
                tree.update(f"f\0{name}\0{info.st_mode & 0o777}\0{sha256(path.read_bytes())}\0".encode())
            else:
                raise ValueError("Compiler tree requires regular files and directories without set-ID modes")

    walk(root, "")
    return {"compilerSha256": sha256((root / "bin/gcc").read_bytes()), "sysrootSha256": tree.hexdigest()}


def patch_interpreter(path):
    data = bytearray(path.read_bytes())
    if data[:6] != b"\x7fELF\x02\x01":
        raise ValueError("Expected a little-endian ELF64 executable")
    start = struct.unpack_from("<Q", data, 32)[0]
    size, count = struct.unpack_from("<HH", data, 54)
    for index in range(count):
        at = start + index * size
        if struct.unpack_from("<I", data, at)[0] != 3:  # PT_INTERP
            continue
        offset = struct.unpack_from("<Q", data, at + 8)[0]
        length = struct.unpack_from("<Q", data, at + 32)[0]
        if len(LOADER) > length:
            offset = len(data)
            data.extend(LOADER)
            for field, value in [(8, offset), (32, len(LOADER)), (40, len(LOADER))]:
                struct.pack_into("<Q", data, at + field, value)
        else:
            data[offset:offset + length] = LOADER + b"\0" * (length - len(LOADER))
    path.write_bytes(data)


def prepare(headers, root):
    # Run inside the disposable Ubuntu environment described in REPRODUCE.md.
    # Never run the fixture cache owner: it can remove abandoned compiler trees.
    if not (headers / "node.h").is_file():
        raise ValueError("Supply the Node 24.21.0 include/node directory")
    root.mkdir()  # Refuse existing output; never modify the retained compiler.
    for name in ["bin", "lib", "runtime", "include/gcc", "sysroot/usr/lib", "sysroot/usr/include"]:
        (root / name).mkdir(parents=True, exist_ok=True)
    files = {
        "bin/gcc": "/usr/bin/x86_64-linux-gnu-gcc-13",
        "bin/cc1": "/usr/libexec/gcc/x86_64-linux-gnu/13/cc1",
        "bin/collect2": "/usr/libexec/gcc/x86_64-linux-gnu/13/collect2",
        "bin/as": "/usr/bin/x86_64-linux-gnu-as",
        "bin/ld": "/usr/bin/x86_64-linux-gnu-ld.bfd",
        "ld.so": "/usr/lib/x86_64-linux-gnu/ld-linux-x86-64.so.2",
    }
    for name in ["libgcc.a", "libgcc_eh.a", "crtbeginT.o", "crtend.o"]:
        files[f"lib/{name}"] = f"/usr/lib/gcc/x86_64-linux-gnu/13/{name}"
    for name in ["crt1.o", "crti.o", "crtn.o", "libc.a"]:
        files[f"sysroot/usr/lib/{name}"] = f"/usr/lib/x86_64-linux-gnu/{name}"
    for target, source in files.items():
        shutil.copy(Path(source).resolve(), root / target)

    visited = set()

    def copy_needed(path):
        dynamic = subprocess.check_output(["readelf", "-d", str(path)], text=True)
        for name in re.findall(r"\(NEEDED\).*?\[([^]]+)\]", dynamic):
            if name in visited:
                continue
            visited.add(name)
            target = root / "runtime" / name
            shutil.copy((Path("/usr/lib/x86_64-linux-gnu") / name).resolve(), target)
            copy_needed(target)

    for name in ["gcc", "cc1", "as", "ld", "collect2"]:
        path = root / "bin" / name
        copy_needed(path)
        patch_interpreter(path)
    for source, target in [("/usr/lib/gcc/x86_64-linux-gnu/13/include", "include/gcc"),
                           ("/usr/include", "sysroot/usr/include")]:
        shutil.copytree(source, root / target, dirs_exist_ok=True, copy_function=shutil.copy)
    node = root / "sysroot/usr/include/node"
    if node.exists():
        shutil.rmtree(node)
    shutil.copytree(headers, node, copy_function=shutil.copy)
    specs = root / "bin/specs"
    specs.write_bytes(b"*native_bootstrap:\n%{!fno-ident:-fno-ident}\n\n")
    # The release fixture ran with umask 0002; modes are part of the tree hash.
    specs.chmod(0o664)


def main():
    if len(sys.argv) == 3 and sys.argv[1] == "check":
        root = Path(os.path.abspath(sys.argv[2]))
    elif len(sys.argv) == 4 and sys.argv[1] == "prepare":
        root = Path(os.path.abspath(sys.argv[3]))
        prepare(Path(sys.argv[2]).resolve(), root)
    else:
        raise ValueError("Usage: python3 tools/native-compiler.py check <tree> OR prepare <node-headers> <new-tree>")
    actual = hashes(root)
    print(json.dumps(actual), flush=True)
    pin = json.loads((Path(__file__).resolve().parent.parent / "reproduction.json").read_text())["image"]["config"]["nativeCompiler"]
    if any(actual[name] != pin[name] for name in actual):
        raise ValueError("Native compiler release pins differ; this is not the release toolchain")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
