import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConflictException, NotFoundException, BadRequestException } from '@nestjs/common';
import { BillingService } from './billing.service';
import { BillingPackage } from './entities/billing-package.entity';
import { BillingInvoice, InvoiceStatus } from './entities/billing-invoice.entity';
import { Session } from '../session/entities/session.entity';

function createMockPackage(overrides: Partial<BillingPackage> = {}): BillingPackage {
  return {
    id: 'pkg-uuid-1',
    name: 'Regular',
    monthlyPrice: 50000,
    annualPrice: 500000,
    currency: 'IDR',
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function createMockInvoice(overrides: Partial<BillingInvoice> = {}): BillingInvoice {
  return {
    id: 'inv-uuid-1',
    invoiceNumber: 'INV-20260929-ABCDEF',
    orderScope: 'device',
    sessionId: 'sess-1',
    sessionName: 'device-1',
    packageId: 'pkg-uuid-1',
    package: null,
    packageName: 'Regular',
    amount: 50000,
    currency: 'IDR',
    billingPeriod: 'monthly',
    status: InvoiceStatus.UNPAID,
    periodStart: new Date(),
    periodEnd: new Date(),
    paidAt: null,
    notes: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function mockRepo<T extends object>() {
  return {
    find: jest.fn(),
    findOne: jest.fn(),
    count: jest.fn(),
    create: jest.fn().mockImplementation((data: Partial<T>) => ({ ...data }) as T),
    save: jest.fn().mockImplementation((entity: T) => Promise.resolve(entity)),
    remove: jest.fn().mockResolvedValue(undefined),
  };
}

describe('BillingService', () => {
  let service: BillingService;
  let packages: jest.Mocked<Partial<Repository<BillingPackage>>>;
  let invoices: jest.Mocked<Partial<Repository<BillingInvoice>>>;
  let sessions: jest.Mocked<Partial<Repository<Session>>>;

  beforeEach(async () => {
    packages = mockRepo<BillingPackage>();
    invoices = mockRepo<BillingInvoice>();
    sessions = mockRepo<Session>();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BillingService,
        { provide: getRepositoryToken(BillingPackage, 'data'), useValue: packages },
        { provide: getRepositoryToken(BillingInvoice, 'data'), useValue: invoices },
        { provide: getRepositoryToken(Session, 'data'), useValue: sessions },
      ],
    }).compile();

    service = module.get<BillingService>(BillingService);
  });

  describe('packages', () => {
    it('lists active packages by default', async () => {
      await service.listPackages();
      expect(packages.find).toHaveBeenCalledWith(expect.objectContaining({ where: { isActive: true } }));
    });

    it('creates a package with defaults', async () => {
      await service.createPackage({ name: 'X', monthlyPrice: 1000, annualPrice: 10000 });
      expect(packages.create).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'X', currency: 'IDR', isActive: true }),
      );
      expect(packages.save).toHaveBeenCalled();
    });

    it('maps duplicate names to ConflictException', async () => {
      (packages.save as jest.Mock).mockRejectedValueOnce({ code: 'SQLITE_CONSTRAINT_UNIQUE' });
      await expect(service.createPackage({ name: 'X', monthlyPrice: 1, annualPrice: 10 })).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('updates a package', async () => {
      const pkg = createMockPackage();
      (packages.findOne as jest.Mock).mockResolvedValueOnce(pkg);
      const updated = await service.updatePackage(pkg.id, { monthlyPrice: 75000, isActive: false });
      expect(updated.monthlyPrice).toBe(75000);
      expect(updated.isActive).toBe(false);
      expect(packages.save).toHaveBeenCalledWith(pkg);
    });

    it('404s on unknown package', async () => {
      (packages.findOne as jest.Mock).mockResolvedValueOnce(null);
      await expect(service.updatePackage('missing', {})).rejects.toBeInstanceOf(NotFoundException);
      (packages.findOne as jest.Mock).mockResolvedValueOnce(null);
      await expect(service.deletePackage('missing')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('deletes a package', async () => {
      const pkg = createMockPackage();
      (packages.findOne as jest.Mock).mockResolvedValueOnce(pkg);
      await service.deletePackage(pkg.id);
      expect(packages.remove).toHaveBeenCalledWith(pkg);
    });

    it('seeds defaults only when empty', async () => {
      (packages.count as jest.Mock).mockResolvedValueOnce(0);
      (packages.find as jest.Mock).mockResolvedValueOnce([]);
      await service.seedDefaultPackages();
      expect(packages.save).toHaveBeenCalledTimes(2);

      (packages.count as jest.Mock).mockResolvedValueOnce(2);
      (packages.find as jest.Mock).mockResolvedValueOnce([createMockPackage()]);
      const existing = await service.seedDefaultPackages();
      expect(existing).toHaveLength(1);
    });
  });

  describe('createOrder', () => {
    it('creates an unpaid invoice with a package snapshot', async () => {
      (sessions.findOne as jest.Mock).mockResolvedValueOnce({ id: 'sess-1', name: 'device-1' });
      (packages.findOne as jest.Mock).mockResolvedValueOnce(createMockPackage());
      const invoice = await service.createOrder('sess-1', { packageId: 'pkg-uuid-1', notes: 'manual' });
      expect(invoice.status).toBe(InvoiceStatus.UNPAID);
      expect(invoice.sessionName).toBe('device-1');
      expect(invoice.packageName).toBe('Regular');
      expect(invoice.amount).toBe(50000);
      expect(invoice.billingPeriod).toBe('1 Month');
      expect(invoice.invoiceNumber).toMatch(/^INV-\d{8}-[0-9A-F]{6}$/);
      expect(invoice.notes).toBe('manual');
      expect(invoices.save).toHaveBeenCalled();
    });

    it('prices yearly orders from the annual price with a 365-day period', async () => {
      (sessions.findOne as jest.Mock).mockResolvedValueOnce({ id: 'sess-1', name: 'device-1' });
      (packages.findOne as jest.Mock).mockResolvedValueOnce(createMockPackage());
      const before = Date.now();
      const invoice = await service.createOrder('sess-1', {
        packageId: 'pkg-uuid-1',
        durationCount: 1,
        durationUnit: 'year',
      });
      expect(invoice.amount).toBe(500000);
      expect(invoice.billingPeriod).toBe('1 Year');
      const spanDays = ((invoice.periodEnd as Date).getTime() - (invoice.periodStart as Date).getTime()) / 86400000;
      expect(spanDays).toBe(365);
      expect((invoice.periodStart as Date).getTime()).toBeGreaterThanOrEqual(before);
    });

    it('supports free durations like 3 months with prorated pricing', async () => {
      (sessions.findOne as jest.Mock).mockResolvedValueOnce({ id: 'sess-1', name: 'device-1' });
      (packages.findOne as jest.Mock).mockResolvedValueOnce(createMockPackage());
      const invoice = await service.createOrder('sess-1', {
        packageId: 'pkg-uuid-1',
        durationCount: 3,
        durationUnit: 'month',
      });
      expect(invoice.billingPeriod).toBe('3 Months');
      expect(invoice.amount).toBe(150000);
      const spanDays = ((invoice.periodEnd as Date).getTime() - (invoice.periodStart as Date).getTime()) / 86400000;
      expect(spanDays).toBe(90);
    });

    it('prorates weeks and days from the monthly price', async () => {
      (sessions.findOne as jest.Mock).mockResolvedValueOnce({ id: 'sess-1', name: 'device-1' });
      (packages.findOne as jest.Mock).mockResolvedValueOnce(createMockPackage());
      const invoice = await service.createOrder('sess-1', {
        packageId: 'pkg-uuid-1',
        durationCount: 2,
        durationUnit: 'week',
      });
      expect(invoice.billingPeriod).toBe('2 Weeks');
      expect(invoice.amount).toBe(Math.round((50000 * 14) / 30));
    });

    it('lets an explicit amount override the automatic price', async () => {
      (sessions.findOne as jest.Mock).mockResolvedValueOnce({ id: 'sess-1', name: 'device-1' });
      (packages.findOne as jest.Mock).mockResolvedValueOnce(createMockPackage());
      const invoice = await service.createOrder('sess-1', {
        packageId: 'pkg-uuid-1',
        durationCount: 2,
        durationUnit: 'month',
        amount: 60000,
      });
      expect(invoice.amount).toBe(60000);
      expect(invoice.billingPeriod).toBe('2 Months');
    });

    it('defaults to 1 month when no duration is given', async () => {
      (sessions.findOne as jest.Mock).mockResolvedValueOnce({ id: 'sess-1', name: 'device-1' });
      (packages.findOne as jest.Mock).mockResolvedValueOnce(createMockPackage());
      const invoice = await service.createOrder('sess-1', { packageId: 'pkg-uuid-1' });
      expect(invoice.billingPeriod).toBe('1 Month');
      expect(invoice.amount).toBe(50000);
    });

    it('creates an account-scope invoice without a session', async () => {
      (packages.findOne as jest.Mock).mockResolvedValueOnce(createMockPackage());
      const invoice = await service.createAccountOrder({ packageId: 'pkg-uuid-1' }, 'Account (key-1)');
      expect(invoice.orderScope).toBe('account');
      expect(invoice.sessionId).toBeNull();
      expect(invoice.sessionName).toBe('Account (key-1)');
      expect(invoice.status).toBe(InvoiceStatus.UNPAID);
      expect(invoices.save).toHaveBeenCalled();
    });

    it('404s on unknown session', async () => {
      (sessions.findOne as jest.Mock).mockResolvedValueOnce(null);
      await expect(service.createOrder('missing', { packageId: 'pkg-uuid-1' })).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('rejects inactive packages', async () => {
      (sessions.findOne as jest.Mock).mockResolvedValueOnce({ id: 'sess-1', name: 'device-1' });
      (packages.findOne as jest.Mock).mockResolvedValueOnce(createMockPackage({ isActive: false }));
      await expect(service.createOrder('sess-1', { packageId: 'pkg-uuid-1' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('retries invoice numbers on unique collision', async () => {
      (sessions.findOne as jest.Mock).mockResolvedValueOnce({ id: 'sess-1', name: 'device-1' });
      (packages.findOne as jest.Mock).mockResolvedValueOnce(createMockPackage());
      (invoices.save as jest.Mock)
        .mockRejectedValueOnce({ code: 'SQLITE_CONSTRAINT_UNIQUE' })
        .mockImplementationOnce((entity: BillingInvoice) => Promise.resolve(entity));
      const invoice = await service.createOrder('sess-1', { packageId: 'pkg-uuid-1' });
      expect(invoice.invoiceNumber).toMatch(/^INV-/);
      expect(invoices.save).toHaveBeenCalledTimes(2);
    });
  });

  describe('invoices', () => {
    it('lists with filters and finds one', async () => {
      await service.listInvoices('sess-1', InvoiceStatus.UNPAID);
      expect(invoices.find).toHaveBeenCalledWith(
        expect.objectContaining({ where: { sessionId: 'sess-1', status: InvoiceStatus.UNPAID } }),
      );
      (invoices.findOne as jest.Mock).mockResolvedValueOnce(createMockInvoice());
      await expect(service.findInvoice('inv-uuid-1')).resolves.toMatchObject({ id: 'inv-uuid-1' });
      (invoices.findOne as jest.Mock).mockResolvedValueOnce(null);
      await expect(service.findInvoice('missing')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('marks unpaid invoices paid with paidAt', async () => {
      (invoices.findOne as jest.Mock).mockResolvedValueOnce(createMockInvoice());
      const paid = await service.setInvoiceStatus('inv-uuid-1', { status: InvoiceStatus.PAID });
      expect(paid.status).toBe(InvoiceStatus.PAID);
      expect(paid.paidAt).toBeInstanceOf(Date);
    });

    it('rejects settling an already-settled invoice', async () => {
      (invoices.findOne as jest.Mock).mockResolvedValueOnce(createMockInvoice({ status: InvoiceStatus.PAID }));
      await expect(service.setInvoiceStatus('inv-uuid-1', { status: InvoiceStatus.CANCELLED })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('renders a real PDF invoice', async () => {
      const pdf = await service.renderInvoicePdf(createMockInvoice());
      expect(Buffer.isBuffer(pdf)).toBe(true);
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    });

    it('renders printable invoice HTML with escaped content', () => {
      const invoice = createMockInvoice({ sessionName: '<b>evil</b>', notes: '<script>x</script>' });
      const html = service.renderInvoiceHtml(invoice);
      expect(html).toContain('INV-20260929-ABCDEF');
      expect(html).toContain('&lt;b&gt;evil&lt;/b&gt;');
      expect(html).toContain('&lt;script&gt;');
      expect(html).not.toContain('<script>x</script>');
      expect(html).toContain('BELUM BAYAR');
      expect(service.renderInvoiceHtml(createMockInvoice({ status: InvoiceStatus.PAID }))).toContain('LUNAS');
    });
  });
});
