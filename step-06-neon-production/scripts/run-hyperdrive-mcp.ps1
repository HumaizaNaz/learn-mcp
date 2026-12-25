$ErrorActionPreference='Stop'
$project='steep-river-76312352';$branch='br-mute-haze-aqhice2i'
$raw=neon branches get $branch --project-id $project --output json
if($LASTEXITCODE -ne 0){throw 'Branch metadata unavailable'}
$b=ConvertFrom-Json -InputObject ($raw -join [Environment]::NewLine)
if($b.id -ne $branch -or $b.project_id -ne $project -or $b.name -ne 'step-06' -or $b.current_state -ne 'ready'){throw 'Branch mismatch'}
$owner=neon connection-string $branch --project-id $project --role-name neondb_owner --ssl verify-full 2>$null
if($LASTEXITCODE -ne 0 -or -not $owner -or ([uri]$owner).Host -ne 'ep-weathered-morning-aqr5d5oe.c-8.us-east-1.aws.neon.tech'){throw 'Owner endpoint mismatch'}
try{$env:MCP_TEST_OWNER_URL=$owner;$env:HYPERDRIVE_MCP_APPROVED='verified-step06';node scripts/patch-pg-cloudflare.cjs;if($LASTEXITCODE -ne 0){throw 'Patch failed'};node node_modules/vitest/vitest.mjs run --config vitest.hyperdrive-mcp.config.ts --no-file-parallelism;if($LASTEXITCODE -ne 0){throw 'MCP Hyperdrive test failed; fictional fixtures may remain.'}}finally{Remove-Item Env:MCP_TEST_OWNER_URL,Env:HYPERDRIVE_MCP_APPROVED -ErrorAction SilentlyContinue;Remove-Variable owner -ErrorAction SilentlyContinue}
