#!/usr/bin/env python3
"""Project a verified 009 Meituan order export into privacy-safe hourly evidence.

The official .xls download is an OOXML ZIP. No order, guest, or price fields
are printed or persisted. An empty hour is pending unless an operator confirms
the official single-day, purchase-time, all-status filter and its displayed count.
"""

import argparse
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
import hashlib
from io import BytesIO
import json
from pathlib import Path
import re
import sys
import xml.etree.ElementTree as ET
import zipfile


NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
CORE_NS = "{http://purl.org/dc/terms/}"
SHANGHAI = timezone(timedelta(hours=8))
TENANT_ID = "10000000-0000-4000-8000-000000000001"
HOTEL_ID = "6a3cc0e8-7915-45dd-abe2-52aba7ae6ab9"
POI_ID = "1492755909"
HOTEL_NAME = "四方馆白宫See City·爱立斯高空城景酒店（贵阳花果园购物中心店）"
MAX_EXPORT_BYTES = 30_000_000
MAX_PART_BYTES = 64_000_000
MAX_UNCOMPRESSED_BYTES = 96_000_000
MAX_ZIP_PARTS = 50
MAX_ORDERS = 10_000
REALIZED = {"已入住", "已离店"}
ACCEPTED = "已接受"
EXCLUDED = {"已取消", "已退款", "已终止", "已拒单"}
HEADERS = {
    "A": "订单号", "C": "订单状态", "D": "购买时间【平台】",
    "E": "酒店名称", "F": "POIID", "H": "房间数",
    "I": "入住日期", "J": "离店日期", "K": "入住晚数",
}
PURCHASE_TIME = re.compile(r"^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})【美团】$")


class ProjectionError(Exception):
    pass


def fail(code):
    raise ProjectionError(code)


def iso_time(value, code):
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            fail(code)
        return parsed.astimezone(SHANGHAI)
    except (ValueError, TypeError):
        fail(code)


def xml_part(archive, name):
    try:
        item = archive.getinfo(name)
        if item.file_size > MAX_PART_BYTES:
            fail("EXPORT_PART_TOO_LARGE")
        return ET.fromstring(archive.read(item))
    except (KeyError, ET.ParseError, RuntimeError):
        fail("EXPORT_FORMAT_INVALID")


def read_rows(archive):
    workbook = xml_part(archive, "xl/workbook.xml")
    if len(workbook.findall(f"{NS}sheets/{NS}sheet")) != 1:
        fail("EXPORT_SHEET_SCOPE_INVALID")
    shared = []
    if "xl/sharedStrings.xml" in archive.namelist():
        shared = ["".join(node.itertext()) for node in xml_part(archive, "xl/sharedStrings.xml").findall(f"{NS}si")]
    sheet = xml_part(archive, "xl/worksheets/sheet1.xml")
    data = sheet.find(f"{NS}sheetData")
    if data is None:
        fail("EXPORT_FORMAT_INVALID")
    rows = []
    for row in data.findall(f"{NS}row"):
        cells = {}
        for cell in row.findall(f"{NS}c"):
            if cell.find(f"{NS}f") is not None:
                fail("EXPORT_FORMULA_FORBIDDEN")
            match = re.fullmatch(r"([A-Z]+)\d+", cell.get("r", ""))
            if not match or match.group(1) in cells:
                fail("EXPORT_FORMAT_INVALID")
            column = match.group(1)
            kind = cell.get("t", "n")
            if kind == "inlineStr":
                node = cell.find(f"{NS}is")
                value = "".join(node.itertext()) if node is not None else ""
            elif kind == "s":
                try:
                    index = int(cell.findtext(f"{NS}v", ""))
                    if index < 0:
                        fail("EXPORT_FORMAT_INVALID")
                    value = shared[index]
                except (ValueError, TypeError, IndexError):
                    fail("EXPORT_FORMAT_INVALID")
            elif kind in {"n", "str"}:
                value = cell.findtext(f"{NS}v", "") or ""
            else:
                fail("EXPORT_CELL_TYPE_INVALID")
            cells[column] = value.strip()
        if cells:
            rows.append(cells)
        if len(rows) > MAX_ORDERS + 1:
            fail("EXPORT_TOO_MANY_ROWS")
    if not rows or any(rows[0].get(col) != title for col, title in HEADERS.items()):
        fail("EXPORT_HEADERS_INVALID")
    if len(rows) == 1:
        fail("EXPORT_EMPTY_SCOPE_UNVERIFIABLE")
    return rows[1:]


def workbook_created_at(archive):
    core = xml_part(archive, "docProps/core.xml")
    value = core.findtext(f"{CORE_NS}created")
    if not value:
        fail("EXPORT_CREATED_AT_MISSING")
    return iso_time(value, "EXPORT_CREATED_AT_INVALID")


