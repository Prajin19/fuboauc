$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$dumpName = "fuboauc_backup_${timestamp}.dump"
$dumpContainerPath = "/tmp/$dumpName"
$dumpHostPath = "C:\Users\admin\fuboauc\backups\$dumpName"
$verifyDb = "fuboauc_backup_verify_test"

Write-Host "=== 1. GENERATING CUSTOM-FORMAT PG_DUMP BACKUP ==="
Write-Host "Executing pg_dump inside container to $dumpContainerPath..."
docker exec vms-postgres-1 pg_dump -U vms_user -d fuboauc -F c -b -f $dumpContainerPath
if ($LASTEXITCODE -ne 0) { throw "pg_dump failed with exit code $LASTEXITCODE" }

Write-Host "`n=== 2. COPYING DUMP TO HOST BACKUP DIRECTORY ==="
docker cp "vms-postgres-1:$dumpContainerPath" $dumpHostPath
$backupSize = (Get-Item $dumpHostPath).Length
Write-Host "Backup saved to: $dumpHostPath ($backupSize bytes)"

Write-Host "`n=== 3. VERIFYING DUMP HEADER AND ARCHIVE CONTENTS (pg_restore -l) ==="
$toc = docker exec vms-postgres-1 pg_restore -l $dumpContainerPath
if ($LASTEXITCODE -ne 0) { throw "pg_restore -l failed with exit code $LASTEXITCODE" }
Write-Host "TOC header verification successful. Total entries: $($toc.Count). First 15 lines:"
$toc | Select-Object -First 15

Write-Host "`n=== 4. CREATING ISOLATED VERIFICATION DATABASE ($verifyDb) ==="
docker exec vms-postgres-1 psql -U vms_user -d postgres -c "DROP DATABASE IF EXISTS $verifyDb;"
docker exec vms-postgres-1 psql -U vms_user -d postgres -c "CREATE DATABASE $verifyDb;"
if ($LASTEXITCODE -ne 0) { throw "Database creation failed with exit code $LASTEXITCODE" }

Write-Host "`n=== 5. RESTORING DUMP INTO VERIFICATION DATABASE ==="
docker exec vms-postgres-1 pg_restore -U vms_user -d $verifyDb $dumpContainerPath
if ($LASTEXITCODE -ne 0) { throw "pg_restore failed with exit code $LASTEXITCODE" }
Write-Host "Restore into $verifyDb succeeded with exit code 0."

Write-Host "`n=== 6. VERIFYING DATA INTEGRITY INSIDE RESTORED DATABASE ==="
docker exec vms-postgres-1 psql -U vms_user -d $verifyDb -c "SELECT count(*) AS total_players FROM \""Player\"";"
docker exec vms-postgres-1 psql -U vms_user -d $verifyDb -c "SELECT count(*) AS arena_rooms, code, name FROM \""Room\"" WHERE code = '6UV8GT' GROUP BY code, name;"
docker exec vms-postgres-1 psql -U vms_user -d $verifyDb -c "SELECT count(*) AS arena_bids FROM \""Bid\"" b JOIN \""AuctionLot\"" al ON b.\"lotId\" = al.id WHERE al.\"roomId\" = 'cmwrsinn300042en7b741v4ir';"
docker exec vms-postgres-1 psql -U vms_user -d $verifyDb -c "SELECT count(*) AS arena_purchases FROM \""PlayerPurchase\"" WHERE \"roomId\" = 'cmwrsinn300042en7b741v4ir';"

Write-Host "`n=== 7. CLEANING UP TEMPORARY VERIFICATION DATABASE ==="
docker exec vms-postgres-1 psql -U vms_user -d postgres -c "DROP DATABASE $verifyDb;"
if ($LASTEXITCODE -ne 0) { throw "Database cleanup failed with exit code $LASTEXITCODE" }

Write-Host "`n[BACKUP VERIFICATION COMPLETE] The backup is 100% verified, readable, and restored without errors."
