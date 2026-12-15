#!/bin/zsh
cd "$(dirname "$0")" || exit 1
/usr/bin/python3 wb_history.py
wb_sync_status=$?
if (( wb_sync_status != 0 )); then
  printf "Загрузка не завершилась. Прежние файлы сохранены.\n"
  read -r "?Нажмите Enter"
  exit "$wb_sync_status"
fi
printf '\nГотовый файл -import.json загрузите в «Данные и сверка» → «Загрузить отчёт WB». Ключ в браузер не вводится.\n'
read -r '?Нажмите Enter, чтобы закрыть окно'
