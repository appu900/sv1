import { saversReceiptTemplate, saversRecallTemplate } from './email-templates';
import { emailForLog, EmailJobType } from './email.constants';

const receipt = {
  firstName: 'Mia',
  reference: 'SV-RBFG0N',
  businessName: 'Local <Bakery>',
  abn: '51 824 753 556',
  siteName: 'South Yarra',
  collectionWindow: 'Mon 30 Nov, 3:00 pm – 5:00 pm',
  lines: [{ label: 'Bakery Bag × 2', amount: '$12.00' }],
  total: '$12.00',
  saving: '$24.00',
  gstLine: 'Includes GST of $1.09',
  orderUrl: 'saveful://savers/orders/abc',
};

describe('Savers email templates (R-ORD-10)', () => {
  it('receipt: business, ABN, GST line, lines, total, saving, reference, window, "on behalf of"; HTML escaped', () => {
    const html = saversReceiptTemplate(receipt);
    for (const s of [
      'Thanks for your order, Mia!',
      'Order SV-RBFG0N',
      'Collect from South Yarra, Mon 30 Nov, 3:00 pm – 5:00 pm',
      'Bakery Bag × 2',
      'Total paid',
      'Includes GST of $1.09',
      'You saved $24.00',
      'Issued by Saveful on behalf of Local &lt;Bakery&gt; (ABN 51 824 753 556).',
      'href="saveful://savers/orders/abc"',
    ]) {
      expect(html).toContain(s);
    }
    expect(html).not.toContain('<Bakery>');
  });

  it('receipt without saving or ABN, and with GST not applicable', () => {
    const html = saversReceiptTemplate({ ...receipt, saving: null, abn: null, gstLine: 'GST not applicable', firstName: null });
    expect(html).toContain('Thanks for your order!');
    expect(html).toContain('GST not applicable');
    expect(html).not.toContain('You saved');
    expect(html).toContain('Issued by Saveful on behalf of Local &lt;Bakery&gt;.');
  });

  it('recall: product, business, reason, instructions', () => {
    const html = saversRecallTemplate({
      firstName: 'Alex',
      productName: 'Bakery Bag',
      businessName: 'Local Bakery',
      reason: 'Undeclared sesame',
      instructions: 'Do not eat. Return it to the shop for a refund.',
    });
    for (const s of ['Important food recall', 'Hi Alex,', 'Local Bakery has recalled <strong>Bakery Bag</strong>', 'Undeclared sesame', 'Do not eat.']) {
      expect(html).toContain(s);
    }
  });

  it('Savers emails are masked in logs; other types unchanged', () => {
    expect(emailForLog({ type: EmailJobType.SAVERS_RECEIPT, email: 'mia.rossi@example.com' })).toBe('m***@example.com');
    expect(emailForLog({ type: EmailJobType.OTP, email: 'mia.rossi@example.com' })).toBe('mia.rossi@example.com');
  });
});
