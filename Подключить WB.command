#!/bin/zsh
cd -- "${0:A:h}" || exit 1
print 'Деньги WB — подключение на этом Mac'
print 'Ключ вводится только здесь; символы не отображаются.'
if /usr/bin/python3 wb_sync.py --setup; then
  print '\nПроверяем подключение и загружаем предыдущую завершённую неделю…'
  /usr/bin/python3 wb_sync.py
fi
print '\nОкно можно закрыть после завершения загрузки.'
read '?Нажмите Enter, чтобы закрыть окно. '
