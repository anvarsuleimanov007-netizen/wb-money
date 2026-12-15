#!/usr/bin/env python3
"""Локальная загрузка финансов WB. Ключ вводит только владелец, вне чата.

Без зависимостей. Не запускается в GitHub Actions. Не публикует данные.
"""
import argparse
import base64
import ctypes
import getpass
import json
import os
import ssl
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path

HOST = 'https://finance-api.wildberries.ru'
LIST = '/api/finance/v1/sales-reports/list'
DETAIL = '/api/finance/v1/sales-reports/detailed/'
TOTALS = {
    'retailAmountSum': 'retailAmount', 'forPaySum': 'forPay',
    'deliveryServiceSum': 'deliveryService', 'paidStorageSum': 'paidStorage',
    'paidAcceptanceSum': 'paidAcceptance', 'deductionSum': 'deduction',
    'penaltySum': 'penalty', 'additionalPaymentSum': 'additionalPayment',
    'cashbackAmountSum': 'cashbackAmount', 'cashbackDiscountSum': 'cashbackDiscount',
    'cashbackCommissionChangeSum': 'cashbackCommissionChange',
}
FIELDS = ['rrdId', 'reportId', 'currency', 'docTypeName', 'sellerOperName', *TOTALS.values()]
# Правила ограничены известными видами операций и полями контроля. Новые названия
# или неожиданные суммы остаются неизвестными, даже если итог случайно совпал.
LOYALTY_FIELDS = {'cashbackAmount', 'cashbackDiscount', 'cashbackCommissionChange'}
SIGNED_TOTALS = {'retailAmountSum', 'forPaySum', 'cashbackAmountSum', 'cashbackDiscountSum', 'cashbackCommissionChangeSum'}
OP_RULES = {
    ('Продажа', 'Продажа'): {'retailAmount', 'forPay'} | LOYALTY_FIELDS,
    ('Возврат', 'Возврат'): {'retailAmount', 'forPay'} | LOYALTY_FIELDS,
    ('Доставка', ''): {'deliveryService'},
    ('Хранение', ''): {'paidStorage'},
    ('Удержание', ''): {'deduction'},
    ('Штраф', ''): {'penalty'},
    ('Корректировка эквайринга', 'Продажа'): {'forPay'},
    ('Добровольная компенсация при возврате', 'Продажа'): {'forPay'},
    ('Компенсация скидки по программе лояльности', 'Продажа'): LOYALTY_FIELDS,
    ('Компенсация скидки по программе лояльности', 'Возврат'): LOYALTY_FIELDS,
    # Эти строки не добавляются второй раз к 11 контрольным колонкам.
    # Другие поля возмещения (например rebillLogisticCost) здесь не проверяются.
    ('Возмещение за выдачу и возврат товаров на ПВЗ', 'Продажа'): set(),
    ('Возмещение издержек по перемещению и операционной обработке товара', ''): set(),
}

# Исторические названия: разрешаем только подтверждённые финансовые поля.
OP_RULES.update({
 ('Возмещение издержек по перевозке/по складским операциям с товаром',''):set(),
 ('Логистика',''):{'deliveryService'},
 ('Обработка товара',''):{'paidAcceptance'},
 ('Услуга по обработке Товара',''):{'paidAcceptance'},
 ('Сумма баллов, удержанных в рамках акции "Баллы за отзывы"',''):{'cashbackAmount'},
 ('Стоимость участия в программе лояльности',''):{'cashbackCommissionChange'},
 ('Коррекция стоимости доставки',''):{'deliveryService'},
 ('Коррекция продаж','Продажа'):{'forPay'},
 ('Коррекция хранения',''):{'paidStorage'},
 ('Сумма баллов, удержанных за покупку товаров','Возврат'):{'cashbackAmount'},
 ('Стоимость участия в программе лояльности','Возврат'):{'cashbackCommissionChange'},
 ('Возмещение за выдачу и возврат товаров на ПВЗ','Возврат'):set(),
 ('Коррекция компенсации скидки по программе лояльности','Продажа'):LOYALTY_FIELDS,
 ('Коррекция возвратов','Возврат'):{'forPay'},
 ('Коррекция компенсации скидки по программе лояльности','Возврат'):LOYALTY_FIELDS,
})

SERVICE = b'wb-money-local-finance'
# Отдельная запись для персонального токена; ранее введённый базовый не меняем.
ACCOUNT = b'personal-finance-read-only'
DATA_DIR = Path.home() / 'Library' / 'Application Support' / 'WB Money'


class SyncError(Exception):
    pass


