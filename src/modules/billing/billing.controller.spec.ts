import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { BillingController } from './billing.controller';
import { SessionOrderController } from './session-order.controller';
import { BillingService } from './billing.service';
import { InvoiceStatus } from './entities/billing-invoice.entity';
import type { ApiKey } from '../auth/entities/api-key.entity';
import type { Response } from 'express';

const scopedKey = { name: 'scoped-key', allowedSessions: ['s1'] } as unknown as ApiKey;
const unscopedKey = { name: 'admin-key', allowedSessions: [] } as unknown as ApiKey;

describe('BillingController', () => {
  const service = {
    listPackages: jest.fn(),
    createPackage: jest.fn(),
    seedDefaultPackages: jest.fn(),
    updatePackage: jest.fn(),
    deletePackage: jest.fn(),
    listInvoices: jest.fn(),
    findInvoice: jest.fn(),
    findInvoiceVisible: jest.fn(),
    renderInvoicePdf: jest.fn(),
    setInvoiceStatus: jest.fn(),
    createOrder: jest.fn(),
    createAccountOrder: jest.fn(),
  };
  const controller = new BillingController(service as unknown as BillingService);
  const orderController = new SessionOrderController(service as unknown as BillingService);

  beforeEach(() => jest.clearAllMocks());

  it('lists packages with includeInactive flag parsing', async () => {
    service.listPackages.mockResolvedValue([]);
    await controller.listPackages('true');
    expect(service.listPackages).toHaveBeenCalledWith(true);
    await controller.listPackages(undefined);
    expect(service.listPackages).toHaveBeenCalledWith(false);
  });

  it('delegates package CRUD + seed', async () => {
    const dto = { name: 'X', monthlyPrice: 1, annualPrice: 10 };
    service.createPackage.mockResolvedValue({ id: 'p1' });
    await controller.createPackage(dto);
    expect(service.createPackage).toHaveBeenCalledWith(dto);

    service.seedDefaultPackages.mockResolvedValue([{ id: 'p1' }]);
    await expect(controller.seedPackages()).resolves.toEqual([{ id: 'p1' }]);

    service.updatePackage.mockResolvedValue({ id: 'p1' });
    await controller.updatePackage('p1', { monthlyPrice: 2 });
    expect(service.updatePackage).toHaveBeenCalledWith('p1', { monthlyPrice: 2 });

    service.deletePackage.mockResolvedValue(undefined);
    await expect(controller.deletePackage('p1')).resolves.toBeUndefined();
  });

  it('lists/finds/downloads invoices', async () => {
    service.listInvoices.mockResolvedValue([]);
    await controller.listInvoices('s1', InvoiceStatus.PAID, undefined, scopedKey);
    expect(service.listInvoices).toHaveBeenCalledWith('s1', InvoiceStatus.PAID, undefined, ['s1']);

    service.findInvoiceVisible.mockResolvedValue({ id: 'i1' });
    await controller.findInvoice('i1', scopedKey);
    expect(service.findInvoiceVisible).toHaveBeenCalledWith('i1', ['s1']);

    const setHeader = jest.fn();
    const send = jest.fn();
    const res = { setHeader, send } as unknown as Response;
    const pdf = Buffer.from('%PDF-1.3 fake');
    service.renderInvoicePdf.mockResolvedValue(pdf);
    await expect(controller.downloadInvoice('i1', res, scopedKey)).resolves.toBeUndefined();
    expect(service.findInvoiceVisible).toHaveBeenLastCalledWith('i1', ['s1']);
    expect(setHeader).toHaveBeenCalledWith('Content-Disposition', expect.stringContaining('.pdf'));
    expect(setHeader).toHaveBeenCalledWith('Content-Length', String(pdf.length));
    // Regression: the raw bytes must go out via res.send — returning the Buffer lets Nest
    // JSON-serialize it, so clients download {"type":"Buffer",...} instead of a PDF.
    expect(send).toHaveBeenCalledWith(pdf);
    expect(service.renderInvoicePdf).toHaveBeenCalledWith({ id: 'i1' });

    service.setInvoiceStatus.mockResolvedValue({ id: 'i1' });
    await controller.setInvoiceStatus('i1', { status: InvoiceStatus.PAID } as never);
    expect(service.setInvoiceStatus).toHaveBeenCalledWith('i1', { status: InvoiceStatus.PAID });
  });

  it('unified orders route device vs account scope', async () => {
    service.createOrder.mockResolvedValue({ id: 'i1' });
    await controller.createBillingOrder(
      { scope: 'device', sessionId: 's1', packageId: 'p1', durationCount: 3, durationUnit: 'month' },
      undefined,
    );
    expect(service.createOrder).toHaveBeenCalledWith('s1', {
      packageId: 'p1',
      durationCount: 3,
      durationUnit: 'month',
      amount: undefined,
      notes: undefined,
    });

    service.createAccountOrder.mockResolvedValue({ id: 'i2' });
    await controller.createBillingOrder({ scope: 'account', packageId: 'p1' }, { name: 'key-1' } as never);
    expect(service.createAccountOrder).toHaveBeenCalledWith(
      { packageId: 'p1', durationCount: undefined, durationUnit: undefined, amount: undefined, notes: undefined },
      'Account (key-1)',
    );

    await expect(controller.createBillingOrder({ scope: 'device', packageId: 'p1' }, undefined)).rejects.toThrow(
      'sessionId is required',
    );
  });

  it('rejects scoped-key orders outside its sessions and account orders from scoped keys', async () => {
    await expect(
      controller.createBillingOrder({ scope: 'device', sessionId: 's9', packageId: 'p1' }, scopedKey),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.createOrder).not.toHaveBeenCalled();

    await expect(
      controller.createBillingOrder({ scope: 'account', packageId: 'p1' }, scopedKey),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.createAccountOrder).not.toHaveBeenCalled();

    // In-scope device order from a scoped key still delegates.
    service.createOrder.mockResolvedValue({ id: 'i1' });
    await controller.createBillingOrder({ scope: 'device', sessionId: 's1', packageId: 'p1' }, scopedKey);
    expect(service.createOrder).toHaveBeenCalledWith('s1', expect.objectContaining({ packageId: 'p1' }));

    // An unscoped key keeps both order paths.
    service.createAccountOrder.mockResolvedValue({ id: 'i2' });
    await controller.createBillingOrder({ scope: 'account', packageId: 'p1' }, unscopedKey);
    expect(service.createAccountOrder).toHaveBeenCalled();
  });

  it('download 404s before rendering when the invoice is outside the key scope', async () => {
    service.findInvoiceVisible.mockRejectedValue(new NotFoundException("Invoice with id 'i9' not found"));
    const res = { setHeader: jest.fn(), send: jest.fn() } as unknown as Response;
    await expect(controller.downloadInvoice('i9', res, scopedKey)).rejects.toBeInstanceOf(NotFoundException);
    expect(service.renderInvoicePdf).not.toHaveBeenCalled();
  });

  it('session orders delegate with the path session id', async () => {
    service.createOrder.mockResolvedValue({ id: 'i1' });
    await orderController.createOrder('s1', { packageId: 'p1' });
    expect(service.createOrder).toHaveBeenCalledWith('s1', { packageId: 'p1' });

    service.listInvoices.mockResolvedValue([]);
    await orderController.listSessionOrders('s1');
    expect(service.listInvoices).toHaveBeenCalledWith('s1');
  });
});
