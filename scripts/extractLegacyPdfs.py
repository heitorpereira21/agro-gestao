#!/usr/bin/env python3
"""
Extrai e reconcilia dados legados dos PDFs originais da Agro Real (pasta legacy_sources/)
para public/data/legacy_bundle.json — SEM expor PII (CPF, salários ou telefones pessoais).
"""
from __future__ import annotations

import bisect
import json
import pathlib
import re
import zlib
from collections import defaultdict
from typing import Any

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC_DIR = ROOT / "legacy_sources"
OUT_PATH = ROOT / "public" / "data" / "legacy_bundle.json"


def parse_pdf_objects(pdf_bytes: bytes) -> dict[int, bytes]:
    objs: dict[int, bytes] = {}
    for m in re.finditer(rb"(\d+)\s+0\s+obj\b(.*?)endobj", pdf_bytes, re.S):
        objs[int(m.group(1))] = m.group(2)
    return objs


def get_pages_in_order(pdf_bytes: bytes) -> tuple[dict[int, bytes], list[int]]:
    objs = parse_pdf_objects(pdf_bytes)
    root_oid = next(oid for oid, b in objs.items() if re.search(rb"/Type\s*/Catalog\b", b))
    pages_oid = int(re.search(rb"/Pages\s+(\d+)\s+0\s+R", objs[root_oid]).group(1))
    ordered: list[int] = []

    def walk(oid: int) -> None:
        b = objs[oid]
        if re.search(rb"/Type\s*/Pages\b", b):
            kids_m = re.search(rb"/Kids\s*\[(.*?)\]", b, re.S)
            if kids_m:
                for k in re.findall(rb"(\d+)\s+0\s+R", kids_m.group(1)):
                    walk(int(k))
        else:
            ordered.append(oid)

    walk(pages_oid)
    return objs, ordered


def extract_stream(obj_bytes: bytes) -> bytes:
    m = re.search(rb"stream\r?\n(.*?)\r?\nendstream", obj_bytes, re.S)
    if not m:
        return b""
    raw = m.group(1)
    try:
        return zlib.decompress(raw)
    except Exception:
        return raw


def parse_tounicode_cmap(stream_bytes: bytes) -> dict[int, str]:
    txt = stream_bytes.decode("latin1", errors="replace")
    cmap: dict[int, str] = {}
    for block in re.findall(r"beginbfchar(.*?)endbfchar", txt, re.S):
        for src, dst in re.findall(r"<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>", block):
            cmap[int(src, 16)] = bytes.fromhex(dst).decode("utf-16-be", errors="replace")
    for block in re.findall(r"beginbfrange(.*?)endbfrange", txt, re.S):
        for s, e, d in re.findall(
            r"<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>", block
        ):
            si, ei, di = int(s, 16), int(e, 16), int(d, 16)
            for k in range(si, ei + 1):
                cmap[k] = chr(di + (k - si))
    return cmap


def parse_brl_to_cents(raw: str) -> int | None:
    s = raw.replace("R$", "").replace("\xa0", " ").strip()
    if not s or s == "-":
        return 0
    neg = False
    if s.startswith("-") or s.startswith("("):
        neg = True
        s = s.strip("-() ")
    s = s.replace(".", "").replace(",", ".").replace(" ", "")
    try:
        val = int(round(float(s) * 100))
        return -val if neg else val
    except ValueError:
        return None


def parse_pct_to_bps(raw: str) -> int | None:
    s = raw.replace("%", "").replace("\xa0", " ").strip()
    if not s or s == "-":
        return 0
    s = s.replace(".", "").replace(",", ".").replace(" ", "")
    try:
        return int(round(float(s) * 100))
    except ValueError:
        return None


def parse_int_or_float_stock(raw: str) -> int | float | None:
    s = raw.strip()
    if not s:
        return None
    if s == "-":
        return 0
    s_clean = s.replace(".", "").replace(",", ".")
    try:
        v = float(s_clean)
        if abs(v - round(v)) < 1e-6:
            return int(round(v))
        return v
    except ValueError:
        return None


def unescape_pdf_literal(raw: bytes) -> bytes:
    out = bytearray()
    i = 0
    n = len(raw)
    while i < n:
        ch = raw[i]
        if ch == 92 and i + 1 < n:
            nxt = raw[i + 1]
            if nxt == 110:
                out.append(10)
                i += 2
            elif nxt == 114:
                out.append(13)
                i += 2
            elif nxt == 116:
                out.append(9)
                i += 2
            elif nxt == 98:
                out.append(8)
                i += 2
            elif nxt == 102:
                out.append(12)
                i += 2
            elif nxt in (40, 41, 92):
                out.append(nxt)
                i += 2
            elif 48 <= nxt <= 55:
                oct_digits = bytes([nxt])
                j = i + 2
                while j < min(n, i + 4) and 48 <= raw[j] <= 55:
                    oct_digits += bytes([raw[j]])
                    j += 1
                out.append(int(oct_digits, 8) & 0xFF)
                i = j
            else:
                out.append(nxt)
                i += 2
        else:
            out.append(ch)
            i += 1
    return bytes(out)


def decode_skia_cid_string(raw_bytes: bytes, cmap: dict[int, str]) -> str:
    raw = unescape_pdf_literal(raw_bytes)
    chars: list[str] = []
    for i in range(0, len(raw) - 1, 2):
        cid = (raw[i] << 8) | raw[i + 1]
        chars.append(cmap.get(cid, ""))
    return "".join(chars)