def money(value):
    if isinstance(value, bool) or value is None:
        raise ValueError('В отчёте отсутствует денежная сумма.')
    try:
        result = Decimal(str(value))
        if not result.is_finite() or abs(result) > Decimal('1000000000000') or result != result.quantize(Decimal('.01')):
            raise ValueError('Неверная сумма или точность денежного поля.')
        return result
    except (InvalidOperation, TypeError):
        raise ValueError('Неверная денежная сумма.') from None


def amount(value):
    return format(money(value), '.2f')


def identifier(value):
    if isinstance(value, bool) or not str(value).isdigit() or int(value) <= 0:
        raise ValueError('Неверный идентификатор строки или отчёта.')
    return str(int(value))


def week_range(start):
    day = date.fromisoformat(start)
    if day.weekday() != 0 or day < date(2024, 1, 29):
        raise ValueError('Укажите понедельник завершённой недели, начиная с 29.01.2024.')
    return day.isoformat(), (day + timedelta(days=6)).isoformat()


def last_week(today=None):
    day = date.fromisoformat(today) if today else datetime.now(timezone(timedelta(hours=5))).date()
    return week_range((day - timedelta(days=day.weekday() + 7)).isoformat())


def sanitize_summary(item):
    start, end = str(item.get('dateFrom', ''))[:10], str(item.get('dateTo', ''))[:10]
    first, last = date.fromisoformat(start), date.fromisoformat(end)
    if (first < date(2024, 1, 29) or last < first or
            first - timedelta(days=first.weekday()) != last - timedelta(days=last.weekday()) or
            item.get('currency') != 'RUB'):
        raise ValueError('Неверный период отчёта WB или валюта. Ожидается часть выбранной недели в рублях.')
    totals = {k: amount(item[k]) if item.get(k) is not None else None for k in TOTALS}
    for key in ['retailAmountSum', 'forPaySum']:
        if totals[key] is None: raise ValueError('Отсутствуют основные итоги WB.')
    payment = amount(item['paymentSchedule']) if item.get('paymentSchedule') is not None else None
    bank = amount(item['bankPaymentSum']) if item.get('bankPaymentSum') is not None else None
    expenses = ['deliveryServiceSum', 'paidStorageSum', 'paidAcceptanceSum', 'penaltySum',
                'deductionSum', 'additionalPaymentSum', 'cashbackAmountSum', 'cashbackCommissionChangeSum']
    payout = None
    if payment is not None and bank is not None and all(totals[k] is not None for k in expenses):
        calculated = money(totals['forPaySum']) - sum((money(totals[k]) for k in expenses), Decimal(0)) - money(payment)
        difference = calculated - money(bank)
        payout = dict(calculated=amount(calculated), difference=amount(difference), matched=difference == 0)
    return dict(id=identifier(item.get('reportId')), start=start, end=end, currency='RUB',
                reportType=item.get('reportType'), totals=totals, bankPayment=bank,
                paymentSchedule=payment, payoutCheck=payout)


def sanitize_row(item):
    if not isinstance(item, dict) or item.get('currency') != 'RUB':
        raise ValueError('Повреждённая строка или неизвестная валюта.')
    result = {k: item[k] for k in FIELDS if k in item}
    result['rrdId'] = identifier(item.get('rrdId'))
    result['reportId'] = identifier(item.get('reportId'))
    for key in TOTALS.values():
        result[key] = amount(item[key]) if item.get(key) is not None else None
    for key in ['docTypeName', 'sellerOperName']:
        if not isinstance(result.get(key), str) or len(result[key]) > 200:
            raise ValueError('Неизвестный вид операции WB.')
    return result


def list_reports(request, start, end, limit=1000):
    reports, seen = [], set()
    for offset in range(0, 100000, limit):
        page = request(LIST, dict(dateFrom=start, dateTo=end, period='weekly', limit=limit, offset=offset))
        if page is None: break
        if not isinstance(page, list): raise ValueError('Неверный список отчётов WB.')
        for item in page:
            report = sanitize_summary(item)
            if report['start'] < start or report['end'] > end:
                raise ValueError('WB вернул отчёт за другой период; требуется ручная проверка.')
            if report['id'] in seen: raise ValueError('Повтор номера отчёта в списке WB.')
            seen.add(report['id']); reports.append(item)
        if len(page) < limit: break
    else: raise ValueError('Слишком много страниц списка отчётов.')
    return reports


