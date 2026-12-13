#!/bin/zsh
cd -- "${0:A:h}" || exit 1
print 'Деньги WB — обновление отчётов'
print 'Нажмите Enter для предыдущей завершённой недели.'
read 'wb_week?Или введите дату понедельника (ГГГГ-ММ-ДД): '
if [[ -z "$wb_week" ]]; then
  /usr/bin/python3 wb_sync.py
else
  /usr/bin/python3 wb_sync.py --week "$wb_week"
fi
read '?Нажмите Enter, чтобы закрыть окно. '
