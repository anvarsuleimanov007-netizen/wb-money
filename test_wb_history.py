import unittest
import wb_sync as wb
from test_wb_sync import row
class HistoryTests(unittest.TestCase):
 def test_period_pages_and_completion(self):
  self.assertTrue(hasattr(wb,'period_details'),'Нужна полная загрузка периода')
  pages=iter([[row()], [row(2,reportId=102)],None]);calls=[]
  def req(path,body):calls.append((path,body));return next(pages)
  data=wb.period_details(req,'2026-06-08','2026-12-13')
  self.assertEqual(len(data),2);self.assertEqual([b['rrdId'] for _,b in calls],[0,1,2]);self.assertEqual(calls[0][0],wb.DETAIL.rstrip('/'))
 def test_duplicate_stops_without_partial_import(self):
  self.assertTrue(hasattr(wb,'period_details'))
  pages=iter([[row()],[row()],None])
  with self.assertRaises(ValueError):wb.period_details(lambda p,b:next(pages),'2026-06-08','2026-12-13')
 def test_dates_are_validated(self):
  self.assertTrue(hasattr(wb,'period_details'))
  with self.assertRaises(ValueError):wb.period_details(lambda p,b:None,'2026-12-13','2026-06-08')
if __name__=='__main__':unittest.main()

class HistoricalOperations(unittest.TestCase):
 def test_alias_is_scoped_to_its_financial_fields(self):
  from test_wb_sync import row
  x=row(docTypeName='',sellerOperName='Логистика',retailAmount='0',forPay='0',deliveryService='10')
  self.assertTrue(wb.known_operation(x))
  x['paidStorage']='1';self.assertFalse(wb.known_operation(x))