def details(request, report_id):
    rows, seen, cursor = [], set(), 0
    for _ in range(1000):
        page = request(DETAIL + identifier(report_id), dict(limit=100000, rrdId=cursor, fields=FIELDS))
        if page is None: return rows  # Полнота подтверждена только HTTP 204.
        if not isinstance(page, list) or not page:
            raise ValueError('WB вернул пустой ответ без подтверждения завершения (204).')
        for original in page:
            row = sanitize_row(original)
            rid = int(row['rrdId'])
            if row['reportId'] != report_id or rid in seen or rid <= cursor:
                raise ValueError('Повтор строки, неверный отчёт или курсор не движется.')
            seen.add(rid); rows.append(row); cursor = rid
    raise ValueError('Превышено число страниц детализации; результат не сохранён.')


def period_details(request, start, end, period="weekly"):
    first, last = date.fromisoformat(start), date.fromisoformat(end)
    if period not in ('weekly','daily') or first > last or first < date(2024, 1, 29): raise ValueError('Неверный период загрузки.')
    rows, seen, cursor = [], set(), 0
    for _ in range(1000):
        page = request(DETAIL.rstrip('/'), dict(dateFrom=start, dateTo=end, period=period, limit=100000, rrdId=cursor, fields=FIELDS))
        if page is None: return rows
        if not isinstance(page, list) or not page: raise ValueError('Нет подтверждения полноты 204.')
        for original in page:
            row = sanitize_row(original)
            rid = int(row['rrdId'])
            key = (row['reportId'], row['rrdId'])
            if key in seen or rid <= cursor: raise ValueError('Повтор строки или неверный курсор периода.')
            seen.add(key); rows.append(row); cursor = rid
    raise ValueError('Превышено число страниц периода.')


def known_operation(row):
    key = row['sellerOperName'], row['docTypeName']
    allowed = OP_RULES.get(key)
    if allowed is None: return False
    for field in TOTALS.values():
        if row[field] is None: return False
        if field not in allowed and money(row[field]) != 0: return False
    if key in [('Продажа', 'Продажа'), ('Возврат', 'Возврат')]:
        if money(row['retailAmount']) < 0 or money(row['forPay']) < 0: return False
    return True


def make_report(header, rows):
    result = sanitize_summary(header)
    if not rows: raise ValueError('Отчёт не содержит детализации; результат не сохранён.')
    sums = {k: Decimal(0) for k in TOTALS}
    missing, unknown, sales, returns = set(), 0, Decimal(0), Decimal(0)
    seen = set()
    for item in rows:
        row = sanitize_row(item)
        if row['reportId'] != result['id'] or row['rrdId'] in seen:
            raise ValueError('Неверный номер отчёта или дубликат строки.')
        seen.add(row['rrdId'])
        for k in ['retailAmount', 'forPay']:
            if row[k] is None: raise ValueError('Основные суммы детализации отсутствуют.')
        sale = row['docTypeName'] == 'Продажа' and row['sellerOperName'] == 'Продажа'
        ret = row['docTypeName'] == 'Возврат' and row['sellerOperName'] == 'Возврат'
        if not known_operation(row):
            unknown += 1
        if sale: sales += money(row['retailAmount'])
        if ret: returns += money(row['retailAmount'])
        for key, field in TOTALS.items():
            if row[field] is None:
                missing.add(key); continue
            sign = -1 if key in SIGNED_TOTALS and row['docTypeName'] == 'Возврат' else 1
            sums[key] += sign * money(row[field])
    differences = {k: amount(sums[k] - money(v)) if v is not None and k not in missing else None
                   for k, v in result['totals'].items()}
    matched = bool(rows) and unknown == 0 and all(v == '0.00' for v in differences.values())
    result.update(rowCount=len(rows), checks=dict(matched=matched, unknownRows=unknown,
                  sales=amount(sales), returns=amount(returns), differences=differences))
    return result


def bundle(reports, start, end):
    return dict(kind='wb-money-wb-import', version=1, start=start, end=end,
                fetchedAt=datetime.now(timezone.utc).isoformat(timespec='seconds'), reports=reports)


def save_bundle(directory, payload, rows):
    directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    stem = 'wb-' + payload['start'] + '-' + uuid.uuid4().hex
    # Все результаты пишем в новые файлы. Существующие не заменяются.
    raw_path, import_path = directory / (stem + '-details.json'), directory / (stem + '-import.json')
    for path, data in [(raw_path, [sanitize_row(r) for r in rows]), (import_path, payload)]:
        encoded = (json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + '\n').encode()
        descriptor = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        with os.fdopen(descriptor, 'wb') as stream: stream.write(encoded)
    return import_path


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise SyncError('Перенаправление WB заблокировано; ключ не передан другому адресу.')


