"""Writes THIRD-PARTY-NOTICES.txt: every open source part inside the apps, with its licence text.

Run from the project folder after changing a dependency:  py tools/notices.py
"""
import json, pathlib, re, subprocess, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
LICENCE = re.compile(r"^(licen[cs]e|copying|notice|unlicense|copyright|ofl)", re.I)
parts, texts = {}, {}  # (group, name, version) -> licence id; compared text -> (text, names)


def run(cmd, cwd=ROOT):
    r = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, encoding="utf-8", shell=isinstance(cmd, str))
    if r.returncode:
        sys.exit(r.stderr[-2000:])
    return r.stdout


def add(group, name, version, licence, folder, authors=()):
    if (group, name, version) in parts:
        return
    parts[group, name, version] = licence or "see text"
    found = [f for f in sorted(folder.iterdir()) if f.is_file() and LICENCE.match(f.name)] if folder else []
    found += [f for d in ("LICENSES", "license", "licenses") if folder and (folder / d).is_dir() for f in sorted((folder / d).iterdir()) if f.is_file()]
    for f in found:
        t = "\n".join(l.rstrip() for l in f.read_text("utf-8", "replace").replace("\ufeff", "").splitlines()).strip()
        flat = re.sub(r"\W+", "", t).lower()
        # The Apache licence comes in many layouts. One copy is enough.
        if flat.startswith("apachelicenseversion20") and "endoftermsandconditions" in flat:
            flat = flat[: flat.index("endoftermsandconditions")]
        texts.setdefault(flat, (t, set()))[1].add(f"{name} {version}")
    if not found:
        missing.append((name, version, licence or "", ", ".join(re.sub(r"\s*<.*?>", "", a) for a in authors)))


missing = []
for package, target in (("memotack-core", "aarch64-linux-android"), ("memotack-desktop", "x86_64-pc-windows-msvc")):
    m = json.loads(run(["cargo", "metadata", "--locked", "--format-version", "1", "--filter-platform", target]))
    by, node = {p["id"]: p for p in m["packages"]}, {n["id"]: n for n in m["resolve"]["nodes"]}
    todo, seen = [p["id"] for p in m["packages"] if p["name"] == package], set()
    while todo:
        i = todo.pop()
        if i in seen:
            continue
        seen.add(i)
        p = by[i]
        if p["source"]:
            add("Rust", p["name"], p["version"], p["license"], pathlib.Path(p["manifest_path"]).parent, p["authors"])
        todo += [d["pkg"] for d in node[i]["deps"] if any(k["kind"] is None for k in d["dep_kinds"])]

for line in run("npm ls --omit=dev --all --parseable", ROOT / "ui").splitlines():
    f = pathlib.Path(line)
    if f.name != "ui":
        p = json.loads((f / "package.json").read_text("utf-8"))
        add("Screens", p["name"], p["version"], p.get("license"), f)

tree = run(".\\\\gradlew.bat -q :app:dependencies --configuration releaseRuntimeClasspath" if sys.platform == "win32" else "./gradlew -q :app:dependencies --configuration releaseRuntimeClasspath", ROOT / "android")
for g, n, v in sorted(set(re.findall(r"--- ([\w.-]+):([\w.-]+):(?:[\w.\[\]{}, -]+ -> )?([\w.-]+)", tree))):
    assert g.startswith(("androidx.", "org.jetbrains", "com.google.guava", "org.jspecify")), f"check the licence of {g}:{n}"
    parts["Android", f"{g}:{n}", v] = "Apache-2.0"

MIT = (ROOT / "LICENSE").read_text("utf-8").split("\n\n", 2)[2].strip()
by_name = lambda n: next(v for v in texts.values() if any(x.split(" ")[0] == n for x in v[1]))
next(v for k, v in texts.items() if k.startswith("apachelicenseversion20"))[1].add("the Android libraries")
for name, version, licence, authors in missing:  # packages that name a licence but ship no text
    if "MIT" in licence:
        texts[name] = (f"MIT License\n\nCopyright (c) {authors or 'the ' + name + ' authors'}\n\n{MIT}", {f"{name} {version}"})
    elif licence == "MPL-2.0":
        next(v for k, v in texts.items() if k.startswith("mozillapubliclicenseversion20"))[1].add(f"{name} {version}")
    elif name == "alloc-stdlib":  # same authors and licence as its companion
        by_name("alloc-no-stdlib")[1].add(f"{name} {version}")
    else:
        sys.exit(f"find the licence text of {name} {version} ({licence})")

out = ["Memotack is built with these open source parts. Thank you to everyone who made them.", "",
       "Memotack does not change them. Source code for each one is available from crates.io, npmjs.com or maven.google.com under the name shown.", ""]
for group in ("Rust", "Screens", "Android"):
    out += [group.upper(), ""] + [f"{n} {v}: {l}" for (g, n, v), l in sorted(parts.items()) if g == group] + [""]
out += ["SQLite, included by libsqlite3-sys, is in the public domain.", "", "LICENCE TEXTS", ""]
for t, names in sorted(texts.values(), key=lambda x: (-len(x[1]), sorted(x[1])[0])):
    out += ["-" * 40, "For " + ", ".join(sorted(names)), "", t, ""]
(ROOT / "THIRD-PARTY-NOTICES.txt").write_text("\n".join(out), "utf-8", newline="\n")

print(len(parts), "parts,", len(texts), "texts,", (ROOT / "THIRD-PARTY-NOTICES.txt").stat().st_size // 1024, "KB")
count = {}
for l in parts.values():
    count[l] = count.get(l, 0) + 1
for l, n in sorted(count.items(), key=lambda x: -x[1]):
    print(f"{n:4} {l}")
