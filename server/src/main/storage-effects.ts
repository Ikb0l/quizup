export interface StorageEffect {
  userId: string;
  key: string;
  reads: string[];
  apply: (values: { [key: string]: any }) => {
    values: { [key: string]: any };
    receipt: any;
    permissions?: { [key: string]: number };
  };
}

// Nakama 3.21 storageWrite commits the entire batch in one transaction. Versions
// protect both existing records and first creation; receipts share that commit.
export function applyStorageEffects(nk: nkruntime.Nakama, effects: StorageEffect[]): any[] {
  for (var attempt = 0; attempt < 4; attempt++) {
    var requests: nkruntime.StorageReadRequest[] = [];
    effects.forEach(function(effect) {
      requests.push({ collection: 'effect_receipts', userId: effect.userId, key: effect.key });
      effect.reads.forEach(function(key) { requests.push({ collection: 'player_data', userId: effect.userId, key: key }); });
    });
    var records = nk.storageRead(requests);
    var writes: nkruntime.StorageWriteRequest[] = [];
    var receipts: any[] = [];
    effects.forEach(function(effect) {
      var receipt = records.find(function(row) {
        return row.collection === 'effect_receipts' && row.userId === effect.userId && row.key === effect.key;
      });
      if (receipt && receipt.value) { receipts.push(receipt.value); return; }
      var values: { [key: string]: any } = {};
      effect.reads.forEach(function(key) {
        var row = records.find(function(item) { return item.collection === 'player_data' && item.userId === effect.userId && item.key === key; });
        values[key] = row && row.value ? JSON.parse(JSON.stringify(row.value)) : null;
      });
      var change = effect.apply(values);
      Object.keys(change.values).forEach(function(key) {
        var row = records.find(function(item) { return item.collection === 'player_data' && item.userId === effect.userId && item.key === key; });
        writes.push({ collection: 'player_data', userId: effect.userId, key: key,
          value: change.values[key], version: row && row.version ? row.version : '*',
          permissionRead: change.permissions && change.permissions[key] !== undefined ? change.permissions[key] : 2,
          permissionWrite: 0 });
      });
      writes.push({ collection: 'effect_receipts', userId: effect.userId, key: effect.key,
        value: change.receipt, version: '*', permissionRead: 0, permissionWrite: 0 });
      receipts.push(change.receipt);
    });
    try {
      if (writes.length) nk.storageWrite(writes);
      return receipts;
    } catch (error) {
      // An ambiguous acknowledgement is safe to retry: read the receipt first.
      if (attempt === 3) throw error;
    }
  }
  throw new Error('Storage effect could not be committed');
}