# ---------------------------------------------------------------------------
# 1. MATRIZ - PRODUTOS LOJA (418 pages, Google Sheets PDF)
# ---------------------------------------------------------------------------
def extract_matriz() -> dict[str, Any]:
    pb = (SRC_DIR / "MATRIZ_-_PRODUTOS_LOJA_b6783a63.pdf").read_bytes()
    objs, pages = get_pages_in_order(pb)
    cmaps = {
        "Font1": parse_tounicode_cmap(extract_stream(objs[2101])),
        "Font2": parse_tounicode_cmap(extract_stream(objs[2105])),
        "Font3": parse_tounicode_cmap(extract_stream(objs[2109])),
    }

    all_rows: list[dict[str, Any]] = []
    pedigree_leaks: list[dict[str, Any]] = []

    bt_pat = re.compile(rb"BT\b(.*?)\bET", re.S)
    tf_pat = re.compile(rb"/(Font\d+)\s+[\d.]+\s+Tf")
    tm_pat = re.compile(
        rb"([+-]?\d+(?:\.\d+)?)\s+([+-]?\d+(?:\.\d+)?)\s+([+-]?\d+(?:\.\d+)?)\s+"
        rb"([+-]?\d+(?:\.\d+)?)\s+([+-]?\d+(?:\.\d+)?)\s+([+-]?\d+(?:\.\d+)?)\s+Tm"
    )
    tj_pat = re.compile(rb"\(((?:\\.|[^\\)])*)\)\s*Tj", re.S)
    TJ_pat = re.compile(rb"\[(.*?)\]\s*TJ", re.S)
    lit_part_pat = re.compile(rb"\(((?:\\.|[^\\)])*)\)", re.S)
    hline_pat = re.compile(rb"(?:0|-1\.0)\s+([+-]?\d+(?:\.\d+)?)\s+m\s+906\.0\s+\1\s+l")

    for page_idx, p_oid in enumerate(pages, 1):
        cm = re.search(rb"/Contents\s+(?:\[\s*)?(\d+)\s+0\s+R", objs[p_oid])
        if not cm:
            continue
        stream = extract_stream(objs[int(cm.group(1))])
        grid_ys = sorted(
            set(float(m.group(1)) for m in hline_pat.finditer(stream) if float(m.group(1)) > 35.0)
        )

        cur_font = "Font1"
        row_buckets: dict[int, list[tuple[float, float, str]]] = defaultdict(list)

        for bm in bt_pat.finditer(stream):
            blk = bm.group(1)
            fm = tf_pat.search(blk)
            if fm:
                cur_font = fm.group(1).decode("ascii")
            tmm = tm_pat.search(blk)
            if not tmm:
                continue
            x = float(tmm.group(5))
            y = float(tmm.group(6))
            if y < 35.0:
                # Page column header row (y ~ 24.25)
                continue

            cmap = cmaps.get(cur_font, cmaps["Font1"])
            tjm = TJ_pat.search(blk)
            if tjm is not None:
                text = "".join(
                    decode_skia_cid_string(part, cmap)
                    for part in lit_part_pat.findall(tjm.group(1))
                ).strip()
            else:
                sm = tj_pat.search(blk)
                text = decode_skia_cid_string(sm.group(1), cmap).strip() if sm else ""

            if not text:
                continue

            if grid_ys:
                ridx = bisect.bisect_right(grid_ys, y) - 1
            else:
                ridx = int(round(y / 4.0) * 4)
            row_buckets[ridx].append((y, x, text))

        for ridx in sorted(row_buckets.keys()):
            cells = sorted(row_buckets[ridx], key=lambda t: (t[0], t[1]))
            code = " ".join(t for _, cx, t in cells if cx < 130).strip()
            name = " ".join(t for _, cx, t in cells if 130 <= cx < 720).strip()
            price_raw = " ".join(t for _, cx, t in cells if 720 <= cx < 815).strip()
            stock_raw = " ".join(t for _, cx, t in cells if cx >= 815).strip()

            upper_name = name.upper()
            upper_code = code.upper()
            if (
                upper_code in ("CÓDIGO", "CODIGO", "C", "F")
                or "NOME DO PRODUTO" in upper_name
                or "VALOR FINAL" in upper_name
            ):
                continue
            if (
                upper_code.startswith("RAÇA:")
                or upper_code in ("CONVENCIONAL", "SEXADO")
                or upper_name.startswith("RAÇA:")
                or "PAI:" in upper_name
                or "AVÔ" in upper_name
                or "AVÓ" in upper_name
            ):
                pedigree_leaks.append(
                    {"page": page_idx, "rawLine": code or name, "source": "MATRIZ"}
                )
                continue
            if not code or not re.search(r"[A-Za-z0-9]", code):
                continue

            all_rows.append(
                {
                    "page": page_idx,
                    "code": code,
                    "name": name,
                    "priceRaw": price_raw,
                    "priceCents": parse_brl_to_cents(price_raw),
                    "stockRaw": stock_raw,
                    "stockNum": parse_int_or_float_stock(stock_raw),
                }
            )

    return {"rows": all_rows, "pedigreeLeaks": pedigree_leaks, "totalPages": len(pages)}


# ---------------------------------------------------------------------------
# 2. EXCEL MULTI-STRIP PRICING TABLES (PREÇOS ATUALIZADOS & FORMAÇÃO)
# ---------------------------------------------------------------------------
def decode_excel_page_cells(stream_bytes: bytes) -> list[tuple[float, float, str]]:
    txt = stream_bytes.decode("latin1", errors="replace")
    items: list[tuple[float, float, str]] = []
    x, y = 0.0, 0.0
    pat = re.compile(
        r"([+-]?\d+(?:\.\d+)?)\s+([+-]?\d+(?:\.\d+)?)\s+([+-]?\d+(?:\.\d+)?)\s+"
        r"([+-]?\d+(?:\.\d+)?)\s+([+-]?\d+(?:\.\d+)?)\s+([+-]?\d+(?:\.\d+)?)\s+Tm|"
        r"([+-]?\d+(?:\.\d+)?)\s+([+-]?\d+(?:\.\d+)?)\s+T[dD]|"
        r"\[(.*?)\]\s*TJ|\(([^()]*)\)\s*Tj",
        re.S,
    )
    for m in pat.finditer(txt):
        if m.group(5) is not None:
            x, y = float(m.group(5)), float(m.group(6))
        elif m.group(7) is not None:
            x += float(m.group(7))
            y += float(m.group(8))
        elif m.group(9) is not None:
            parts = re.findall(r"\(((?:\\.|[^\\)])*)\)", m.group(9))
            s = "".join(
                unescape_pdf_literal(p.encode("latin1")).decode("latin1")
                for p in parts
            )
            if s.strip():
                items.append((round(y, 1), round(x, 1), s.strip()))
        elif m.group(10) is not None:
            s = unescape_pdf_literal(m.group(10).encode("latin1")).decode("latin1")
            if s.strip():
                items.append((round(y, 1), round(x, 1), s.strip()))
    return items