class Client:
    def __init__(self, token, interval=61):
        self.token, self.interval, self.last = token, interval, {}

    def request(self, path, body):
        if not (path in (LIST, DETAIL.rstrip('/')) or (path.startswith(DETAIL) and path[len(DETAIL):].isdigit())):
            raise SyncError('Запрос вне разрешённых методов финансов WB.')
        group = 'list' if path == LIST else 'details'
        delay = self.interval - (time.monotonic() - self.last.get(group, -1e20))
        if delay > 0:
            print('Ожидание лимита WB: примерно %d сек.' % (delay + 1), flush=True)
            time.sleep(delay)
        self.last[group] = time.monotonic()
        request = urllib.request.Request(HOST + path, data=json.dumps(body).encode(),
                  headers={'Authorization': self.token, 'Content-Type': 'application/json'}, method='POST')
        try:
            # Не передаём Authorization при редиректах.
            opener = urllib.request.build_opener(NoRedirect())
            with opener.open(request, timeout=60) as response:
                if response.status == 204: return None
                if response.status != 200: raise SyncError('Неожиданный статус ответа WB.')
                data = response.read(100_000_001)
            if len(data) > 100_000_000: raise SyncError('Ответ WB слишком большой.')
            return json.loads(data, parse_float=Decimal)
        except urllib.error.HTTPError as error:
            messages = {401:'Ключ WB не принят или истёк.', 403:'Нет доступа к финансам WB. Проверьте категорию и тип токена.',
                        402:'WB требует оплату. Загрузка остановлена; ничего не подключаем.',
                        429:'Лимит WB исчерпан. Повторите запуск позднее.'}
            raise SyncError(messages.get(error.code, 'Ошибка сервера WB (HTTP %d). Повторите позднее.' % error.code)) from None
        except (urllib.error.URLError, TimeoutError, OSError):
            raise SyncError('Нет ответа WB. Проверьте интернет и повторите; частичные данные не импортируются.') from None
        except (ValueError, InvalidOperation):
            raise SyncError('WB вернул повреждённый ответ. Частичные данные не импортируются.') from None


def keychain(save=None):
    """Секрет получает только запущенный владельцем скрипт. Никогда не печатает его."""
    security = ctypes.CDLL('/System/Library/Frameworks/Security.framework/Security')
    security.SecKeychainFindGenericPassword.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_char_p,
        ctypes.c_uint32, ctypes.c_char_p, ctypes.POINTER(ctypes.c_uint32), ctypes.POINTER(ctypes.c_void_p), ctypes.c_void_p]
    security.SecKeychainAddGenericPassword.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_char_p,
        ctypes.c_uint32, ctypes.c_char_p, ctypes.c_uint32, ctypes.c_char_p, ctypes.c_void_p]
    security.SecKeychainItemFreeContent.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
    if save is not None:
        data = save.encode('utf-8')
        status = security.SecKeychainAddGenericPassword(None, len(SERVICE), SERVICE, len(ACCOUNT), ACCOUNT, len(data), data, None)
        if status == -25299: raise SyncError('Ключ уже есть в Связке ключей. Измените его вручную в приложении «Связка ключей».')
        if status: raise SyncError('macOS не сохранила ключ (код %d).' % status)
        return None
    length, content = ctypes.c_uint32(), ctypes.c_void_p()
    status = security.SecKeychainFindGenericPassword(None, len(SERVICE), SERVICE, len(ACCOUNT), ACCOUNT,
                                                    ctypes.byref(length), ctypes.byref(content), None)
    if status == -25300: return None
    if status: raise SyncError('macOS не предоставила ключ (код %d).' % status)
    try: return ctypes.string_at(content, length.value).decode('utf-8')
    finally: security.SecKeychainItemFreeContent(None, content)


def token_access(token):
    """Только признаки доступа. Без ID продавца, самого JWT и других полей.

    Локальное чтение неподписанных claims — подсказка для диагностики, не проверка
    подлинности или подтверждение доступа сервером WB.
    """
    try:
        part = token.split('.')[1]
        payload = json.loads(base64.urlsafe_b64decode(part + '=' * (-len(part) % 4)))
        scope = int(payload['s'])
        return dict(type={1:'base', 2:'test', 3:'personal', 4:'service'}.get(payload.get('acc'), 'unknown'),
                    finance=bool(scope & (1 << 13)), readOnly=bool(scope & (1 << 30)),
                    sandbox=payload.get('t') is True, expired=float(payload['exp']) <= time.time())
    except (ValueError, KeyError, IndexError, TypeError):
        raise SyncError('Не удалось проверить тип и категории ключа. Значение ключа не выводится.') from None


