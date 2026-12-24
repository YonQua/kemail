import { notifyMetricsChanged } from '../analysis/service.js'

const sender = "coalesce(nullif(original_sender,''),case when instr(sender,'<')>0 then substr(sender,instr(sender,'<')+1,instr(sender,'>')-instr(sender,'<')-1) else sender end)"

export async function deleteSelected({ DB }, { selection, params, source, role, run, fields = 'id' }) {
  const batch = crypto.randomUUID()
  const now = new Date().toISOString()
  const count = '(SELECT count(*) FROM mail_deletion_events WHERE batch_id=?)'
  const statements = [
    DB.prepare(`INSERT INTO mail_deletion_events
      (message_id,sender,recipient,received_at,deleted_at,source,actor_role,run_id,rule_id,batch_id)
      SELECT id,CASE WHEN length(address) <= 320 AND address LIKE '_%@_%'
        AND instr(substr(address,instr(address,'@')+1),'@')=0
        AND address NOT GLOB '*[ <>,;:()"]*'
        AND instr(address,char(9))=0 AND instr(address,char(10))=0 AND instr(address,char(13))=0 THEN address END,
        recipient_key,received_at,?,?,?,?,?,?
      FROM (SELECT id,${sender} AS address,recipient_key,received_at FROM emails ${selection})`)
      .bind(now, source, role, run?.id ?? null, run?.ruleId ?? null, batch, ...params),
    DB.prepare(`DELETE FROM emails WHERE id IN
      (SELECT message_id FROM mail_deletion_events WHERE batch_id=?) RETURNING ${fields}`).bind(batch),
    DB.prepare(`INSERT INTO mail_daily_metrics(day,deleted_total,updated_at)
      SELECT ?,count(*),? FROM mail_deletion_events WHERE batch_id=? HAVING count(*)>0
      ON CONFLICT(day) DO UPDATE SET deleted_total=deleted_total+excluded.deleted_total,updated_at=excluded.updated_at`)
      .bind(now.slice(0,10), now, batch),
  ]
  if (run) statements.push(DB.prepare(`UPDATE mail_cleanup_runs SET deleted_count=deleted_count+${count} WHERE id=?`).bind(batch, run.id))
  if (run?.ruleId) statements.push(DB.prepare(`UPDATE mail_cleanup_rules SET total_deleted_count=total_deleted_count+${count} WHERE id=?`).bind(batch, run.ruleId))
  const [, deleted] = await DB.batch(statements)
  if (deleted.results.length) notifyMetricsChanged()
  return deleted.results
}

export function deleteById(env, id, role) {
  return deleteSelected(env, { selection: 'WHERE id=?', params: [id], source: 'single', role })
}

export function deleteByIds(env, ids, role) {
  return deleteSelected(env, {
    selection: 'WHERE id IN (SELECT value FROM json_each(?))',
    params: [JSON.stringify(ids)], source: 'batch', role,
  })
}