def group_excel_rows_by_y(cells: list[tuple[float, float, str]]) -> list[tuple[float, list[tuple[float, str]]]]:
    rows: list[tuple[float, list[tuple[float, str]]]] = []
    for y, x, s in sorted(cells, key=lambda t: (-t[0], t[1])):
        if not rows or abs(rows[-1][0] - y) > 2.5:
            rows.append((y, [(x, s)]))
        else:
            rows[-1][1].append((x, s))
    return rows


def extract_pricing_workbook(filename: str) -> list[dict[str, Any]]:
    pb = (SRC_DIR / filename).read_bytes()
    objs, pages = get_pages_in_order(pb)
    total_pages = len(pages)
    strip_len = total_pages // 4

    def page_rows(p_idx: int) -> list[tuple[float, list[tuple[float, str]]]]:
        cm = re.search(rb"/Contents\s+(?:\[\s*)?(\d+)\s+0\s+R", objs[pages[p_idx]])
        if not cm:
            return []
        return group_excel_rows_by_y(decode_excel_page_cells(extract_stream(objs[int(cm.group(1))])))

    extracted: list[dict[str, Any]] = []
    for row_page in range(strip_len):
        r0 = page_rows(row_page)
        r1 = page_rows(row_page + strip_len)
        r2 = page_rows(row_page + 2 * strip_len)
        r3 = page_rows(row_page + 3 * strip_len)

        for y0, c0 in r0:
            c0s = sorted(c0)
            code = " ".join(s for x, s in c0s if x < 105).strip()
            name = " ".join(s for x, s in c0s if x >= 105).strip()
            if (
                code.upper().startswith("CÓDIGO")
                or code.upper().startswith("CODIGO")
                or not code
                or not re.search(r"[A-Za-z0-9]", code)
            ):
                continue

            def match_strip(strip_rows: list[tuple[float, list[tuple[float, str]]]]) -> list[tuple[float, str]]:
                best: list[tuple[float, str]] = []
                best_diff = 4.0
                for sy, sc in strip_rows:
                    d = abs(sy - y0)
                    if d < best_diff:
                        best_diff = d
                        best = sorted(sc)
                return best

            s1 = match_strip(r1)
            s2 = match_strip(r2)
            s3 = match_strip(r3)

            # Strip 1 columns:
            # x < 160 -> VALOR COMPRA; 160..250 -> % TRANSFERÊNCIA;
            # 250..410 -> VALOR REAL CHEGADA; >= 410 -> PERCENTUAL APLICADO
            s1_compra = " ".join(s for x, s in s1 if x < 165)
            s1_transf = " ".join(s for x, s in s1 if 165 <= x < 255)
            s1_chegada = " ".join(s for x, s in s1 if 255 <= x < 415)
            s1_markup = " ".join(s for x, s in s1 if x >= 415)

            purchase_cents = parse_brl_to_cents(s1_compra) or 0
            transfer_bps = parse_pct_to_bps(s1_transf) or 0
            arrival_cents = parse_brl_to_cents(s1_chegada) or 0
            markup_bps = parse_pct_to_bps(s1_markup) or 0

            # Strip 2 columns (exact measured x positions):
            # x < 95 -> %SIMPLES; 95..185 -> VALOR; 185..285 -> VALOR FINAL MATRIZ; >= 285 -> SETOR
            s2_simples = " ".join(s for x, s in s2 if x < 95)
            s2_valor = " ".join(s for x, s in s2 if 95 <= x < 185)
            s2_final = " ".join(s for x, s in s2 if 185 <= x < 285)
            s2_setor = " ".join(s for x, s in s2 if x >= 285)

            simples_bps = parse_pct_to_bps(s2_simples) or 0
            before_tax_cents = parse_brl_to_cents(s2_valor) or 0
            final_price_cents = parse_brl_to_cents(s2_final) or 0
            setor = re.sub(r"\s+", " ", s2_setor).strip()

            # Strip 3: area tag
            area_tag = re.sub(r"\s+", " ", " ".join(s for _, s in s3)).strip()

            extracted.append(
                {
                    "page": row_page + 1,
                    "code": code,
                    "name": name,
                    "purchaseCostCents": purchase_cents,
                    "transferBps": transfer_bps,
                    "arrivalCostCents": arrival_cents,
                    "markupBps": markup_bps,
                    "simplesBps": simples_bps,
                    "beforeTaxValueCents": before_tax_cents,
                    "finalPriceCents": final_price_cents,
                    "areaTag": area_tag,
                    "setor": setor,
                    "isUpdatedPriority": (row_page + 1) in (1, 2, strip_len) or simples_bps == 980,
                }
            )
    return extracted


