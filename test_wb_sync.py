import copy
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import wb_sync as wb


def row(i=1, **kw):
    value = dict(rrdId=i, reportId=101, currency='RUB', docTypeName='Продажа',
                 sellerOperName='Продажа', retailAmount='100.00', forPay='80.00',
                 deliveryService='0', paidStorage='0', paidAcceptance='0',
                 deduction='0', penalty='0', additionalPayment='0',
                 cashbackAmount='0', cashbackDiscount='0', cashbackCommissionChange='0')
    value.update(kw)
    return value


def summary(**kw):
    value = dict(reportId=101, dateFrom='2026-11-30', dateTo='2026-12-06',
                 currency='RUB', reportType=1, retailAmountSum='100.00', forPaySum='80.00',
                 deliveryServiceSum='0', paidStorageSum='0', paidAcceptanceSum='0',
                 deductionSum='0', penaltySum='0', additionalPaymentSum='0',
                 cashbackAmountSum='0', cashbackDiscountSum='0', cashbackCommissionChangeSum='0',
                 bankPaymentSum='80.00')
    value.update(kw)
    return value


class SyncTests(unittest.TestCase):
    def test_completed_week(self):
        self.assertEqual(wb.last_week('2026-12-14'), ('2026-12-07', '2026-12-13'))
        with self.assertRaises(ValueError): wb.week_range('2026-12-08')

    def test_pages_continue_until_204_even_when_short(self):
        responses = iter([[row()], [row(2)], None])
        calls = []
        def request(path, body):
            calls.append(body['rrdId'])
            return next(responses)
        got = wb.details(request, '101')
        self.assertEqual(len(got), 2)
        self.assertEqual(calls, [0, 1, 2])

    def test_nonadvancing_cursor_and_empty_200_fail(self):
        for responses in [[[], None], [[row()], [row()], None]]:
            with self.assertRaises(ValueError): wb.details(lambda *a: responses.pop(0), '101')

    def test_wrong_report_and_duplicate_ids_fail(self):
        for rows in [[row(reportId=102)], [row(), row()]]:
            responses = [rows, None]
            with self.assertRaises(ValueError): wb.details(lambda *a: responses.pop(0), '101')

    def test_week_split_at_month_boundary_is_valid(self):
        first = summary(dateFrom='2026-11-30', dateTo='2026-11-30')
        second = summary(reportId=102, dateFrom='2026-12-01', dateTo='2026-12-06')
        self.assertEqual(wb.sanitize_summary(first)['end'], '2026-11-30')
        self.assertEqual(wb.sanitize_summary(second)['start'], '2026-12-01')
        pages = [[first, second]]
        self.assertEqual(len(wb.list_reports(lambda *a: pages.pop(0), '2026-11-30', '2026-12-06')), 2)
        with self.assertRaises(ValueError):
            wb.sanitize_summary(summary(dateFrom='2026-11-30', dateTo='2026-12-07'))

    def test_loyalty_return_is_subtracted_for_all_three_fields(self):
        rows = [row(1, retailAmount='0', forPay='0', sellerOperName='Компенсация скидки по программе лояльности', cashbackDiscount='100', cashbackAmount='2', cashbackCommissionChange='3'),
                row(2, retailAmount='0', forPay='0', sellerOperName='Компенсация скидки по программе лояльности', docTypeName='Возврат', cashbackDiscount='20', cashbackAmount='1', cashbackCommissionChange='1')]
        header = summary(retailAmountSum='0', forPaySum='0', cashbackDiscountSum='80', cashbackAmountSum='1', cashbackCommissionChangeSum='2')
        result = wb.make_report(header, rows)
        self.assertTrue(result['checks']['matched'])
        self.assertEqual(result['checks']['unknownRows'], 0)

    def test_shipping_storage_and_signed_adjustments_are_classified(self):
        rows = [row(1, docTypeName='', sellerOperName='Доставка', retailAmount='0', forPay='0', deliveryService='10'),
                row(2, docTypeName='', sellerOperName='Хранение', retailAmount='0', forPay='0', paidStorage='2'),
                row(3, sellerOperName='Корректировка эквайринга', retailAmount='0', forPay='-3'),
                row(4, sellerOperName='Добровольная компенсация при возврате', retailAmount='0', forPay='4')]
        result = wb.make_report(summary(retailAmountSum='0', forPaySum='1', deliveryServiceSum='10', paidStorageSum='2'), rows)
        self.assertTrue(result['checks']['matched'])

    def test_known_name_with_unexpected_amount_stays_unknown(self):
        result = wb.make_report(summary(), [row(sellerOperName='Доставка', docTypeName='')])
        self.assertFalse(result['checks']['matched'])

    def test_payout_formula_does_not_add_loyalty_discount_twice(self):
        header=summary(forPaySum='80', deliveryServiceSum='10', deductionSum='-5', additionalPaymentSum='2',
                       cashbackAmountSum='1', cashbackCommissionChangeSum='2', cashbackDiscountSum='100',
                       paymentSchedule='3', bankPaymentSum='67')
        result=wb.sanitize_summary(header)
        self.assertEqual(result['payoutCheck'], dict(calculated='67.00', difference='0.00', matched=True))
        del header['paymentSchedule']
        self.assertIsNone(wb.sanitize_summary(header)['payoutCheck'])

    def test_summary_sanitizes_and_preserves_large_id(self):
        s = summary(reportId=9007199254740993, sellerFinanceName='PRIVATE', buyerTin='PRIVATE')
        result = wb.sanitize_summary(s)
        self.assertEqual(result['id'], '9007199254740993')
        self.assertNotIn('PRIVATE', json.dumps(result))

    def test_full_control_with_return(self):
        rows = [row(), row(2, docTypeName='Возврат', sellerOperName='Возврат', retailAmount='20', forPay='16')]
        result = wb.make_report(summary(retailAmountSum='80', forPaySum='64'), rows)
        self.assertTrue(result['checks']['matched'])
        self.assertEqual(result['checks']['sales'], '100.00')
        self.assertEqual(result['checks']['returns'], '20.00')

    def test_unknown_operation_blocks_matching(self):
        result = wb.make_report(summary(), [row(sellerOperName='Сторно продаж')])
        self.assertFalse(result['checks']['matched'])
        self.assertEqual(result['checks']['unknownRows'], 1)

    def test_unknown_zero_revenue_operation_requires_review(self):
        rows = [row(sellerOperName='Неизвестная корректировка', retailAmount='0', forPay='0', deduction='10')]
        result = wb.make_report(summary(retailAmountSum='0', forPaySum='0', deductionSum='10'), rows)
        self.assertFalse(result['checks']['matched'])
        self.assertEqual(result['checks']['unknownRows'], 1)

    def test_mismatch_and_missing_data_not_zero(self):
        self.assertFalse(wb.make_report(summary(forPaySum='79'), [row()])['checks']['matched'])
        broken = row(); del broken['retailAmount']
        with self.assertRaises(ValueError): wb.make_report(summary(), [broken])
        for bad in ['NaN', 'Infinity', True, '1.001']:
            with self.assertRaises(ValueError): wb.money(bad)

    def test_no_personal_columns_in_rows(self):
        result = wb.sanitize_row(row(buyerTin='PRIVATE', ppvzSupplierInn='PRIVATE'))
        self.assertNotIn('PRIVATE', json.dumps(result))

    def test_output_is_new_and_private(self):
        with tempfile.TemporaryDirectory() as d:
            payload = wb.bundle([wb.make_report(summary(), [row()])], '2026-11-30', '2026-12-06')
            first = wb.save_bundle(Path(d), payload, [row()])
            second = wb.save_bundle(Path(d), payload, [row()])
            self.assertNotEqual(first, second)
            self.assertEqual(first.stat().st_mode & 0o777, 0o600)
            self.assertEqual(json.loads(first.read_text())['kind'], 'wb-money-wb-import')

    def test_list_paginates_and_filters_exact_week(self):
        pages = [[summary()], []]
        reports = wb.list_reports(lambda *a: pages.pop(0), '2026-11-30', '2026-12-06', limit=1)
        self.assertEqual(len(reports), 1)
        with self.assertRaises(ValueError):
            wb.list_reports(lambda *a: [summary(dateFrom='2026-11-23')], '2026-11-30', '2026-12-06')

    def test_token_check_returns_only_access_flags(self):
        import base64
        payload = dict(acc=3, s=(1 << 13) | (1 << 30), exp=9999999999, t=False, id='PRIVATE', sid='PRIVATE')
        encoded = base64.urlsafe_b64encode(json.dumps(payload).encode()).decode().rstrip('=')
        result = wb.token_access('e30.' + encoded + '.test')
        self.assertEqual(result, dict(type='personal', finance=True, readOnly=True, sandbox=False, expired=False))
        self.assertNotIn('PRIVATE', json.dumps(result))
        with self.assertRaises(wb.SyncError): wb.token_access('not-a-jwt')

    def test_setup_accepts_only_personal_finance_read_only(self):
        good = dict(type='personal', finance=True, readOnly=True, sandbox=False, expired=False)
        with patch.object(wb, 'token_access', return_value=good): wb.check_setup_token('NOT-A-REAL-KEY')
        for field, value in [('type','base'), ('finance',False), ('readOnly',False), ('sandbox',True), ('expired',True)]:
            flags = dict(good); flags[field] = value
            with patch.object(wb, 'token_access', return_value=flags):
                with self.assertRaises(wb.SyncError): wb.check_setup_token('NOT-A-REAL-KEY')

    def test_native_key_dialog_returns_only_to_script(self):
        import subprocess
        result = subprocess.CompletedProcess([], 0, stdout='DO-NOT-PRINT\n', stderr='')
        with patch('subprocess.run', return_value=result) as run:
            self.assertEqual(wb.prompt_token(), 'DO-NOT-PRINT')
        call = run.call_args
        self.assertIn('with hidden answer', call.args[0][-1])
        self.assertNotIn('DO-NOT-PRINT', str(call))
        self.assertTrue(call.kwargs['capture_output'])

    def test_native_key_dialog_cancel_does_not_echo_output(self):
        import subprocess
        result = subprocess.CompletedProcess([], 1, stdout='PRIVATE', stderr='PRIVATE')
        with patch('subprocess.run', return_value=result):
            with self.assertRaises(wb.SyncError) as error: wb.prompt_token()
        self.assertNotIn('PRIVATE', str(error.exception))

    def test_http_errors_do_not_echo_response_or_token(self):
        import urllib.error
        for status in [401, 403, 402, 429, 500]:
            client = wb.Client('DO-NOT-PRINT', interval=0)
            with patch('urllib.request.build_opener') as opener:
                opener.return_value.open.side_effect = urllib.error.HTTPError('https://x', status, 'PRIVATE', {}, None)
                with self.assertRaises(wb.SyncError) as e: client.request('/api/finance/v1/sales-reports/list', {})
            self.assertNotIn('DO-NOT-PRINT', str(e.exception))
            self.assertNotIn('PRIVATE', str(e.exception))
            if status == 402: self.assertIn('оплату', str(e.exception))

if __name__ == '__main__': unittest.main()
