import {env} from 'cloudflare:workers';
import {describe,it,expect} from 'vitest';
import {Client} from 'pg';
import {listOrders,salesSummary} from '../src/order-queries';
import {createOrder,fingerprint} from '../src/create-order';

describe('remote Hyperdrive connector',()=>{it('enforces tenant context and rolls back order with retry',async()=>{
 const c=new Client({connectionString:env.HYPERDRIVE.connectionString});await c.connect();let inTx=false;
 try {
 const role=await c.query('SELECT current_user AS name');expect(role.rows[0].name).toBe('step06_connector');
 expect(Number((await c.query('SELECT count(*) AS n FROM public.orders')).rows[0].n)).toBe(0);
 await c.query('BEGIN');inTx=true;
 await c.query("SELECT set_config('app.tenant_id',$1,true)",['missing-test-company']);
 expect(Number((await c.query('SELECT count(*) AS n FROM public.orders')).rows[0].n)).toBe(0);
 await c.query('SAVEPOINT reject_foreign');let rejected=false;
 try {await c.query("INSERT INTO public.orders(org_id,customer_id,order_date) VALUES('demo-company',1,DATE '2025-01-01')")} catch(e){rejected=(e as {code?:string}).code==='42501'}
 await c.query('ROLLBACK TO SAVEPOINT reject_foreign');expect(rejected).toBe(true);
 await c.query("SELECT set_config('app.tenant_id',$1,true)",['demo-company']);
 const orders=await listOrders(c,'demo-company',{limit:20});expect(orders.orders.length).toBe(12);
 const summary=await salesSummary(c,'demo-company','month');expect(summary.rows.length).toBe(12);
 const tenant={orgId:'demo-company',userId:'hyperdrive-rollback-test',role:'member' as const};
 const input={customerId:1,orderDate:'2025-01-01',items:[{productId:1,quantity:1}],retryKey:crypto.randomUUID()};
 const hash=await fingerprint(input);const created=await createOrder(c,tenant,input,hash);expect(created.replayed).toBe(false);expect(await createOrder(c,tenant,input,hash)).toEqual({orderId:created.orderId,replayed:true});
 await c.query('ROLLBACK');inTx=false;
 expect(Number((await c.query('SELECT count(*) AS n FROM public.orders')).rows[0].n)).toBe(0);
 await c.query('BEGIN');inTx=true;await c.query("SELECT set_config('app.tenant_id',$1,true)",['demo-company']);
 const again=await c.query('SELECT count(*)::int AS n FROM public.orders WHERE created_by=$1 AND request_key=$2',[tenant.userId,input.retryKey]);expect(again.rows[0].n).toBe(0);await c.query('ROLLBACK');inTx=false;
 } finally {if(inTx)await c.query('ROLLBACK').catch(()=>{});await c.end();}
},120000)});