# ---------------------------------------------------------------------------
# 3. GESTAO 2025 (2025_269184e4.pdf) - NON-PII COMMERCIAL ANALYTICS
# ---------------------------------------------------------------------------
def extract_gestao_2025() -> dict[str, Any]:
    sellers = [
        {"sellerName": "FLAVIO", "octoberCents": 8073421, "sharePercent": 25.57, "commissionRateBps": 300, "commissionCents": 242203, "discountsCents": 0},
        {"sellerName": "WLADIMIR", "octoberCents": 22952192, "sharePercent": 72.69, "commissionRateBps": 300, "commissionCents": 688566, "discountsCents": 0},
        {"sellerName": "LEO", "octoberCents": 551182, "sharePercent": 1.75, "commissionRateBps": 200, "commissionCents": 11024, "discountsCents": 0},
        {"sellerName": "JUNINHO", "octoberCents": 0, "sharePercent": 0.0, "commissionRateBps": 0, "commissionCents": 0, "discountsCents": 0},
        {"sellerName": "THAYNAN", "octoberCents": 0, "sharePercent": 0.0, "commissionRateBps": 0, "commissionCents": 0, "discountsCents": 0},
        {"sellerName": "RAFAELA", "octoberCents": 0, "sharePercent": 5.0, "commissionRateBps": 500, "commissionCents": 0, "discountsCents": 0},
        {"sellerName": "ROBSON", "octoberCents": 0, "sharePercent": 0.0, "commissionRateBps": 0, "commissionCents": 0, "discountsCents": 0},
    ]
    channels = [
        {"channel": "LOJA", "octoberCents": 30492362, "sharePercent": 95.33},
        {"channel": "MAQUINA", "octoberCents": 0, "sharePercent": 0.0},
        {"channel": "LAGOA", "octoberCents": 1495010, "sharePercent": 4.67},
        {"channel": "MATERIAL DE SILAGEM", "octoberCents": 0, "sharePercent": 0.0},
    ]
    categories_goals = [
        {"category": "PRÉ PÓS DIPPING", "annualGoalCents": 78000000, "monthlyGoalCents": 6500000, "quarterlyGoalCents": 19500000, "octoberRealizedCents": 7088532, "quarterlyRealizedCents": 64767372},
        {"category": "DETERGENTE", "annualGoalCents": 45000000, "monthlyGoalCents": 3750000, "quarterlyGoalCents": 11250000, "octoberRealizedCents": 1501600, "quarterlyRealizedCents": 23997056},
        {"category": "ACESSÓRIOS", "annualGoalCents": 1500000, "monthlyGoalCents": 125000, "quarterlyGoalCents": 375000, "octoberRealizedCents": 34419, "quarterlyRealizedCents": 808766},
        {"category": "TETEIRA", "annualGoalCents": 18000000, "monthlyGoalCents": 1500000, "quarterlyGoalCents": 4500000, "octoberRealizedCents": 453700, "quarterlyRealizedCents": 14563807},
        {"category": "FILTROS DE LEITE", "annualGoalCents": 3000000, "monthlyGoalCents": 250000, "quarterlyGoalCents": 750000, "octoberRealizedCents": 221468, "quarterlyRealizedCents": 2378921},
        {"category": "OLEO", "annualGoalCents": 3000000, "monthlyGoalCents": 250000, "quarterlyGoalCents": 750000, "octoberRealizedCents": 121249, "quarterlyRealizedCents": 2023510},
        {"category": "MANGUEIRAS E TUBOS", "annualGoalCents": 18000000, "monthlyGoalCents": 1500000, "quarterlyGoalCents": 4500000, "octoberRealizedCents": 234020, "quarterlyRealizedCents": 7478178},
        {"category": "PEÇAS", "annualGoalCents": 48000000, "monthlyGoalCents": 4000000, "quarterlyGoalCents": 12000000, "octoberRealizedCents": 2954161, "quarterlyRealizedCents": 30907988},
        {"category": "MAQUINAS", "annualGoalCents": 40000000, "monthlyGoalCents": 3333333, "quarterlyGoalCents": 10000000, "octoberRealizedCents": 10000000, "quarterlyRealizedCents": 18619916},
        {"category": "MÃO DE OBRA", "annualGoalCents": 12000000, "monthlyGoalCents": 1000000, "quarterlyGoalCents": 3000000, "octoberRealizedCents": 897320, "quarterlyRealizedCents": 5367382},
        {"category": "KM", "annualGoalCents": 3000000, "monthlyGoalCents": 250000, "quarterlyGoalCents": 750000, "octoberRealizedCents": 180020, "quarterlyRealizedCents": 1607864},
        {"category": "SEMEN", "annualGoalCents": 5000000, "monthlyGoalCents": 416667, "quarterlyGoalCents": 1250000, "octoberRealizedCents": 164000, "quarterlyRealizedCents": 4761550},
        {"category": "LAGOA", "annualGoalCents": 50000000, "monthlyGoalCents": 4166667, "quarterlyGoalCents": 12500000, "octoberRealizedCents": 3090750, "quarterlyRealizedCents": 15521660},
        {"category": "MATERIAL DE SILAGEM", "annualGoalCents": 5000000, "monthlyGoalCents": 416667, "quarterlyGoalCents": 1250000, "octoberRealizedCents": 0, "quarterlyRealizedCents": 0},
    ]
    physical_skus = [
        {"group": "DETERGENTE", "skuName": "DELLA ACID 20L", "qty": 6, "physicalValue": 0.14, "unit": "t", "revenueCents": 0},
        {"group": "DETERGENTE", "skuName": "DELLA ACID 5L", "qty": 0, "physicalValue": 0.0, "unit": "t", "revenueCents": 0},
        {"group": "DETERGENTE", "skuName": "DELLA SAN 50L", "qty": 3, "physicalValue": 0.19, "unit": "t", "revenueCents": 0},
        {"group": "DETERGENTE", "skuName": "DELLA SUPER 20L", "qty": 4, "physicalValue": 0.10, "unit": "t", "revenueCents": 0},
        {"group": "DETERGENTE", "skuName": "DELLA SUPER 50L", "qty": 5, "physicalValue": 0.31, "unit": "t", "revenueCents": 0},
        {"group": "DETERGENTE", "skuName": "DELLA SUPER 5L", "qty": 0, "physicalValue": 0.0, "unit": "t", "revenueCents": 0},
        {"group": "DETERGENTE", "skuName": "DELLA WASH 20L", "qty": 3, "physicalValue": 0.06, "unit": "t", "revenueCents": 0},
        {"group": "DETERGENTE", "skuName": "DELLA WASH 5L", "qty": 0, "physicalValue": 0.0, "unit": "t", "revenueCents": 0},
        {"group": "OLEO", "skuName": "OLEO PARA BOMBA DE VÁCUO 4 LITROS", "qty": 3, "physicalValue": 12.0, "unit": "L", "revenueCents": 87032},
        {"group": "OLEO", "skuName": "OLEO PARA BOMBA DE VÁCUO 1 LITRO", "qty": 3, "physicalValue": 3.0, "unit": "L", "revenueCents": 34218},
        {"group": "FILTROS DE LEITE", "skuName": "FILTRO BRANCO 320X60MM 60G 200PC", "qty": 4, "physicalValue": 4.0, "unit": "cx", "revenueCents": 74697},
        {"group": "FILTROS DE LEITE", "skuName": "FILTRO BRANCO 455X60MM 70G 200PC", "qty": 0, "physicalValue": 0.0, "unit": "cx", "revenueCents": 0},
        {"group": "FILTROS DE LEITE", "skuName": "FILTRO BRANCO 610X95MM 80G 200PC", "qty": 2, "physicalValue": 2.0, "unit": "cx", "revenueCents": 146771},
        {"group": "FILTROS DE LEITE", "skuName": "FILTRO BRANCO 620X60MM 60G 200PC", "qty": 0, "physicalValue": 0.0, "unit": "cx", "revenueCents": 0},
    ]
    return {
        "periodLabel": "Outubro/2026 & 1º Trimestre",
        "annualGoalCents": 329500000,
        "monthlyGoalCents": 27458333,
        "quarterlyGoalCents": 82375000,
        "sellers": sellers,
        "channels": channels,
        "categoriesGoals": categories_goals,
        "physicalSkus": physical_skus,
        "auditWarnings": [
            "Total por Vendedor (R$ 315.767,95) diverge em R$ 4.105,77 do Total por Canal (R$ 319.873,72) e em R$ 46.355,55 do Total por Categoria (R$ 269.412,40).",
            "Na planilha original de 2025.pdf, a soma das participações dos vendedores fecha em 105,00% porque Rafaela consta com 5,00% fixo apesar de faturamento R$ 0,00.",
            "Distribuição por UF (MG vs RJ) aparece zerada (0% / 0%) na extração do relatório de Outubro/2026.",
        ],
    }


