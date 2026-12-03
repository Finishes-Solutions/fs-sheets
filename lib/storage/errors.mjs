// v0.15 files: thrown by get()/openRead() when no object is stored under a key (deleted, or never copied here).
export class StoredFileMissingError extends Error{
 constructor(key){super(`No file is stored under ${key}.`);this.name='StoredFileMissingError';this.code='STORED_FILE_MISSING';this.status=404;}
}
