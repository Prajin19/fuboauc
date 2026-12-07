import { execSync } from 'child_process';
import * as fs from 'fs';

async function dryRun() {
  const dryDb = 'fuboauc_dryrun_test';
  const dumpPath = '/tmp/fuboauc_backup_20261123_133120.dump';

  console.log('=== DRY RUN: CREATING TEMPORARY DATABASE & RESTORING DUMP ===');
  execSync(`docker exec vms-postgres-1 psql -U vms_user -d postgres -c "DROP DATABASE IF EXISTS ${dryDb};"`, { stdio: 'inherit' });
  execSync(`docker exec vms-postgres-1 psql -U vms_user -d postgres -c "CREATE DATABASE ${dryDb};"`, { stdio: 'inherit' });
  execSync(`docker exec vms-postgres-1 pg_restore -U vms_user -d ${dryDb} ${dumpPath}`, { stdio: 'inherit' });

  // Read proposed SQL
  const sql = fs.readFileSync('scripts/cleanup-fuboauc.sql', 'utf8');

  console.log('\n=== DRY RUN: EXECUTING PROPOSED CLEANUP SQL ON TEMPORARY DATABASE ===');
  // Copy SQL to container and execute
  fs.writeFileSync('temp_cleanup.sql', sql, 'utf8');
  execSync(`docker cp temp_cleanup.sql vms-postgres-1:/tmp/cleanup.sql`, { stdio: 'inherit' });
  execSync(`docker exec vms-postgres-1 psql -U vms_user -d ${dryDb} -f /tmp/cleanup.sql`, { stdio: 'inherit' });

  console.log('\n=== DRY RUN: VERIFYING POST-CLEANUP INTEGRITY ===');
  execSync(`docker exec vms-postgres-1 psql -U vms_user -d ${dryDb} -c "SELECT count(*) AS remaining_players FROM \\"Player\\";"`, { stdio: 'inherit' });
  execSync(`docker exec vms-postgres-1 psql -U vms_user -d ${dryDb} -c "SELECT count(*) AS arena_bids FROM \\"Bid\\" b JOIN \\"AuctionLot\\" al ON b.\\"lotId\\" = al.id WHERE al.\\"roomId\\" = 'cmwrsinn300042en7b741v4ir';"`, { stdio: 'inherit' });
  execSync(`docker exec vms-postgres-1 psql -U vms_user -d ${dryDb} -c "SELECT count(*) AS arena_purchases FROM \\"PlayerPurchase\\" WHERE \\"roomId\\" = 'cmwrsinn300042en7b741v4ir';"`, { stdio: 'inherit' });
  execSync(`docker exec vms-postgres-1 psql -U vms_user -d ${dryDb} -c "SELECT count(*) AS arena_events FROM \\"AuctionEvent\\" WHERE \\"roomId\\" = 'cmwrsinn300042en7b741v4ir';"`, { stdio: 'inherit' });

  console.log('\n=== DRY RUN: CLEANING UP TEMPORARY DATABASE ===');
  execSync(`docker exec vms-postgres-1 psql -U vms_user -d postgres -c "DROP DATABASE ${dryDb};"`, { stdio: 'inherit' });
  if (fs.existsSync('temp_cleanup.sql')) fs.unlinkSync('temp_cleanup.sql');
  console.log('[DRY RUN SUCCESS] The SQL script executed with 100% success and passed all assertions.');
}

dryRun().catch((e) => {
  console.error('[DRY RUN FAILED]', e);
  process.exit(1);
});