def check_setup_token(token):
    flags = token_access(token)
    if flags['type'] != 'personal':
        raise SyncError('Нужен Персональный токен WB. Базовый или сервисный ключ для этой программы не подходит.')
    if not flags['finance']:
        raise SyncError('В ключе не выбрана категория Финансы. Создайте персональный ключ с этой категорией.')
    if not flags['readOnly']:
        raise SyncError('Выберите уровень Только чтение при создании персонального ключа WB.')
    if flags['sandbox'] or flags['expired']:
        raise SyncError('Нужен действующий персональный ключ для рабочего кабинета WB, без тестового режима.')


def prompt_token():
    """Защищённое окно macOS. Содержимое получает только локальный процесс."""
    script = '''tell application "Terminal"
activate
set response to display dialog "Вставьте персональный ключ WB (Финансы, Только чтение) с помощью ⌘V. Поле защищено: символы заменяются точками." default answer "" with hidden answer buttons {"Отмена", "Подключить"} default button "Подключить" cancel button "Отмена" with title "Деньги WB — подключение"
return text returned of response
end tell'''
    result = subprocess.run(['/usr/bin/osascript', '-e', script], capture_output=True, text=True)
    if result.returncode:
        raise SyncError('Ввод ключа отменён или macOS не открыла окно. Ключ не сохранён.')
    return result.stdout.strip()


def main():
    parser = argparse.ArgumentParser(description='Локально получить отчёты WB без публикации данных.')
    parser.add_argument('--week', help='Понедельник завершённой недели, ГГГГ-ММ-ДД; по умолчанию предыдущая неделя')
    parser.add_argument('--setup', action='store_true', help='Владелец вводит ключ в скрытом поле терминала')
    parser.add_argument('--setup-gui', action='store_true', help='Владелец вставляет ключ в отдельное защищённое окно macOS')
    parser.add_argument('--check-token', action='store_true', help='Показать только тип и признаки доступа, без ключа и ID продавца')
    args = parser.parse_args()
    try:
        if args.setup or args.setup_gui:
            if not args.setup_gui and not sys.stdin.isatty(): raise SyncError('Ввод ключа разрешён только в локальном терминале владельца.')
            print('Введите персональный токен WB: Финансы, Только чтение. Значение ключа не выводится.')
            secret = prompt_token() if args.setup_gui else getpass.getpass('Ключ WB: ').strip()
            if not secret or any(c.isspace() for c in secret): raise SyncError('Ключ пуст или содержит пробелы.')
            check_setup_token(secret)
            keychain(save=secret)
            print('Ключ сохранён в системной Связке ключей. В файлы и чат он не записан.')
            return 0
        if args.check_token:
            token = keychain()
            if not token: raise SyncError('Запись ключа WB не найдена.')
            print(json.dumps(token_access(token), ensure_ascii=False))
            return 0
        start, end = week_range(args.week) if args.week else last_week()
        if date.fromisoformat(end) >= datetime.now(timezone(timedelta(hours=5))).date():
            raise SyncError('Выберите завершённую неделю.')
        token = keychain()
        if not token:
            raise SyncError('Сначала дважды щёлкните «Подключить WB.command» и введите ключ локально.')
        check_setup_token(token)
        client, reports, rows = Client(token), [], []
        print('Загрузка WB: %s — %s. Отчёт за последнюю неделю может появиться позднее.' % (start, end), flush=True)
        headers = list_reports(client.request, start, end)
        if not headers: raise SyncError('WB пока не вернул недельных отчётов. Попробуйте позже или выберите другую неделю.')
        for header in headers:
            report_id = identifier(header['reportId'])
            print('Загружаем все строки отчёта №' + report_id, flush=True)
            part = details(client.request, report_id)
            reports.append(make_report(header, part)); rows.extend(part)
        path = save_bundle(DATA_DIR / 'exports', bundle(reports, start, end), rows)
        print('Файл для приложения: ' + str(path))
        if not all(r['checks']['matched'] for r in reports):
            print('Есть расхождения или нераспознанные операции. Смотрите сверку в приложении; прибыль не подтверждена.')
        print('Откройте пульт → Данные и сверка → Загрузить отчёт WB. Выберите файл -import.json.')
        return 0
    except (SyncError, ValueError, OSError):
        # Не печатаем traceback, ключи, ответы API, URL с параметрами или значения полей.
        error = sys.exc_info()[1]
        if isinstance(error, (SyncError, ValueError)): print(str(error), file=sys.stderr)
        else: print('Не удалось сохранить результат или обратиться к системному хранилищу. Прежние файлы сохранены.', file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print('\nЗагрузка остановлена. Прежние файлы сохранены.', file=sys.stderr)
        return 130


if __name__ == '__main__':
    sys.exit(main())