def project(path, business_date, through_hour, observed_at, expected_count, full_scope_confirmed):
    try:
        target = date.fromisoformat(business_date)
    except ValueError:
        fail("BUSINESS_DATE_INVALID")
    if target.isoformat() != business_date or not 1 <= through_hour <= 24:
        fail("PROJECTION_WINDOW_INVALID")
    observed = iso_time(observed_at, "OBSERVED_AT_INVALID")
    verified = datetime.now(SHANGHAI)
    start = datetime.combine(target, datetime.min.time(), SHANGHAI)
    if observed > verified or observed < start + timedelta(hours=through_hour):
        fail("PROJECTION_WINDOW_INCOMPLETE")
    if full_scope_confirmed != (expected_count is not None):
        fail("FULL_SCOPE_REQUIRES_EXPECTED_COUNT")
    if path.stat().st_size > MAX_EXPORT_BYTES:
        fail("EXPORT_TOO_LARGE")
    raw = path.read_bytes()
    if len(raw) > MAX_EXPORT_BYTES:
        fail("EXPORT_TOO_LARGE")
    digest = hashlib.sha256(raw).hexdigest()
    try:
        with zipfile.ZipFile(BytesIO(raw)) as archive:
            parts = archive.infolist()
            if len(parts) > MAX_ZIP_PARTS or sum(part.file_size for part in parts) > MAX_UNCOMPRESSED_BYTES:
                fail("EXPORT_FORMAT_INVALID")
            created = workbook_created_at(archive)
            if not created <= observed <= created + timedelta(minutes=30):
                fail("OBSERVED_AT_EXPORT_MISMATCH")
            rows = read_rows(archive)
    except (zipfile.BadZipFile, OSError):
        fail("EXPORT_FORMAT_INVALID")
    if expected_count is not None and len(rows) != expected_count:
        fail("EXPORT_COUNT_MISMATCH")

    by_hour = defaultdict(list)
    order_hours = defaultdict(set)
    for row in rows:
        match = PURCHASE_TIME.fullmatch(row.get("D", ""))
        if not match:
            fail("PURCHASE_TIME_UNATTRIBUTABLE")
        try:
            purchase = datetime.fromisoformat(match.group(1)).replace(tzinfo=SHANGHAI)
        except ValueError:
            fail("PURCHASE_TIME_UNATTRIBUTABLE")
        if purchase.date() != target or purchase > created or purchase > observed:
            fail("EXPORT_DATE_SCOPE_INVALID")
        if row.get("F") != POI_ID or row.get("E") != HOTEL_NAME:
            fail("EXPORT_HOTEL_SCOPE_INVALID")
        hour = purchase.hour + 1  # hour 17 covers 16:00:00–16:59:59.
        by_hour[hour].append(row)
        if row.get("A"):
            order_hours[row["A"]].add(hour)

    duplicate_hours = set()
    counts = Counter(row.get("A", "") for row in rows)
    for order_id, count in counts.items():
        if count > 1:
            duplicate_hours.update(order_hours.get(order_id, ()))

    hourly = {}
    pending = []
    for hour in range(1, through_hour + 1):
        group = by_hour.get(hour, [])
        if not group and not full_scope_confirmed:
            pending.append(hour)
            continue
        if hour in duplicate_hours:
            pending.append(hour)
            continue
        rooms = 0
        uncertain = False
        for row in group:
            status = row.get("C", "")
            if not row.get("A") or status not in REALIZED | EXCLUDED | {ACCEPTED}:
                uncertain = True
                continue
            try:
                quantity = int(row.get("H", ""))
                nights = int(row.get("K", ""))
                checkin = date.fromisoformat(row.get("I", ""))
                checkout = date.fromisoformat(row.get("J", ""))
                if quantity <= 0 or nights <= 0 or (checkout - checkin).days != nights:
                    uncertain = True
                    continue
            except ValueError:
                uncertain = True
                continue
            if checkin != target or status in EXCLUDED:
                continue
            if status == ACCEPTED:
                uncertain = True
            elif status in REALIZED:
                rooms += quantity
        if uncertain:
            pending.append(hour)
        else:
            hourly[str(hour)] = {"hour": hour, "netRooms": rooms, "verified": True,
                                 "verifiedAt": verified.isoformat(timespec="seconds")}

    return {
        "version": 1, "tenantId": TENANT_ID, "hotelId": HOTEL_ID,
        "platformCode": "MEITUAN", "poiId": POI_ID,
        "source": "MEITUAN_OFFICIAL_ORDER_EXPORT",
        "basis": "SAME_NIGHT_REALIZED_PURCHASE_HOUR_AT_EXPORT",
        "businessDate": business_date, "observedAt": observed.isoformat(timespec="seconds"),
        "verifiedThroughHour": through_hour, "orderCount": len(rows),
        "pendingHours": pending, "fileSha256": digest, "hourly": hourly,
        "fullScopeConfirmed": full_scope_confirmed,
        **({"expectedCount": expected_count} if expected_count is not None else {}),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--export", type=Path, required=True, help="official 009 Meituan single-day all-status .xls export")
    parser.add_argument("--date", required=True, help="purchase date YYYY-MM-DD")
    parser.add_argument("--through-hour", type=int, required=True, help="last completed hour, 1-24; 17 means through 17:00")
    parser.add_argument("--observed-at", required=True, help="actual export observation time with timezone")
    parser.add_argument("--expected-count", type=int, help="total shown by official filtered order page; required to prove empty hours")
    parser.add_argument("--full-scope-confirmed", action="store_true",
                        help="operator confirmed single purchase date and all statuses on official filter page; requires --expected-count")
    args = parser.parse_args()
    try:
        if args.expected_count is not None and args.expected_count < 0:
            fail("EXPORT_COUNT_INVALID")
        result = project(args.export, args.date, args.through_hour, args.observed_at,
                         args.expected_count, args.full_scope_confirmed)
        print(json.dumps(result, ensure_ascii=False, separators=(",", ":")))
    except (ProjectionError, OSError) as error:
        code = str(error) if isinstance(error, ProjectionError) else "EXPORT_UNREADABLE"
        print(json.dumps({"error": code}), file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