# ---------------------------------------------------------------------------
# 4. CONTAS 2025 (CONTAS_2025_392e060e.pdf)
# ---------------------------------------------------------------------------
def extract_contas_2025() -> dict[str, Any]:
    pb = (SRC_DIR / "CONTAS_2025_392e060e.pdf").read_bytes()
    objs, pages = get_pages_in_order(pb)

    daily_projection: list[dict[str, Any]] = []
    date_pat = re.compile(r"^\d{2}/\d{2}/\d{4}$")

    for p_oid in pages:
        cm = re.search(rb"/Contents\s+(?:\[\s*)?(\d+)\s+0\s+R", objs[p_oid])
        if not cm:
            continue
        rows = group_excel_rows_by_y(decode_excel_page_cells(extract_stream(objs[int(cm.group(1))])))
        for _, cells in rows:
            sorted_cells = sorted(cells)
            tokens = [s.strip() for _, s in sorted_cells if s.strip()]
            date_idx = next((idx for idx, tok in enumerate(tokens) if date_pat.match(tok)), -1)
            if date_idx == -1:
                continue
            date_tok = tokens[date_idx]
            # Collect numeric/dash amounts after the date (skipping standalone "R$" tokens)
            amounts: list[int] = []
            i = date_idx + 1
            while i < len(tokens):
                tok = tokens[i]
                if tok == "R$":
                    if i + 1 < len(tokens):
                        parsed = parse_brl_to_cents(tokens[i + 1])
                        if parsed is not None:
                            amounts.append(parsed)
                        i += 2
                        continue
                elif tok.startswith("R$"):
                    parsed = parse_brl_to_cents(tok)
                    if parsed is not None:
                        amounts.append(parsed)
                i += 1
            if len(amounts) >= 3:
                d_parts = date_tok.split("/")
                iso = f"{d_parts[2]}-{d_parts[1]}-{d_parts[0]}"
                daily_projection.append(
                    {
                        "dateIso": iso,
                        "dateBr": date_tok,
                        "inflowCents": amounts[0],
                        "outflowCents": amounts[1],
                        "projectedBalanceCents": amounts[2],
                    }
                )

    seen_dates: set[str] = set()
    unique_projection: list[dict[str, Any]] = []
    for dp in sorted(daily_projection, key=lambda r: r["dateIso"]):
        if dp["dateIso"] not in seen_dates:
            seen_dates.add(dp["dateIso"])
            unique_projection.append(dp)

    return {
        "referenceDateBr": "30/11/2026",
        "referenceMonth": "OUTUBRO/2026",
        "bankAccounts": [
            {"id": "conta_1_principal", "name": "Conta 1 (Principal)", "balanceCents": 11386904},
            {"id": "conta_2_apoio", "name": "Conta 2 (Apoio)", "balanceCents": 169411},
        ],
        "summaryTotals": {
            "totalBalanceCents": 11556315,
            "overdueReceivableCents": 14098119,
            "futureReceivableCents": 44484610,
            "futurePayableCents": 20207762,
            "octoberInflowCents": 20680474,
            "octoberOutflowCents": 18407900,
            "octoberNetCents": 2272574,
        },
        "revenuesByMethod": [
            {"method": "BOLETO", "budgetCents": 336889, "realizedCents": 16289119},
            {"method": "PIX", "budgetCents": 0, "realizedCents": 0},
            {"method": "DEPOSITO", "budgetCents": 0, "realizedCents": 562540},
            {"method": "DINHEIRO", "budgetCents": 0, "realizedCents": 0},
            {"method": "CHEQUE", "budgetCents": 0, "realizedCents": 1315640},
            {"method": "CARTÃO", "budgetCents": 0, "realizedCents": 0},
            {"method": "DELAVAL", "budgetCents": 0, "realizedCents": 0},
            {"method": "CRV LAGOA", "budgetCents": 0, "realizedCents": 0},
        ],
        "expenseCategories": [
            "ABASTECIMENTO", "ALMOÇO", "CARRO", "FERRAMENTAS", "IMPOSTOS", "INTERNET",
            "MANUTENÇÃO LOJA", "MANUTENÇÃO PROGRAMA", "FORNECEDOR", "OUTROS", "SALÁRIO",
            "TARIFAS BANCARIAS", "CONTABILIDADE", "CONSELHO", "ALUGUEL", "RDC",
            "FINANCIAMENTO", "CONSULTA CADASTRO",
        ],
        "identifiedSuppliers": [
            {"code": "SUP-BRMILK", "name": "BR MILK", "relationshipType": "FORNECEDOR_PADRAO"},
            {"code": "SUP-DELAVAL", "name": "DELAVAL", "relationshipType": "REVENDEDOR_AUTORIZADO"},
            {"code": "SUP-CRVLAGOA", "name": "CRV LAGOA", "relationshipType": "REPRESENTACAO_COMERCIAL"},
            {"code": "SUP-PLASTILIT", "name": "PLASTILIT", "relationshipType": "FORNECEDOR_PADRAO"},
            {"code": "SUP-RSRURAL", "name": "RS RURAL", "relationshipType": "FORNECEDOR_PADRAO"},
            {"code": "SUP-IRSA", "name": "IRSA ROLAMENTOS S/A", "relationshipType": "FORNECEDOR_PADRAO"},
        ],
        "dailyProjection": unique_projection,
    }


