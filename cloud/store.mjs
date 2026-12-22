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
