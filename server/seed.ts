import type Database from 'better-sqlite3';
import crypto from 'node:crypto';
import type { EntityTemplate } from '../src/types.ts';

export const ENTITY_TEMPLATES: EntityTemplate[] = [
  {
    type: 'Car',
    label: 'Car & Fleet',
    icon: 'car',
    colorHex: '#2563EB',
    defaultItems: [
      { name: 'Unleaded Fuel', categoryName: 'Fuel', unit: 'liter', defaultPrice: 1.55, sku: 'CAR-FUEL' },
      { name: 'Synthetic Engine Oil', categoryName: 'Maintenance', unit: 'liter', defaultPrice: 14.0, sku: 'CAR-OIL' },
      { name: 'Tire Rotation & Balance', categoryName: 'Maintenance', unit: 'service', defaultPrice: 45.0, sku: 'CAR-TIRE' },
      { name: 'Auto Insurance', categoryName: 'Insurance', unit: 'month', defaultPrice: 125.0, sku: 'CAR-INS' },
      { name: 'Car Wash & Detailing', categoryName: 'Care', unit: 'service', defaultPrice: 18.0, sku: 'CAR-WASH' },
    ],
  },
  {
    type: 'Food',
    label: 'Food & Groceries',
    icon: 'utensils',
    colorHex: '#16A34A',
    defaultItems: [
      { name: 'Fresh Produce Box', categoryName: 'Groceries', unit: 'kg', defaultPrice: 4.8, sku: 'FOOD-PROD' },
      { name: 'Dairy & Eggs', categoryName: 'Groceries', unit: 'pack', defaultPrice: 6.5, sku: 'FOOD-DAIRY' },
      { name: 'Specialty Coffee', categoryName: 'Dining', unit: 'cup', defaultPrice: 4.5, sku: 'FOOD-COF' },
      { name: 'Team Lunch', categoryName: 'Dining', unit: 'meal', defaultPrice: 16.0, sku: 'FOOD-LUN' },
      { name: 'Pantry Staples', categoryName: 'Groceries', unit: 'item', defaultPrice: 9.2, sku: 'FOOD-PAN' },
    ],
  },
  {
    type: 'Farm',
    label: 'Farm & Agriculture',
    icon: 'sprout',
    colorHex: '#CA8A04',
    defaultItems: [
      { name: 'Organic Seed Stock', categoryName: 'Inputs', unit: 'kg', defaultPrice: 28.0, sku: 'FARM-SEED' },
      { name: 'NPK Fertilizer Bag', categoryName: 'Inputs', unit: 'bag', defaultPrice: 36.0, sku: 'FARM-FERT' },
      { name: 'Tractor Diesel', categoryName: 'Fuel', unit: 'liter', defaultPrice: 1.38, sku: 'FARM-DIES' },
      { name: 'Irrigation Line Repair', categoryName: 'Maintenance', unit: 'hour', defaultPrice: 50.0, sku: 'FARM-IRR' },
      { name: 'Seasonal Harvest Labor', categoryName: 'Labor', unit: 'day', defaultPrice: 90.0, sku: 'FARM-LAB' },
    ],
  },
  {
    type: 'Home',
    label: 'Home & Utilities',
    icon: 'home',
    colorHex: '#7C3AED',
    defaultItems: [
      { name: 'Electricity Bill', categoryName: 'Utilities', unit: 'month', defaultPrice: 110.0, sku: 'HOME-ELEC' },
      { name: 'Fiber Internet', categoryName: 'Utilities', unit: 'month', defaultPrice: 65.0, sku: 'HOME-NET' },
      { name: 'Water & Sewage', categoryName: 'Utilities', unit: 'month', defaultPrice: 42.0, sku: 'HOME-H2O' },
      { name: 'Plumbing & HVAC Service', categoryName: 'Maintenance', unit: 'service', defaultPrice: 95.0, sku: 'HOME-MNT' },
    ],
  },
  {
    type: 'Business',
    label: 'Business Operations',
    icon: 'briefcase',
    colorHex: '#0F766E',
    defaultItems: [
      { name: 'Cloud Hosting', categoryName: 'Infrastructure', unit: 'month', defaultPrice: 49.0, sku: 'BIZ-CLD' },
      { name: 'SaaS Seat License', categoryName: 'Software', unit: 'seat', defaultPrice: 24.0, sku: 'BIZ-SAAS' },
      { name: 'Office Supplies', categoryName: 'Supplies', unit: 'pack', defaultPrice: 32.0, sku: 'BIZ-SUP' },
    ],
  },
  {
    type: 'Travel',
    label: 'Travel & Trips',
    icon: 'plane',
    colorHex: '#DC2626',
    defaultItems: [
      { name: 'Flight Ticket', categoryName: 'Transit', unit: 'ticket', defaultPrice: 340.0, sku: 'TRV-FLT' },
      { name: 'Hotel Night', categoryName: 'Lodging', unit: 'night', defaultPrice: 155.0, sku: 'TRV-HTL' },
      { name: 'Airport Transfer', categoryName: 'Transit', unit: 'ride', defaultPrice: 38.0, sku: 'TRV-RID' },
    ],
  },
  {
    type: 'Custom',
    label: 'Custom Entity',
    icon: 'layers',
    colorHex: '#475569',
    defaultItems: [],
  },
];

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(derived, 'hex'));
}

