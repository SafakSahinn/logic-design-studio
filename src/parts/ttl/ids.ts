// Ids of the 7400-series TTL chips (Aşama 4); the part type is 'ttl' + the chip id. Every chip is a registry part
// made by one shared factory (src/parts/ttl/index.tsx, Aşama 7e-11c), so its id is not listed in PART_IDS one by one.
// 7400-series TTL chips (Logisim-evolution std/ttl, Aşama 4); the part type is 'ttl' + the evolution id
export const TTL_CHIP_IDS = [
  '7400', '7402', '7404', '7405', '7408', '7410', '7411', '7413', '7414', '7418', '7419', '7420', '7421', '7424',
  '7427', '7430', '7432', '7434', '7436', '7438', '7447', '7451', '7454', '7458', '7464', '7485', '7486', '7487',
  '74132', '74138', '74139', '74148', '74151', '74153', '74157', '74266', '74283',
  '7474', '7476', '74161', '74194',
  '7442', '7443', '7444', '74125', '74158', '74181', '74182', '74240', '74241', '74244', '74245', '74257', '74365',
  '74381', '74541', '74640', '74688', '747266', '744075',
  '7493', '74163', '74190', '74192', '74193', '74390', '74393', '744017', '744060',
  '74107', '74173', '74175', '74259', '74273', '74374', '74377', '74670',
  '74164', '74165', '74166', '74299', '74594', '74595', '744094',
  '74123',
] as const;
export type TtlChipId = (typeof TTL_CHIP_IDS)[number];
export type TtlType = `ttl${TtlChipId}`;

