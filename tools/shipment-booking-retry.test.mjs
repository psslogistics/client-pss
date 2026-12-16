import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { shipmentBookingAction } from '../lib/shipment-booking-retry.ts';

const failed = { status: 'Exception', courier: 'Delhivery B2B' };
test('accepted carrier job without an LR leads to the existing booking', () => {
  assert.equal(shipmentBookingAction({...failed, providerBookingId: ' job-1 '}), 'check');
});
test('carrier references prevent retry', () => {
  for (const key of ['lr', 'masterAwb', 'courierTracking']) {
    assert.equal(shipmentBookingAction({...failed, [key]: 'reference'}), null);
  }
});
test('genuine unreferenced failures keep retry; unrelated rows do not', () => {
  assert.equal(shipmentBookingAction(failed), 'retry');
  assert.equal(shipmentBookingAction({...failed, providerBookingId: ' '}), 'retry');
  assert.equal(shipmentBookingAction({...failed, status: 'Booked'}), null);
  assert.equal(shipmentBookingAction({...failed, courier: 'Other courier'}), null);
});
test('All Shipments maps the carrier job and guards the retry request', () => {
  const s = readFileSync(new URL('../components/block/allShipments.tsx', import.meta.url), 'utf8');
  assert.match(s, /providerBookingId: textValue\(row\.provider_booking_id\)/);
  assert.match(s, /shipmentBookingAction\(row\) !== "retry"\) return;/);
  assert.match(s, /shipmentBookingAction\(row\) === "check".{0,160}label="Check existing booking".{0,175}shipmentTracking\?id=/);
});
