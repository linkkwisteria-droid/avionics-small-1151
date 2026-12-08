"""Build a temporary .kicad_pcb from a perfboard document (run with KiCad's Python).

    <kicad>/bin/python.exe export3d.py job.json out.kicad_pcb

job.json = {doc, project, repo, holes, kicad}. serve.py then runs
`kicad-cli pcb export step|glb|stl|vrml` on the result, so the 3D models,
board body and copper come from KiCad's own exporter.
"""
import json
import os
import sys

import pcbnew

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import kicadlib  # noqa: E402

PITCH = 2.54
WIDTH = {1: 1.6, 2: 0.8, 3: 0.8}   # solder blob / insulated wire (lower) / insulated wire (upper), mm


def mm(v):
    return pcbnew.FromMM(float(v))


def vec(x, y):
    return pcbnew.VECTOR2I(mm(x), mm(y))


def local_to_grid(at, rot, back):
    x, y = at
    if back:
        x = -x
    for _ in range(rot % 4):
        x, y = -y, x
    return x, y


def abs_model_path(path, env, repo):
    p = kicadlib.expand(path, env)
    if "${" in p:
        return p
    if not os.path.isabs(p):
        p = os.path.join(repo, p)
    return os.path.normpath(p).replace("\\", "/")


def set_model(fp, model, env, repo):
    m = pcbnew.FP_3DMODEL()
    m.m_Filename = abs_model_path(model["file"], env, repo)
    o, r, s = model.get("offset", [0, 0, 0]), model.get("rotate", [0, 0, 0]), model.get("scale", [1, 1, 1])
    m.m_Offset = pcbnew.VECTOR3D(*[float(v) for v in o])
    m.m_Rotation = pcbnew.VECTOR3D(*[float(v) for v in r])
    m.m_Scale = pcbnew.VECTOR3D(*[float(v) for v in s])
    m.m_Show = True
    fp.Models().push_back(m)


def place_footprint(board, lib_dir, name, comp, expected):
    """Find the flip/rotation of the library footprint that best matches the perfboard pins."""
    fp = pcbnew.FootprintLoad(lib_dir, name)
    if fp is None:
        return None
    local = {}
    for p in fp.Pads():
        pos = p.GetPosition()
        local.setdefault(p.GetNumber(), (pcbnew.ToMM(pos.x), pcbnew.ToMM(pos.y)))

    # 1. pick side + quarter turn (same convention as the web UI) that fits the pins best
    best = None
    for back in (False, True):
        for rot in range(4):
            pairs = [(expected[n], local_to_grid(local[n], rot, back)) for n in expected if n in local]
            if not pairs:   # no matching pad numbers: trust the user's rotation/side
                tx, ty = comp["pos"][0] * PITCH, comp["pos"][1] * PITCH
                err = 0 if (back == comp.get("back", False) and rot == comp.get("rot", 0)) else 1e9
            else:
                tx = sum(e[0] - a[0] for e, a in pairs) / len(pairs)
                ty = sum(e[1] - a[1] for e, a in pairs) / len(pairs)
                err = sum(abs(e[0] - a[0] - tx) + abs(e[1] - a[1] - ty) for e, a in pairs)
                if back != comp.get("back", False) or rot != comp.get("rot", 0):
                    err += 0.01   # prefer what the user chose when several fit
            if best is None or err < best[0]:
                best = (err, back, rot, tx, ty)
    err, back, rot, tx, ty = best
    want = {n: local_to_grid(xy, rot, back) for n, xy in local.items()}

    # 2. apply it to a footprint on the board (Flip needs the board), finding
    #    the KiCad angle whose pad positions match
    board.Add(fp)
    if back:
        fp.Flip(pcbnew.VECTOR2I(0, 0), pcbnew.FLIP_DIRECTION_LEFT_RIGHT)
    base = fp.GetOrientationDegrees()
    chosen, chosen_err = 0, None
    for angle in (0, 90, 180, 270):
        fp.SetOrientationDegrees(base + angle)
        fp.SetPosition(pcbnew.VECTOR2I(0, 0))
        e = 0
        for p in fp.Pads():
            n = p.GetNumber()
            if n in want:
                pos = p.GetPosition()
                e += abs(pcbnew.ToMM(pos.x) - want[n][0]) + abs(pcbnew.ToMM(pos.y) - want[n][1])
        if chosen_err is None or e < chosen_err:
            chosen, chosen_err = angle, e
    fp.SetOrientationDegrees(base + chosen)
    fp.SetPosition(vec(tx, ty))
    if err > 0.5:
        print("警告：%s 的腳位和封裝 %s 對不太上（誤差 %.2f mm）" % (comp["ref"], name, err))
    return fp


