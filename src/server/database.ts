/** The synchronous SQLite operations used by the ledger. No SQL from a client enters this port. */
export type Binding=string|number|null;
export interface LedgerDatabase {
  close():void;
  exec(sql:string):void;
  run(sql:string,values?:Binding[]):void;
  query<Row=unknown,Params extends Binding[]=Binding[]>(sql:string):{
    all(...args:Params):Row[];
    get(...args:Params):Row|null;
  };
  write<T>(body:()=>T):T;
  snapshot<T>(body:()=>T):T;
}
