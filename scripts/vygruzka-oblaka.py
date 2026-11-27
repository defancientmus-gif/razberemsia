#!/usr/bin/env python3
"""Выгрузка облака Разберёмся перед переездом — только чтение.

Зачем: переезд на свой Supabase упирается в пароль базы (руки Жени). Без пароля
данные людей можно снять служебным ключом через REST и admin API — так же Гили
снял свою выгрузку 21.11. С выгрузкой переезд идёт путём (а): auth.users с теми же
id, и заметки на телефонах остаются под тем же ключом.
Чего это НЕ значит: ничего не пишет и не удаляет в облаке; ключ не печатает.

Ключ: файл ~/Documents/Гили/окно/.облако (тот же проект izvwgyud…), или RZ_SB_KEY.
Куда: backups/vygruzka-oblaka-<дата>/ — backups/ в .gitignore (там заметки людей).
Запуск: python3 -I scripts/vygruzka-oblaka.py
"""
import json, os, sys, time, urllib.request, urllib.error
from pathlib import Path

URL = "https://izvwgyudjbxlixzrgpuv.supabase.co"
KEY_FILE = Path.home() / "Documents/Гили/окно/.облако"
TABLES = ["user_state", "push_subscriptions", "reminders"]  # notes (20260525) клиент не пишет
ROOT = Path(__file__).resolve().parent.parent


def key():
    k = os.environ.get("RZ_SB_KEY") or (KEY_FILE.read_text().strip() if KEY_FILE.exists() else "")
    if not k:
        sys.exit("✗ нет служебного ключа (RZ_SB_KEY или " + str(KEY_FILE) + ")")
    return k


def get(path, k):
    req = urllib.request.Request(URL + path, headers={"apikey": k, "Authorization": "Bearer " + k})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())


def main():
    k = key()
    out = ROOT / "backups" / ("vygruzka-oblaka-" + time.strftime("%Y-%m-%d"))
    out.mkdir(parents=True, exist_ok=True)
    itog, bad = {}, 0
    for t in TABLES:
        try:
            rows, off = [], 0
            while True:
                part = get(f"/rest/v1/{t}?select=*&limit=500&offset={off}", k)
                rows += part
                if len(part) < 500:
                    break
                off += 500
            (out / f"{t}.json").write_text(json.dumps(rows, ensure_ascii=False, indent=1))
            itog[t] = len(rows)
        except urllib.error.HTTPError as e:
            itog[t] = f"HTTP {e.code}"
            if e.code == 403:  # 28.11: user_state делали в панели, service_role без SELECT
                itog[t] += f" — нужен один раз в SQL-редакторе панели: GRANT SELECT ON public.{t} TO service_role;"
            bad += 1
    try:
        users, page = [], 1
        while True:
            part = get(f"/auth/v1/admin/users?page={page}&per_page=200", k).get("users", [])
            users += part
            if len(part) < 200:
                break
            page += 1
        (out / "auth_users.json").write_text(json.dumps(users, ensure_ascii=False, indent=1))
        itog["auth_users"] = len(users)
    except urllib.error.HTTPError as e:
        itog["auth_users"] = f"HTTP {e.code}"
        bad += 1
    # сверка: у каждой строки user_state есть учётка
    try:
        st = json.loads((out / "user_state.json").read_text())
        ids = {u["id"] for u in json.loads((out / "auth_users.json").read_text())}
        sirot = [r["user_id"] for r in st if r.get("user_id") not in ids]
        itog["заметок_всего"] = sum(len(r.get("notes") or []) for r in st)
        itog["строк_без_учётки"] = len(sirot)
    except Exception as e:  # noqa
        itog["сверка"] = "не вышла: " + type(e).__name__
        bad += 1
    (out / "ИТОГ.json").write_text(json.dumps(itog, ensure_ascii=False, indent=1))
    print(("✓" if not bad else "✗"), out.relative_to(ROOT), json.dumps(itog, ensure_ascii=False))
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
