# 6. Backups are made and locked on the Mac

**Decision.** Two commands on the owner's Mac make and restore a full backup: every table except the worker's last sign of life, and every uploaded file. One database function reads all tables in a single statement, and another replaces them in a single transaction. Only the service key can call them. The file is locked on the Mac with a passphrase that is never stored.

**Why.** The free plan has no backups. A button in the web app would need the service key on the server, or restore rights for the browser session, so one stolen session could replace or erase everything. A single statement gives one consistent moment, and a single transaction means a failed restore changes nothing. Node already has the encryption, so nothing new is installed.

**Cost.** The owner has to remember to run it. Automatic backups would need the passphrase saved on the same Mac. The whole backup is held in memory, which suits one person's data. File storage is outside the transaction, so files are added before the data changes and old ones are removed only after everything matches.
