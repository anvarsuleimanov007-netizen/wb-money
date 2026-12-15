"""Полная сверяемая история WB. Ключ получает только локальный скрипт."""
import argparse,json,os
from collections import defaultdict
from datetime import date
from pathlib import Path
from wb_sync import Client,keychain,check_setup_token,list_reports,period_details,make_report,bundle,save_bundle,last_week,DATA_DIR,SyncError

def main():
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--from',dest='start',default='2026-06-08');p.add_argument('--to',dest='end',default=last_week()[1]);a=p.parse_args()
 try:
  first,last=date.fromisoformat(a.start),date.fromisoformat(a.end)
  if first.weekday()!=0 or last.weekday()!=6 or first>last or a.end>last_week()[1]:raise ValueError('Нужны завершённые недели от понедельника до воскресенья.')
  token=keychain();check_setup_token(token);c=Client(token)
  headers=list_reports(c.request,a.start,a.end);print('Сводок WB:',len(headers),flush=True)
  rows=period_details(c.request,a.start,a.end);groups=defaultdict(list)
  for r in rows:groups[r['reportId']].append(r)
  expected={str(h['reportId']) for h in headers}
  if set(groups)!=expected:raise ValueError('Набор детализаций не совпал со списком сводок.')
  reports=[make_report(h,groups[str(h['reportId'])]) for h in headers]
  target=save_bundle(DATA_DIR/'exports',bundle(reports,a.start,a.end),rows)
  print(json.dumps({'file':str(target),'reports':len(reports),'rows':len(rows),'matched':sum(r['checks']['matched'] for r in reports),'unknown':sum(r['checks']['unknownRows'] for r in reports)},ensure_ascii=False),flush=True)
  return 0
 except (ValueError,SyncError) as e:print(str(e));return 1
 except Exception:print('Загрузка остановлена; прежние файлы сохранены.');return 1
if __name__=='__main__':raise SystemExit(main())
