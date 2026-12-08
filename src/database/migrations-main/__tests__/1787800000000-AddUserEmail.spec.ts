import { DataSource } from 'typeorm';
import { CreateUsersTable1785600000000 } from '../1785600000000-CreateUsersTable';
import { AddUserEmail1787800000000 } from '../1787800000000-AddUserEmail';

/**
 * The user-email migration must add the nullable column plus a unique index that still
 * admits any number of NULLs (users without an email), while rejecting a second row
 * with the same stored address.
 */
describe('AddUserEmail migration', () => {
  let ds: DataSource;

  beforeEach(async () => {
    ds = new DataSource({ type: 'better-sqlite3', database: ':memory:', entities: [], synchronize: false });
    await ds.initialize();
    const qr = ds.createQueryRunner();
    await new CreateUsersTable1785600000000().up(qr);
    await qr.release();
  });

  afterEach(async () => {
    await ds.destroy();
  });

  it('adds the email column and unique index; multiple NULLs coexist, duplicates fail', async () => {
    const qr = ds.createQueryRunner();
    await new AddUserEmail1787800000000().up(qr);

    const columns = (await qr.query(`PRAGMA table_info("users")`)) as Array<{ name: string }>;
    expect(columns.some(column => column.name === 'email')).toBe(true);

    const indexes = (await qr.query(
      `SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='users'`,
    )) as Array<{ name: string }>;
    expect(indexes.some(index => index.name === 'IDX_users_email')).toBe(true);

    await qr.query(`INSERT INTO users (id, username, passwordHash) VALUES ('1', 'a', 'h'), ('2', 'b', 'h')`);
    await qr.query(`UPDATE users SET email = 'same@example.com' WHERE id = '1'`);
    await expect(qr.query(`UPDATE users SET email = 'same@example.com' WHERE id = '2'`)).rejects.toThrow();

    await qr.release();
  });

  it('down() removes the index and the column', async () => {
    const qr = ds.createQueryRunner();
    const migration = new AddUserEmail1787800000000();
    await migration.up(qr);
    await migration.down(qr);

    const columns = (await qr.query(`PRAGMA table_info("users")`)) as Array<{ name: string }>;
    expect(columns.some(column => column.name === 'email')).toBe(false);

    await qr.release();
  });
});
