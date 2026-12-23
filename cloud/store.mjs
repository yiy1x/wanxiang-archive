export function sessionStore(query){
  query('CREATE TABLE IF NOT EXISTS entries (id TEXT PRIMARY KEY, value TEXT NOT NULL, expiry INTEGER NOT NULL)');
  return {
    get(id,now){
      const row=query('SELECT value FROM entries WHERE id=? AND expiry>?',id,now)[0];
      return row?JSON.parse(row.value):null;
    },
    put(id,value,expiry){
      query('INSERT OR REPLACE INTO entries(id,value,expiry) VALUES (?,?,?)',id,JSON.stringify(value),expiry);
    },
    remove(id){query('DELETE FROM entries WHERE id=?',id);},
    sweep(now){query('DELETE FROM entries WHERE expiry<=?',now);},
  };
}

export function accountStore(query){
  query('CREATE TABLE IF NOT EXISTS player_archives (user_id INTEGER PRIMARY KEY, sha TEXT NOT NULL, content TEXT NOT NULL, updated_at INTEGER NOT NULL)');
  return {
    read(userId){
      return query('SELECT sha, content FROM player_archives WHERE user_id=?',userId)[0]||null;
    },
    save(userId,content,expectedSha,now){
      const revision=Array.from(crypto.getRandomValues(new Uint8Array(20)),byte=>byte.toString(16).padStart(2,'0')).join('');
      const rows=expectedSha
        ?query('UPDATE player_archives SET sha=?, content=?, updated_at=? WHERE user_id=? AND sha=? RETURNING sha',revision,content,now,userId,expectedSha)
        :query('INSERT INTO player_archives(user_id,sha,content,updated_at) VALUES(?,?,?,?) ON CONFLICT(user_id) DO NOTHING RETURNING sha',userId,revision,content,now);
      return rows.length===1;
    },
  };
}