# ---------------------------------------------------------------------------
# 5. RECONCILIATION ENGINE (MATRIZ + PREÇOS ATUALIZADOS + FORMAÇÃO)
# ---------------------------------------------------------------------------
def infer_unit(name: str, sector: str) -> str:
    n = name.upper()
    if any(k in n for k in ("SEMEN", "SÊMEN", "DOSE")):
        return "DS"
    if re.search(r"\b\d+\s*(L|LITRO|LITROS|LT|ML)\b", n) or "OLEO" in n or "ÓLEO" in n or "DIPPING" in n or "DIP" in n:
        return "L"
    if re.search(r"\b\d+\s*KG\b", n):
        return "KG"
    if "METRO" in n or re.search(r"\b\d+\s*M\b", n):
        return "MT"
    if "CAIXA" in n or "200PC" in n or "200UN" in n:
        return "CX"
    if "PAR " in n:
        return "PR"
    if "HORA" in n or "MÃO DE OBRA" in n or "MAO DE OBRA" in n:
        return "HR"
    if sector.upper() == "KM":
        return "KM"
    return "UN"


def infer_classification(code: str, name: str, sector: str, stock_val: int | float | None) -> str:
    n = f"{code} {name} {sector}".upper()
    if code.upper().startswith("SM-") or "SEMEN" in n or "SÊMEN" in n or "LAGOA" in n:
        return "REPRESENTACAO"
    if code in ("10", "11", "1010", "101010", "1011") or "MÃO DE OBRA" in n or "MAO DE OBRA" in n or sector.upper() == "KM":
        return "SOB_ENCOMENDA"
    if stock_val is not None and stock_val >= 90000:
        return "SOB_ENCOMENDA"
    return "ESTOQUE_PROPRIO"