export function seedInitialData(db: Database.Database): void {
  const userCount = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  if (userCount > 0) return;

  const now = new Date();
  const isoNow = now.toISOString();
  const userId = 'usr_demo_owner';
  const workspaceId = 'ws_default_main';

  const insertSeed = db.transaction(() => {
    db.prepare(
      `INSERT INTO users (id, name, email, password_hash, preferred_currency, locale, timezone, created_at)
       VALUES (?, ?, ?, ?, 'USD', 'en', 'UTC', ?)`
    ).run(userId, 'Alex Mercer', 'alex@ledgerflow.app', hashPassword('demo1234'), isoNow);

    db.prepare(
      `INSERT INTO workspaces (id, name, owner_id, created_at) VALUES (?, ?, ?, ?)`
    ).run(workspaceId, 'Personal & Operations', userId, isoNow);

    db.prepare(
      `INSERT INTO workspace_members (workspace_id, user_id, role, created_at) VALUES (?, ?, 'Owner', ?)`
    ).run(workspaceId, userId, isoNow);

    // Seed hierarchical categories
    const categoryNames = [
      'Fuel',
      'Maintenance',
      'Insurance',
      'Care',
      'Groceries',
      'Dining',
      'Inputs',
      'Labor',
      'Utilities',
      'Software',
    ];
    const categoryIds = new Map<string, string>();
    for (const catName of categoryNames) {
      const catId = `cat_${catName.toLowerCase()}`;
      categoryIds.set(catName, catId);
      db.prepare(
        `INSERT INTO categories (id, workspace_id, parent_id, name, icon, deleted_at)
         VALUES (?, ?, NULL, ?, NULL, NULL)`
      ).run(catId, workspaceId, catName);
    }

    // Seed Car, Food, Farm entities + catalogs
    const seedTemplates = ['Car', 'Food', 'Farm'] as const;
    const entityIds: Record<string, string> = {};
    const itemMap: Record<string, { id: string; price: number; catId: string | null; name: string }> = {};

    for (const tType of seedTemplates) {
      const tpl = ENTITY_TEMPLATES.find((t) => t.type === tType)!;
      const entityId = `ent_${tType.toLowerCase()}`;
      entityIds[tType] = entityId;
      db.prepare(
        `INSERT INTO entities (id, workspace_id, user_id, name, template_type, custom_type_label, icon, color_hex, currency, notes, is_archived, metadata_json, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, '', ?, ?, 'USD', ?, 0, NULL, ?, ?, NULL)`
      ).run(
        entityId,
        workspaceId,
        userId,
        tType === 'Car' ? 'Daily Commuter SUV' : tType === 'Food' ? 'Household Kitchen & Dining' : 'North Acreage Farm',
        tpl.type,
        tpl.icon,
        tpl.colorHex,
        `Seeded ${tpl.label} tracking context`,
        isoNow,
        isoNow
      );

      for (const item of tpl.defaultItems) {
        const itemId = `itm_${tType.toLowerCase()}_${item.sku.toLowerCase()}`;
        const catId = categoryIds.get(item.categoryName) ?? null;
        itemMap[item.name] = { id: itemId, price: item.defaultPrice, catId, name: item.name };
        db.prepare(
          `INSERT INTO entity_items (id, entity_id, category_id, name, unit, default_price, sku, notes, created_at, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL)`
        ).run(itemId, entityId, catId, item.name, item.unit, item.defaultPrice, item.sku, isoNow, isoNow);
      }
    }

    // Seed 45 days of realistic expenses across Car, Food, Farm
    const sampleExpenses = [
      { daysAgo: 1, ent: 'Car', item: 'Unleaded Fuel', qty: 42, unitPrice: 1.56, vendor: 'Shell Station', method: 'Card', tags: ['commute', 'fuel'] },
      { daysAgo: 2, ent: 'Food', item: 'Fresh Produce Box', qty: 4.5, unitPrice: 4.8, vendor: 'Green Valley Market', method: 'Card', tags: ['organic', 'weekly'] },
      { daysAgo: 2, ent: 'Food', item: 'Specialty Coffee', qty: 2, unitPrice: 4.5, vendor: 'Roast & Co', method: 'Mobile Pay', tags: ['morning'] },
      { daysAgo: 4, ent: 'Farm', item: 'Tractor Diesel', qty: 60, unitPrice: 1.38, vendor: 'AgriFuel Depot', method: 'Bank Transfer', tags: ['field-a', 'fuel'] },
      { daysAgo: 5, ent: 'Car', item: 'Car Wash & Detailing', qty: 1, unitPrice: 18.0, vendor: 'Sparkle Auto', method: 'Cash', tags: ['care'] },
      { daysAgo: 7, ent: 'Food', item: 'Dairy & Eggs', qty: 3, unitPrice: 6.5, vendor: 'Green Valley Market', method: 'Card', tags: ['weekly'] },
      { daysAgo: 8, ent: 'Farm', item: 'NPK Fertilizer Bag', qty: 6, unitPrice: 36.0, vendor: 'Harvest Supply Co', method: 'Invoice', tags: ['spring-prep', 'inputs'], source: 'Invoice-AI' },
      { daysAgo: 10, ent: 'Car', item: 'Synthetic Engine Oil', qty: 5, unitPrice: 14.0, vendor: 'AutoZone Hub', method: 'Card', tags: ['service'] },
      { daysAgo: 12, ent: 'Food', item: 'Team Lunch', qty: 3, unitPrice: 16.0, vendor: 'Bistro Verde', method: 'Card', tags: ['dining'] },
      { daysAgo: 14, ent: 'Car', item: 'Auto Insurance', qty: 1, unitPrice: 125.0, vendor: 'SafeDrive Mutual', method: 'Auto-Debit', tags: ['recurring'], source: 'Recurring' },
      { daysAgo: 16, ent: 'Farm', item: 'Irrigation Line Repair', qty: 3, unitPrice: 50.0, vendor: 'Valley Hydraulics', method: 'Bank Transfer', tags: ['maintenance'] },
      { daysAgo: 19, ent: 'Food', item: 'Pantry Staples', qty: 4, unitPrice: 9.2, vendor: 'CostClub Warehouse', method: 'Card', tags: ['bulk'] },
      { daysAgo: 22, ent: 'Car', item: 'Unleaded Fuel', qty: 45, unitPrice: 1.54, vendor: 'Shell Station', method: 'Card', tags: ['commute', 'fuel'] },
      { daysAgo: 25, ent: 'Farm', item: 'Organic Seed Stock', qty: 8, unitPrice: 28.0, vendor: 'Heritage Seeds', method: 'Invoice', tags: ['inputs'], source: 'Invoice-AI' },
      { daysAgo: 31, ent: 'Car', item: 'Tire Rotation & Balance', qty: 1, unitPrice: 45.0, vendor: 'Apex Tire Center', method: 'Card', tags: ['maintenance'] },
      { daysAgo: 35, ent: 'Food', item: 'Fresh Produce Box', qty: 5, unitPrice: 4.75, vendor: 'Green Valley Market', method: 'Card', tags: ['organic'] },
      { daysAgo: 38, ent: 'Farm', item: 'Seasonal Harvest Labor', qty: 2, unitPrice: 90.0, vendor: 'Local Crew Co-op', method: 'Cash', tags: ['labor'] },
      { daysAgo: 42, ent: 'Car', item: 'Auto Insurance', qty: 1, unitPrice: 125.0, vendor: 'SafeDrive Mutual', method: 'Auto-Debit', tags: ['recurring'], source: 'Recurring' },
    ];

    sampleExpenses.forEach((s, idx) => {
      const dt = new Date(now.getTime() - s.daysAgo * 86400_000).toISOString();
      const itemMeta = itemMap[s.item];
      const total = Number((s.qty * s.unitPrice).toFixed(2));
      const expId = `exp_seed_${idx + 1}`;
      db.prepare(
        `INSERT INTO expenses (
          id, workspace_id, entity_id, user_id, item_id, category_id, invoice_id,
          client_generated_id, description, quantity, unit_price, discount_amount, tax_amount,
          total_amount, currency, expense_date, payment_method, vendor, tags_json, notes,
          source, created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, 0, 0, ?, 'USD', ?, ?, ?, ?, NULL, ?, ?, ?, NULL)`
      ).run(
        expId,
        workspaceId,
        entityIds[s.ent],
        userId,
        itemMeta?.id ?? null,
        itemMeta?.catId ?? null,
        `seed_client_${idx + 1}`,
        s.item,
        s.qty,
        s.unitPrice,
        total,
        dt,
        s.method,
        s.vendor,
        JSON.stringify(s.tags),
        s.source ?? 'Manual',
        dt,
        dt
      );
    });

    // Seed Monthly Budgets
    db.prepare(
      `INSERT INTO budgets (id, workspace_id, entity_id, category_id, period, amount, alert_threshold_percent, created_at, deleted_at)
       VALUES (?, ?, ?, NULL, 'Monthly', 450, 80, ?, NULL)`
    ).run('bdg_car_monthly', workspaceId, entityIds['Car'], isoNow);

    db.prepare(
      `INSERT INTO budgets (id, workspace_id, entity_id, category_id, period, amount, alert_threshold_percent, created_at, deleted_at)
       VALUES (?, ?, ?, NULL, 'Monthly', 500, 80, ?, NULL)`
    ).run('bdg_food_monthly', workspaceId, entityIds['Food'], isoNow);

    db.prepare(
      `INSERT INTO budgets (id, workspace_id, entity_id, category_id, period, amount, alert_threshold_percent, created_at, deleted_at)
       VALUES (?, ?, ?, NULL, 'Monthly', 750, 80, ?, NULL)`
    ).run('bdg_farm_monthly', workspaceId, entityIds['Farm'], isoNow);

    // Seed Recurring Rule
    const nextRun = new Date(now.getTime() + 14 * 86400_000).toISOString().slice(0, 10);
    db.prepare(
      `INSERT INTO recurring_rules (
        id, workspace_id, entity_id, item_id, category_id, description, quantity, unit_price,
        currency, payment_method, vendor, frequency, next_run_date, last_run_date, is_active, created_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, 'Auto Insurance Monthly', 1, 125.0, 'USD', 'Auto-Debit', 'SafeDrive Mutual', 'Monthly', ?, ?, 1, ?, NULL)`
    ).run(
      'rec_car_insurance',
      workspaceId,
      entityIds['Car'],
      itemMap['Auto Insurance'].id,
      itemMap['Auto Insurance'].catId,
      nextRun,
      new Date(now.getTime() - 14 * 86400_000).toISOString().slice(0, 10),
      isoNow
    );

    db.prepare(
      `INSERT INTO audit_logs (id, workspace_id, user_id, action, entity_type, entity_id, payload_json, timestamp)
       VALUES (?, ?, ?, 'Seed', 'Workspace', ?, ?, ?)`
    ).run('aud_seed_init', workspaceId, userId, workspaceId, JSON.stringify({ seededEntities: 3, seededExpenses: sampleExpenses.length }), isoNow);
  });

  insertSeed();
}