def main():
    job_path, out = sys.argv[1], sys.argv[2]
    with open(job_path, encoding="utf-8") as f:
        job = json.load(f)
    doc, project, repo = job["doc"], job["project"], job["repo"]
    kicad = job.get("kicad")
    libs, env = kicadlib.load_fp_libs(kicad, project)

    board = pcbnew.NewBoard(out)
    board.SetCopperLayerCount(2)
    thick = float((doc.get("board") or {}).get("thickness_mm") or 1.6)
    board.GetDesignSettings().SetBoardThickness(pcbnew.FromMM(thick))
    print("board thickness %.2f mm" % thick)

    occupied = set()
    for comp in doc.get("components", []):
        if not comp.get("placed") or not comp.get("onBoard", True):
            continue
        cx, cy = comp["pos"]
        rot, back = comp.get("rot", 0), comp.get("back", False)
        expected = {}
        for pin in comp.get("pins", []):
            dx, dy = local_to_grid(pin["at"], rot, back)
            gx, gy = cx + dx, cy + dy
            occupied.add((round(gx), round(gy)))
            expected[pin["num"]] = (gx * PITCH, gy * PITCH)

        fp = None
        lib_id = comp.get("footprint") or ""
        if ":" in lib_id:
            nick, name = lib_id.split(":", 1)
            if nick in libs and os.path.isfile(os.path.join(libs[nick], name + ".kicad_mod")):
                fp = place_footprint(board, libs[nick], name, comp, expected)
            else:
                print("找不到封裝 %s（%s），只放 3D 模型" % (lib_id, comp["ref"]))
        if fp is None:
            fp = pcbnew.FOOTPRINT(board)
            fp.SetPosition(vec(cx * PITCH, cy * PITCH))
            board.Add(fp)
            if back:
                fp.Flip(fp.GetPosition(), pcbnew.FLIP_DIRECTION_LEFT_RIGHT)
            fp.SetOrientationDegrees(-90 * rot)
        fp.SetReference(comp["ref"])
        fp.SetValue(comp.get("value", ""))

        model = comp.get("model")
        if model and model.get("file"):
            fp.Models().clear()
            set_model(fp, model, env, repo)
        else:
            ms = fp.Models()   # index access edits in place; iteration gives copies
            for i in range(len(ms)):
                ms[i].m_Filename = abs_model_path(ms[i].m_Filename, env, repo)

    # Board outline (corner (i, j) sits half a pitch up-left of hole (i, j)).
    outline = doc.get("outline") or []
    if len(outline) < 3:
        cols, rows = doc["board"]["cols"], doc["board"]["rows"]
        outline = [[0, 0], [cols, 0], [cols, rows], [0, rows]]
    pts = [((i - 0.5) * PITCH, (j - 0.5) * PITCH) for i, j in outline]
    for a, b in zip(pts, pts[1:] + pts[:1]):
        s = pcbnew.PCB_SHAPE(board)
        s.SetShape(pcbnew.SHAPE_T_SEGMENT)
        s.SetLayer(pcbnew.Edge_Cuts)
        s.SetStart(vec(*a))
        s.SetEnd(vec(*b))
        s.SetWidth(mm(0.1))
        board.Add(s)

    # Perfboard holes inside the outline, skipping holes taken by component pins.
    if job.get("holes", True):
        holder = pcbnew.FOOTPRINT(board)
        holder.SetReference("PERFBOARD")
        holder.Reference().SetVisible(False)
        holder.Value().SetVisible(False)
        board.Add(holder)
        xs = [p[0] for p in outline]
        ys = [p[1] for p in outline]
        for r in range(min(ys), max(ys)):
            for c in range(min(xs), max(xs)):
                if (c, r) in occupied or not inside(outline, c, r):
                    continue
                pad = pcbnew.PAD(holder)
                pad.SetAttribute(pcbnew.PAD_ATTRIB_PTH)
                pad.SetShape(pcbnew.PAD_SHAPE_CIRCLE)
                pad.SetSize(vec(1.8, 1.8))
                pad.SetDrillSize(vec(1.0, 1.0))
                pad.SetLayerSet(pcbnew.PAD.PTHMask())
                pad.SetPosition(vec(c * PITCH, r * PITCH))
                pad.SetNumber("")
                holder.Add(pad)

    # Wires and solder as copper tracks on the matching side.
    for w in doc.get("wires", []):
        layer = w["layer"]
        level = int(layer[1])
        pl = pcbnew.F_Cu if layer[0] == "F" else pcbnew.B_Cu
        pts = w["points"]
        for a, b in zip(pts, pts[1:]):
            t = pcbnew.PCB_TRACK(board)
            t.SetStart(vec(a[0] * PITCH, a[1] * PITCH))
            t.SetEnd(vec(b[0] * PITCH, b[1] * PITCH))
            t.SetWidth(mm(WIDTH.get(level, 0.5)))
            t.SetLayer(pl)
            board.Add(t)

    pcbnew.SaveBoard(out, board)
    print("ok", out)


def inside(poly, c, r):
    """Is hole (c, r) inside the corner polygon? (hole centre = corner + 0.5)"""
    x, y = c + 0.5, r + 0.5
    n, res = len(poly), False
    for k in range(n):
        x1, y1 = poly[k]
        x2, y2 = poly[(k + 1) % n]
        if (y1 > y) != (y2 > y) and x < x1 + (y - y1) * (x2 - x1) / (y2 - y1):
            res = not res
    return res


if __name__ == "__main__":
    main()
