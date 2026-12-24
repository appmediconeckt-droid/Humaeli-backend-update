import { expect } from 'chai';
import { deliverPromotionRecipients } from '../src/admin/services/promotionDelivery.js';

describe('Promotion delivery', () => {
  it('sends concurrently within the limit and counts failures', async () => {
    let active = 0, peak = 0;
    const result = await deliverPromotionRecipients([1, 2, 3, 4, 5, 6, 7], async id => {
      active += 1; peak = Math.max(peak, active);
      await new Promise(resolve => setTimeout(resolve, 5));
      active -= 1;
      if (id === 3) throw new Error('delivery failed');
    }, 4);
    expect(peak).to.equal(4);
    expect(result).to.deep.equal({ deliveredCount: 6, failedCount: 1 });
  });

  it('reports completed deliveries when reading recipients fails', async () => {
    async function* recipients() { yield 1; yield 2; throw new Error('read failed'); }
    const result = await deliverPromotionRecipients(recipients(), async () => {}, 4);
    expect(result.deliveredCount).to.equal(2);
    expect(result.failedCount).to.equal(0);
    expect(result.error.message).to.equal('read failed');
  });
});
