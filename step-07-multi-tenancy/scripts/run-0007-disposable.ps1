$ErrorActionPreference='Stop'
$project='steep-river-76312352'; $branch='br-gentle-thunder-aqktfnat'
$raw=neon branches get $branch --project-id $project --output json
if($LASTEXITCODE -ne 0){throw 'Branch metadata unavailable'}
$i=ConvertFrom-Json -InputObject ($raw -join [Environment]::NewLine)
if($i.id -ne $branch -or $i.project_id -ne $project -or $i.name -ne 'step-06-rls-test' -or $i.current_state -ne 'ready' -or $i.init_source -ne 'parent-schema'){throw 'Branch mismatch'}
$raw=neon postgres computes list --branch $branch --project-id $project --output json
if($LASTEXITCODE -ne 0){throw 'Compute metadata unavailable'}
$cs=@(ConvertFrom-Json -InputObject ($raw -join [Environment]::NewLine))
if($cs.Count -ne 1 -or $cs[0].branch_id -ne $branch -or $cs[0].project_id -ne $project -or $cs[0].type -ne 'read_write' -or $cs[0].disabled){throw 'Compute mismatch'}
$owner=neon connection-string $branch --project-id $project --role-name neondb_owner --ssl verify-full 2>$null
$connector=neon connection-string $branch --project-id $project --role-name step06_connector --ssl verify-full 2>$null
if(-not $owner -or -not $connector -or ([uri]$owner).Host -ne $cs[0].hosts.read_write_host -or ([uri]$connector).Host -ne $cs[0].hosts.read_write_host){throw 'Endpoint mismatch'}
try {$env:DATABASE_URL=$owner; $env:TEST_CONNECTOR_URL=$connector; node scripts/baseline-0006-disposable.mjs; if($LASTEXITCODE -ne 0){throw "Baseline failed"}; node scripts/preflight-0007.mjs; if($LASTEXITCODE -ne 0){throw 'Preflight failed'}; node db/migrate.mjs; if($LASTEXITCODE -ne 0){throw 'Migration failed'}; node scripts/test-0007-rls.mjs; if($LASTEXITCODE -ne 0){throw "RLS probe failed"}; node scripts/verify-0007.mjs; if($LASTEXITCODE -ne 0){throw 'Verification failed'}} finally {Remove-Item Env:DATABASE_URL,Env:TEST_CONNECTOR_URL -ErrorAction SilentlyContinue; Remove-Variable owner,connector -ErrorAction SilentlyContinue}
