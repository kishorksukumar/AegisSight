const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { performBackup, performRestore, deleteArchive } = require(path.resolve(__dirname, '../backup.js'));

test('performBackup rejects path traversal, invalid paths, and unsafe DB flags', async () => {
  await assert.rejects(
    () => performBackup({ name: '../../etc/cron', backup_type: 'incremental', source_paths: '["/tmp"]' }, () => {}),
    /Unsafe job name/
  );

  await assert.rejects(
    () => performBackup({ name: 'bad/name', backup_type: 'full', source_paths: '["/tmp"]' }, () => {}),
    /Unsafe job name/
  );

  await assert.rejects(
    () => performBackup({ name: 'valid-job', backup_type: 'full', source_paths: '[]' }, () => {}),
    /non-empty array/
  );

  await assert.rejects(
    () => performBackup({ name: 'valid-job', backup_type: 'full', source_paths: '["/tmp/bad\\u0000path"]' }, () => {}),
    /valid path string/
  );

  await assert.rejects(
    () => performBackup({
      name: 'db-job',
      backup_type: 'mysql',
      source_paths: JSON.stringify({ host: '--exec=evil', port: '3306', user: 'root', password: 'pw', database: 'app' }),
    }, () => {}),
    /Unsafe DB host/
  );

  await assert.rejects(
    () => performBackup({
      name: 'db-job',
      backup_type: 'postgres',
      source_paths: JSON.stringify({ host: 'localhost', port: '99999', user: 'postgres', password: 'pw', database: 'app' }),
    }, () => {}),
    /Invalid DB port/
  );
});

test('performRestore and deleteArchive reject unsafe archive_name, restore_dir, and target_paths', async () => {
  await assert.rejects(
    () => performRestore({ archive_name: '../secret.tar.gz', restore_dir: '/tmp' }, () => {}),
    /Unsafe archive name/
  );

  await assert.rejects(
    () => performRestore({ archive_name: 'dir/backup.tar.gz', restore_dir: '/tmp' }, () => {}),
    /Unsafe archive name/
  );

  await assert.rejects(
    () => performRestore({ archive_name: 'ok.tar.gz', restore_dir: 'relative/path' }, () => {}),
    /Invalid restore directory/
  );

  await assert.rejects(
    () => performRestore({ archive_name: 'ok.tar.gz', restore_dir: '/tmp/../etc' }, () => {}),
    /Invalid restore directory/
  );

  await assert.rejects(
    () => performRestore({ archive_name: 'ok.tar.gz', restore_dir: '/tmp', target_paths: ['../etc/passwd'] }, () => {}),
    /Invalid restore target path/
  );

  await assert.rejects(
    () => performRestore({ archive_name: 'ok.tar.gz', restore_dir: '/tmp', target_paths: ['/etc/passwd'] }, () => {}),
    /Invalid restore target path/
  );

  await assert.rejects(
    () => deleteArchive({ archive_name: '../other.tar.gz', dest_type: 's3', dest_config: '{}' }),
    /Unsafe archive name/
  );
});
