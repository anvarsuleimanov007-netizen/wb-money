#!/usr/bin/env python3
"""Открытые справочные курсы. Не читает личные данные и не требует ключей."""
import json
import math
from datetime import datetime, timezone
from pathlib import Path
import sys
import urllib.request

SOURCE = 'https://www.cbr-xml-daily.ru/daily_json.js'
CURRENCIES = {'CNY': 'Китайский юань', 'USD': 'Доллар США', 'EUR': 'Евро'}


def positive_number(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value <= 0:
        raise ValueError('Некорректное числовое значение курса или номинала')
    return value


def normalize(payload):
    try:
        date = datetime.fromisoformat(payload['Date'])
        if date.tzinfo is None:
            raise ValueError('Источник не указал часовой пояс')
        rates = {}
        for code, name in CURRENCIES.items():
            value = payload['Valute'][code]
            rate = positive_number(value['Value']) / positive_number(value['Nominal'])
            positive_number(rate)
            rates[code] = {'name': name, 'rub_per_unit': round(rate, 6)}
        return {'schema_version': 1, 'source': SOURCE, 'rate_date': date.date().isoformat(),
                'updated_at': datetime.now(timezone.utc).isoformat(timespec='seconds'), 'rates': rates}
    except (KeyError, TypeError, OverflowError) as error:
        raise ValueError('Источник вернул неполные или неверные данные') from error


def download():
    request = urllib.request.Request(SOURCE, headers={'User-Agent': 'wb-money-open-rates/1.0'})
    with urllib.request.urlopen(request, timeout=25) as response:
        content = response.read(1_000_001)
    if len(content) > 1_000_000:
        raise ValueError('Ответ источника слишком большой')
    return json.loads(content)


def update(path):
    try:
        data = normalize(download())
        if path.exists():
            old = json.loads(path.read_text(encoding='utf-8'))
            if old.get('rate_date', '') > data['rate_date']:
                raise ValueError('Источник вернул курсы более старой даты')
        # Сеть и проверки закончены до записи. Замена происходит атомарно.
        text = json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + '\n'
        temporary = path.with_suffix('.json.tmp')
        temporary.write_text(text, encoding='utf-8')
        temporary.replace(path)
        print(f"Курсы на {data['rate_date']}; загружены {data['updated_at']}")
        return True
    except (OSError, ValueError, TypeError) as error:
        print(f'Обновление не выполнено: {error}. Прежний data.json сохранён.', file=sys.stderr)
        return False


if __name__ == '__main__':
    sys.exit(0 if update(Path(__file__).with_name('data.json')) else 1)
