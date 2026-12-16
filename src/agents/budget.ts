import { Fault,requireThat } from "../contract/operation.ts";
import type { LedgerDatabase } from "../server/database.ts";

// Integer microdollars. Reserve before sending. Unknown final charges retain their entire reservation.
export const dailyMicros=20_000_000;
export const holdMicros=100_000;
export interface Reservation {id:string;day:string}
export interface Spending {
  reserve():Promise<Reservation>;
  settle(reservation:Reservation,micros:number):Promise<void>;
}

export function openBudget(db:LedgerDatabase,now=Date.now) {
  db.exec("CREATE TABLE IF NOT EXISTS provider_usage (id TEXT PRIMARY KEY, day TEXT NOT NULL, charge INTEGER NOT NULL, settled INTEGER NOT NULL) STRICT");
  db.exec("CREATE INDEX IF NOT EXISTS usage_day ON provider_usage(day)");
  const used=(day:string)=>db.query<{total:number}>("SELECT coalesce(sum(charge),0) AS total FROM provider_usage WHERE day=?").get(day)!.total;
  return {
    used,
    async reserve():Promise<Reservation>{
      return db.write(()=>{
        const ms=now();
        const day=new Date(ms).toISOString().slice(0,10);
        // Never start a call that could cross the UTC reset while waiting for the upstream timeout.
        requireThat(ms % 86_400_000 < 86_370_000 && used(day)+holdMicros<=dailyMicros,
          "DailyLimit","The shared model allowance is full. Try again after midnight UTC.",429);
        const id=crypto.randomUUID();
        db.run("INSERT INTO provider_usage VALUES(?,?,?,0)",[id,day,holdMicros]);
        db.run("DELETE FROM provider_usage WHERE day < ?",[new Date(ms-2*86_400_000).toISOString().slice(0,10)]);
        return {id,day};
      });
    },
    async settle({id,day}:Reservation,micros:number) {
      if(!Number.isSafeInteger(micros)||micros<0||micros>holdMicros) throw new Fault("UsageUnconfirmed","Could not verify the model cost.",503);
      db.write(()=>{
        // Compare-and-set means a replay can never release the same hold twice.
        db.run("UPDATE provider_usage SET charge=?, settled=1 WHERE id=? AND day=? AND settled=0",[micros,id,day]);
      });
    },
  };
}
