// Limit simultaneous deliveries to avoid overwhelming the database or push service.
export async function deliverPromotionRecipients(recipients, deliver, concurrency = 4) {
  let deliveredCount = 0;
  let failedCount = 0;
  let batch = [];
  const flush = async () => {
    const results = await Promise.allSettled(batch.map(deliver));
    for (const result of results) {
      if (result.status === 'fulfilled') deliveredCount += 1;
      else failedCount += 1;
    }
    batch = [];
  };
  try {
    for await (const recipient of recipients) {
      batch.push(recipient);
      if (batch.length >= concurrency) await flush();
    }
    if (batch.length) await flush();
    return { deliveredCount, failedCount };
  } catch (error) {
    if (batch.length) await flush();
    return { deliveredCount, failedCount, error };
  }
}