def build_bundle() -> dict[str, Any]:
    matriz = extract_matriz()
    precos = extract_pricing_workbook("PRE_OS_ATUALIZADOS_5d31be59.pdf")
    formacao = extract_pricing_workbook("FORMA__O_DE_PRE_O_AGRO_REAL_dd51f362.pdf")

    inconsistencies: list[dict[str, Any]] = []
    for leak in matriz["pedigreeLeaks"]:
        inconsistencies.append({
            "severity": "AVISO",
            "category": "LINHA_QUEBRADA_PEDIGREE",
            "code": "",
            "name": leak["rawLine"][:120],
            "source": "MATRIZ - PRODUTOS LOJA",
            "detail": f"Página {leak['page']}: texto de pedigree bovino sem código quebrado em nova linha.",
        })

    matriz_by_code: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in matriz["rows"]:
        matriz_by_code[row["code"].strip().upper()].append(row)

    for code, rows in matriz_by_code.items():
        if len(rows) > 1:
            distinct_names = list(dict.fromkeys(r["name"] for r in rows if r["name"]))
            if len(distinct_names) > 1:
                parts = [f"{r['name']} [saldo {r['stockRaw'] or '?'}]" for r in rows[:2]]
                extra = " (" + " vs ".join(parts) + ")"
            else:
                extra = ""
            inconsistencies.append({
                "severity": "ALERTA",
                "category": "CODIGO_DUPLICADO_MATRIZ",
                "code": code,
                "name": rows[0]["name"],
                "source": "MATRIZ - PRODUTOS LOJA",
                "detail": f"Código repetido {len(rows)}x na planilha MATRIZ{extra}.",
            })

    precos_by_code: dict[str, dict[str, Any]] = {}
    for row in precos:
        c = row["code"].strip().upper()
        prev = precos_by_code.get(c)
        if not prev:
            precos_by_code[c] = row
        else:
            if (
                (row["simplesBps"] > prev["simplesBps"])
                or (row["isUpdatedPriority"] and not prev["isUpdatedPriority"])
                or (row["finalPriceCents"] > 0 and prev["finalPriceCents"] == 0)
            ):
                precos_by_code[c] = row

    formacao_by_code: dict[str, dict[str, Any]] = {}
    for row in formacao:
        c = row["code"].strip().upper()
        if c not in formacao_by_code or row["finalPriceCents"] > formacao_by_code[c]["finalPriceCents"]:
            formacao_by_code[c] = row

    all_codes = sorted(set(matriz_by_code.keys()) | set(precos_by_code.keys()) | set(formacao_by_code.keys()))

    catalog_items: list[dict[str, Any]] = []
    quarantined_stock_count = 0
    price_divergence_count = 0
    formula_mismatch_count = 0

    for code in all_codes:
        m_rows = matriz_by_code.get(code, [])
        m_best = None
        if m_rows:
            m_best = sorted(
                m_rows,
                key=lambda r: (
                    1 if (r["priceCents"] or 0) > 0 else 0,
                    1 if isinstance(r["stockNum"], (int, float)) and r["stockNum"] > 0 else 0,
                    len(r["name"]),
                ),
                reverse=True,
            )[0]

        p_best = precos_by_code.get(code)
        f_best = formacao_by_code.get(code)

        raw_name = (
            (m_best["name"] if m_best and m_best["name"] else "")
            or (p_best["name"] if p_best and p_best["name"] else "")
            or (f_best["name"] if f_best and f_best["name"] else "")
        )
        clean_name = re.sub(r"\s+", " ", raw_name).strip()[:160]
        if len(clean_name) < 2:
            clean_name = f"PRODUTO {code}"

        sector = (p_best["setor"] if p_best else "") or (f_best["setor"] if f_best else "")
        area_tag = (p_best["areaTag"] if p_best else "") or (f_best["areaTag"] if f_best else "")

        price_matrix = (m_best["priceCents"] if m_best and m_best["priceCents"] is not None else 0) or 0
        price_updated = (p_best["finalPriceCents"] if p_best else 0) or (f_best["finalPriceCents"] if f_best else 0) or 0

        effective_sale_price = price_updated if price_updated > 0 else price_matrix
        has_price_conflict = price_matrix > 0 and price_updated > 0 and abs(price_matrix - price_updated) > 5
        if has_price_conflict:
            price_divergence_count += 1
            inconsistencies.append({
                "severity": "DIVERGENCIA_PRECO",
                "category": "PRECO_MATRIZ_VS_ATUALIZADO",
                "code": code,
                "name": clean_name,
                "source": "MATRIZ × PREÇOS ATUALIZADOS",
                "detail": f"MATRIZ = R$ {price_matrix/100:.2f} | PREÇOS ATUALIZADOS = R$ {price_updated/100:.2f}",
            })
        elif (price_matrix > 0) != (price_updated > 0):
            inconsistencies.append({
                "severity": "PRECO_UNICA_FONTE",
                "category": "PRECO_EM_APENAS_UMA_PLANILHA",
                "code": code,
                "name": clean_name,
                "source": "MATRIZ × PREÇOS ATUALIZADOS",
                "detail": f"MATRIZ = R$ {price_matrix/100:.2f} | PREÇOS ATUALIZADOS = R$ {price_updated/100:.2f}",
            })

        cost_source = p_best or f_best
        purchase_cents = cost_source["purchaseCostCents"] if cost_source else 0
        transfer_bps = cost_source["transferBps"] if cost_source else 0
        arrival_cents = cost_source["arrivalCostCents"] if cost_source else 0
        markup_bps = cost_source["markupBps"] if cost_source else 0
        simples_bps = cost_source["simplesBps"] if cost_source else 0
        before_tax_cents = cost_source["beforeTaxValueCents"] if cost_source else 0

        if cost_source and purchase_cents > 0 and price_updated > 0:
            calc_arrival = int(round(purchase_cents * (1 + transfer_bps / 10000.0)))
            calc_before_tax = int(round(calc_arrival * (1 + markup_bps / 10000.0)))
            calc_final = int(round(calc_before_tax * (1 + simples_bps / 10000.0)))
            if abs(calc_final - price_updated) > 20:
                formula_mismatch_count += 1
                inconsistencies.append({
                    "severity": "AUDITORIA_FORMULA",
                    "category": "DIVERGENCIA_FORMACAO_PRECO",
                    "code": code,
                    "name": clean_name,
                    "source": "PREÇOS ATUALIZADOS",
                    "detail": f"Esperado pela fórmula R$ {calc_final/100:.2f}, registrado na tabela R$ {price_updated/100:.2f}",
                })

        raw_stock = m_best["stockNum"] if m_best else None
        classification = infer_classification(code, clean_name, sector, raw_stock)

        valid_initial_stock: int | None = None
        stock_quarantined_reason = ""
        if classification == "ESTOQUE_PROPRIO" and m_best is not None:
            if raw_stock is None:
                stock_quarantined_reason = "Saldo em branco na MATRIZ"
            elif raw_stock < 0:
                stock_quarantined_reason = f"Estoque negativo na MATRIZ ({raw_stock})"
            elif raw_stock >= 90000:
                stock_quarantined_reason = f"Saldo artificial de serviço/representação ({raw_stock})"
            elif raw_stock >= 0:
                valid_initial_stock = int(round(raw_stock))
        elif m_best is not None and raw_stock is not None and raw_stock >= 90000:
            stock_quarantined_reason = f"Saldo artificial 10M/99k isolado ({raw_stock})"

        if stock_quarantined_reason:
            quarantined_stock_count += 1
            inconsistencies.append({
                "severity": "QUARENTENA_ESTOQUE",
                "category": "ESTOQUE_BLOQUEADO_IMPORTACAO",
                "code": code,
                "name": clean_name,
                "source": "MATRIZ - PRODUTOS LOJA",
                "detail": stock_quarantined_reason,
            })

        brand = (
            "CRV Lagoa"
            if classification == "REPRESENTACAO"
            else ("DeLaval" if "DELAVAL" in clean_name.upper() or "DELLA" in clean_name.upper() else "Agro Real")
        )
        category = sector if len(sector) >= 2 else (
            "Genética e Sêmen"
            if classification == "REPRESENTACAO"
            else "Serviços Técnicos"
            if classification == "SOB_ENCOMENDA"
            else "Catálogo Geral Loja"
        )

        catalog_items.append({
            "internalCode": code[:40],
            "sku": code[:60],
            "name": clean_name,
            "category": category[:80],
            "brand": brand[:80],
            "unit": infer_unit(clean_name, sector),
            "operationalClassification": classification,
            "salePriceCents": effective_sale_price,
            "priceMatrixCents": price_matrix,
            "priceUpdatedTableCents": price_updated,
            "purchaseCostCents": purchase_cents,
            "transferBps": transfer_bps,
            "arrivalCostCents": arrival_cents,
            "markupBps": markup_bps,
            "simplesBps": simples_bps,
            "beforeTaxValueCents": before_tax_cents,
            "areaTag": area_tag[:120],
            "commercialChannel": "LAGOA" if classification == "REPRESENTACAO" else "LOJA",
            "initialStockQty": valid_initial_stock,
            "active": effective_sale_price > 0 or (valid_initial_stock or 0) > 0,
            "hasPriceConflict": has_price_conflict,
            "stockQuarantinedReason": stock_quarantined_reason,
        })

    bundle = {
        "schemaVersion": "1.0.0",
        "extractedAt": "2026-12-07",
        "privacySanitized": True,
        "company": {
            "companyName": "Agro Real Comércio e Representação Agropecuária",
            "legalName": "Z.I.M REPRESENTAÇÃO COMERCIAL LTDA",
            "cnpj": "23.553.651/0001-04",
            "stateRegistration": "0045981560045",
            "address": "ROD BR-040, 0 - KM 794 - SALVATERRA - Juiz de Fora/MG",
            "cep": "36033-005",
            "phone": "(32) 99955-8451",
            "email": "agroreal23@gmail.com",
        },
        "stats": {
            "matrizRawRows": len(matriz["rows"]),
            "precosRawRows": len(precos),
            "formacaoRawRows": len(formacao),
            "uniqueProductsTotal": len(catalog_items),
            "activePricedOrStocked": sum(1 for c in catalog_items if c["active"]),
            "inactiveUnpriced": sum(1 for c in catalog_items if not c["active"]),
            "validPositiveStockCount": sum(1 for c in catalog_items if (c["initialStockQty"] or 0) > 0),
            "quarantinedStockCount": quarantined_stock_count,
            "priceDivergenceCount": price_divergence_count,
            "formulaMismatchCount": formula_mismatch_count,
            "inconsistenciesTotal": len(inconsistencies),
        },
        "catalogItems": catalog_items,
        "inconsistencies": inconsistencies,
        "inserviceDeliveries": {
            "clientName": "LUIZ MUNIZ DA CRUZ",
            "farmName": "SITIO OURO FINO",
            "closingDateBr": "30/01/2026",
            "fiscalDocNumber": "1237",
            "items": [
                {"code": "87810201", "productName": "FILTRO P/ LEITE 610X95MM 80G 200UN DELAVAL", "invoicedQty": 1, "deliveries": [{"date": "JANEIRO", "qty": 1}], "pendingQty": 0},
                {"code": "1420", "productName": "DELLA SOFT BARRIER 20 LITROS", "invoicedQty": 1, "deliveries": [{"date": "06/02/2026", "qty": 1}], "pendingQty": 0},
                {"code": "1422", "productName": "DELLA WASH 20 LITROS", "invoicedQty": 3, "deliveries": [{"date": "JANEIRO", "qty": 1}, {"date": "29/05/2026", "qty": 1}, {"date": "12/06/2026", "qty": 1}], "pendingQty": 0},
                {"code": "1412", "productName": "DELLA SUPER 20L", "invoicedQty": 3, "deliveries": [{"date": "JANEIRO", "qty": 1}, {"date": "06/02/2026", "qty": 1}, {"date": "29/05/2026", "qty": 1}], "pendingQty": 0},
                {"code": "89600301", "productName": "DELLA PRE DIPPING ULTRA 20LT", "invoicedQty": 2, "deliveries": [{"date": "06/02/2026", "qty": 1}, {"date": "29/05/2026", "qty": 1}], "pendingQty": 0},
                {"code": "92466301", "productName": "SOLUÇÃO DE BORRACHA P/ VACUOMETRO", "invoicedQty": 1, "deliveries": [{"date": "06/02/2026", "qty": 1}], "pendingQty": 0},
                {"code": "37", "productName": "VALVULA DE DRENO TRANSPARENTE P/ RESERVATÓRIO 45L", "invoicedQty": 1, "deliveries": [{"date": "06/02/2026", "qty": 1}], "pendingQty": 0},
            ],
        },
        "contas2025": extract_contas_2025(),
        "gestao2025": extract_gestao_2025(),
        "commissionPoliciesNonPii": [
            {"code": "VEND-FLAVIO", "name": "Flávio", "role": "VENDEDOR", "commissionRateBps": 300, "technicalServiceRateBps": 0, "notes": "Comissão comercial 3% sobre vendas"},
            {"code": "VEND-WLADIMIR", "name": "Wladimir", "role": "VENDEDOR", "commissionRateBps": 300, "technicalServiceRateBps": 0, "notes": "Comissão comercial 3% sobre vendas"},
            {"code": "TEC-LEO", "name": "Léo", "role": "VENDEDOR", "commissionRateBps": 200, "technicalServiceRateBps": 2500, "notes": "2% venda produtos · 10% mão de obra c/ ajudante · 25% mão de obra sozinho"},
            {"code": "VEND-JUNINHO", "name": "Juninho", "role": "VENDEDOR", "commissionRateBps": 0, "technicalServiceRateBps": 0, "notes": "Cadastro operacional"},
            {"code": "VEND-THAYNAN", "name": "Thaynan", "role": "VENDEDOR", "commissionRateBps": 0, "technicalServiceRateBps": 0, "notes": "Cadastro operacional"},
        ],
    }

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(bundle, ensure_ascii=False), encoding="utf-8")
    print("EXTRACTION COMPLETE:")
    print(json.dumps(bundle["stats"], indent=2, ensure_ascii=False))
    print(f"Bundle written to {OUT_PATH} ({OUT_PATH.stat().st_size / 1024 / 1024:.2f} MB)")


if __name__ == "__main__":
    build_bundle()
