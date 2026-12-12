import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { eq, and, ilike, asc, count, sql, inArray } from 'drizzle-orm';
import * as schema from '../database/schema';
import { BaseService } from './BaseService';
import { PaginatedResult } from './types';
import { normalizeToArray } from '../../shared/utils/arrayFields';
import { buildForgivingSearchCondition, forgivingIncludes } from './searchUtils';

export interface InventoryQueryParams {
  page?: number;
  pageSize?: number;
  search?: string;
  category?: string;
  model?: string;
  location?: string;
  includeArchived?: boolean;
  archivedOnly?: boolean;
}

export interface DeletionImpact {
  hasTransactions: boolean;
  hasReceiving: boolean;
  hasVariants: boolean;
}

/**
 * Inventory row augmented with the total stock across all of its variants.
 * Mirrors the aggregation used on the detail page: prefer active variants,
 * fall back to all variants, then to the product-level quantity.
 */
export interface InventoryWithStock extends schema.Inventory {
  totalStock: number;
}

/**
 * Unified search result type for inventory and variants
 */
export interface UnifiedSearchResult {
  id: number;
  sku: string;
  description1: string | null;
  description2: string | null;
  price: string;
  cost: string;
  wholesalePrice: string | null;
  quantity: number;
  isTaxable: boolean;
  isVariant: boolean;
  isBase?: boolean; // True if this is a base variant
  parentSku: string | null;
  variantName: string | null;
  category: string | null;
  model: string | null;
}

export class InventoryService extends BaseService<
  typeof schema.inventory,
  schema.Inventory,
  schema.InsertInventory
> {
  constructor(db: NodePgDatabase<typeof schema>) {
    super(db, schema.inventory);
  }

  /**
   * Override create to auto-generate a base variant for new inventory items
   */
  async create(data: schema.InsertInventory): Promise<schema.Inventory> {
    // Create the inventory item
    const inventory = await super.create(data);

    // Auto-create base variant
    await this.createBaseVariant(inventory);

    return inventory;
  }

  /**
   * Override update to keep the base variant in sync with product-level fields.
   * Location and pricing (cost/price/wholesale, incl. currencies) are mirrored on
   * the base variant so downstream consumers that read the variant row - e.g. the
   * quote-to-invoice price check, which always references the base variant - see
   * fresh prices instead of the snapshot taken at product-create time.
   */
  async update(id: number, data: Partial<schema.InsertInventory>): Promise<schema.Inventory | null> {
    const item = await super.update(id, data);
    if (item) {
      const baseSync: Partial<schema.InsertVariant> = {};
      if (data.location !== undefined) baseSync.location = (data.location as string | null) ?? undefined;
      if (data.cost !== undefined) baseSync.cost = data.cost;
      if (data.costCurrency !== undefined) baseSync.costCurrency = data.costCurrency;
      if (data.price !== undefined) baseSync.price = data.price;
      if (data.priceCurrency !== undefined) baseSync.priceCurrency = data.priceCurrency;
      if (data.wholesalePrice !== undefined) baseSync.wholesalePrice = data.wholesalePrice ?? undefined;

      if (Object.keys(baseSync).length > 0) {
        baseSync.updatedAt = new Date();
        await this.db
          .update(schema.variants)
          .set(baseSync)
          .where(and(eq(schema.variants.parentSku, item.sku), eq(schema.variants.isBase, true)));
      }
    }
    return item;
  }

  /**
   * Create a base variant for an inventory item
   */
  private async createBaseVariant(inventory: schema.Inventory): Promise<schema.Variant> {
    const results = await this.db.insert(schema.variants).values({
      parentSku: inventory.sku,
      variantSku: `${inventory.sku}`,
      variantName: inventory.description1 || 'Base',
      location: inventory.location || undefined,
      description: inventory.description2 || undefined,
      quantity: inventory.quantity,
      cost: inventory.cost,
      costCurrency: inventory.costCurrency,
      price: inventory.price,
      priceCurrency: inventory.priceCurrency,
      wholesalePrice: inventory.wholesalePrice || undefined,
      isActive: true,
      isBase: true,
      attributes: {},
    }).returning();
    return results[0];
  }

  /**
   * Get the base variant for an inventory item
   */
  async getBaseVariant(parentSku: string): Promise<schema.Variant | null> {
    const results = await this.db
      .select()
      .from(schema.variants)
      .where(and(eq(schema.variants.parentSku, parentSku), eq(schema.variants.isBase, true)))
      .limit(1);
    return results[0] || null;
  }

  /**
   * Check if an inventory item has a base variant
   */
  async hasBaseVariant(parentSku: string): Promise<boolean> {
    const result = await this.db
      .select({ count: count() })
      .from(schema.variants)
      .where(and(eq(schema.variants.parentSku, parentSku), eq(schema.variants.isBase, true)));
    return Number(result[0]?.count ?? 0) > 0;
  }

  async findPaginated(params: InventoryQueryParams = {}): Promise<PaginatedResult<InventoryWithStock>> {
    const { page = 1, pageSize = 50, search, category, model, location, includeArchived = false, archivedOnly = false } = params;
    const offset = (page - 1) * pageSize;

    const conditions = [];

    if (archivedOnly) {
      conditions.push(eq(schema.inventory.isActive, false));
    } else if (!includeArchived) {
      conditions.push(eq(schema.inventory.isActive, true));
    }

    if (search && search.trim()) {
      const condition = buildForgivingSearchCondition(search, [
        schema.inventory.sku,
        schema.inventory.description1,
        schema.inventory.description2,
        schema.inventory.model,
        schema.inventory.category,
        schema.inventory.location,
      ]);
      if (condition) conditions.push(condition);
    }

    if (category && category.trim() && category !== 'all') {
      conditions.push(ilike(schema.inventory.category, `%${category.trim()}%`));
    }

    if (model && model.trim() && model !== 'all') {
      conditions.push(ilike(schema.inventory.model, `%${model.trim()}%`));
    }

    if (location && location !== 'all') {
      conditions.push(eq(schema.inventory.location, location));
    }

    const whereCondition = conditions.length > 0 ? and(...conditions) : undefined;

    const countResult = await this.db
      .select({ count: count() })
      .from(schema.inventory)
      .where(whereCondition);

    const total = Number(countResult[0]?.count ?? 0);

    const data = await this.db
      .select()
      .from(schema.inventory)
      .where(whereCondition)
      .orderBy(asc(schema.inventory.sku))
      .limit(pageSize)
      .offset(offset);

    // Aggregate variant quantities for this page so the Stock column reflects the
    // total across all variants. Prefer active variants (matching the detail page),
    // falling back to all variants, then to the product-level quantity.
    const skus = data.map((row) => row.sku);
    const stockBySku = await this.getStockBySkus(skus);

    const dataWithStock: InventoryWithStock[] = data.map((row) => ({
      ...row,
      totalStock: this.resolveTotalStock(row, stockBySku.get(row.sku)),
    }));

    return {
      data: dataWithStock,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  /**
   * Aggregate variant quantities grouped by parent SKU. Prefers active variants,
   * falling back to all variants, so callers can resolve a single total-stock
   * figure per SKU without re-writing the SQL each time.
   */
  private async getStockBySkus(
    skus: string[]
  ): Promise<Map<string, { activeSum: number; activeCount: number; totalCount: number; totalSum: number }>> {
    const stockBySku = new Map<string, { activeSum: number; activeCount: number; totalCount: number; totalSum: number }>();
    if (skus.length === 0) return stockBySku;

    const stockRows = await this.db
      .select({
        parentSku: schema.variants.parentSku,
        activeSum: sql<number>`coalesce(sum(case when ${schema.variants.isActive} then ${schema.variants.quantity} else 0 end), 0)`,
        activeCount: sql<number>`sum(case when ${schema.variants.isActive} then 1 else 0 end)`,
        totalSum: sql<number>`coalesce(sum(${schema.variants.quantity}), 0)`,
        totalCount: count(),
      })
      .from(schema.variants)
      .where(inArray(schema.variants.parentSku, skus))
      .groupBy(schema.variants.parentSku);

    for (const row of stockRows) {
      stockBySku.set(row.parentSku, {
        activeSum: Number(row.activeSum ?? 0),
        activeCount: Number(row.activeCount ?? 0),
        totalSum: Number(row.totalSum ?? 0),
        totalCount: Number(row.totalCount ?? 0),
      });
    }
    return stockBySku;
  }

  private resolveTotalStock(
    row: schema.Inventory,
    stock: { activeSum: number; activeCount: number; totalCount: number; totalSum: number } | undefined
  ): number {
    if (stock && stock.activeCount > 0) return stock.activeSum;
    if (stock && stock.totalCount > 0) return stock.totalSum;
    return row.quantity;
  }

  async findBySku(sku: string): Promise<schema.Inventory | null> {
    const results = await this.db
      .select()
      .from(schema.inventory)
      .where(eq(schema.inventory.sku, sku))
      .limit(1);
    return results[0] || null;
  }

  /**
   * Like findBySku, but also resolves totalStock across the item's variants
   * (same aggregation as findPaginated) - used where a single-SKU lookup needs
   * to show the same stock figure as the list page (e.g. alternate part lookups).
   */
  async findBySkuWithStock(sku: string): Promise<InventoryWithStock | null> {
    const item = await this.findBySku(sku);
    if (!item) return null;
    const stockBySku = await this.getStockBySkus([sku]);
    return { ...item, totalStock: this.resolveTotalStock(item, stockBySku.get(sku)) };
  }

  /**
   * Resolve display labels (category + model) for a set of SKUs, handling both
   * inventory SKUs and variant SKUs (which inherit their parent inventory item's
   * labels). Lets line items always show make/category regardless of how the
   * part was entered. Runs in two queries regardless of how many SKUs are asked
   * for, and returns a row per requested SKU.
   */
  async getPartLabelsBySkus(
    skus: string[]
  ): Promise<Array<{ sku: string; category: string | null; model: string | null }>> {
    const unique = Array.from(new Set(skus.filter((s) => !!s)));
    if (unique.length === 0) return [];

    // Map any variant SKUs to their parent inventory SKU.
    const variantRows = await this.db
      .select({ variantSku: schema.variants.variantSku, parentSku: schema.variants.parentSku })
      .from(schema.variants)
      .where(inArray(schema.variants.variantSku, unique));
    const variantParent = new Map(variantRows.map((v) => [v.variantSku, v.parentSku]));

    // The inventory SKUs whose labels we actually need.
    const inventorySkus = Array.from(new Set(unique.map((s) => variantParent.get(s) ?? s)));

    const inventoryRows = await this.db
      .select({ sku: schema.inventory.sku, category: schema.inventory.category, model: schema.inventory.model })
      .from(schema.inventory)
      .where(inArray(schema.inventory.sku, inventorySkus));
    const labels = new Map(inventoryRows.map((r) => [r.sku, { category: r.category, model: r.model }]));

    return unique.map((s) => {
      const parent = variantParent.get(s) ?? s;
      const l = labels.get(parent);
      return { sku: s, category: l?.category ?? null, model: l?.model ?? null };
    });
  }

  async findByCategory(category: string): Promise<schema.Inventory[]> {
    return this.db
      .select()
      .from(schema.inventory)
      .where(eq(schema.inventory.category, category))
      .orderBy(asc(schema.inventory.sku));
  }

  async findByLocation(location: string): Promise<schema.Inventory[]> {
    return this.db
      .select()
      .from(schema.inventory)
      .where(eq(schema.inventory.location, location))
      .orderBy(asc(schema.inventory.sku));
  }

  async search(query: string): Promise<schema.Inventory[]> {
    const condition = buildForgivingSearchCondition(query, [
      schema.inventory.sku,
      schema.inventory.description1,
      schema.inventory.description2,
      schema.inventory.model,
    ]);
    return this.db
      .select()
      .from(schema.inventory)
      .where(condition ? and(eq(schema.inventory.isActive, true), condition) : eq(schema.inventory.isActive, true))
      .orderBy(asc(schema.inventory.sku));
  }

  async searchForSelect(query: string, limit = 20): Promise<schema.Inventory[]> {
    const conditions = [eq(schema.inventory.isActive, true)];

    if (query && query.trim()) {
      const condition = buildForgivingSearchCondition(query, [
        schema.inventory.sku,
        schema.inventory.description1,
        schema.inventory.model,
      ]);
      if (condition) conditions.push(condition);
    }

    const rows = await this.db
      .select({ inventory: schema.inventory, baseQuantity: schema.variants.quantity })
      .from(schema.inventory)
      .leftJoin(
        schema.variants,
        and(eq(schema.variants.parentSku, schema.inventory.sku), eq(schema.variants.isBase, true))
      )
      .where(and(...conditions))
      .orderBy(asc(schema.inventory.sku))
      .limit(limit);

    // The base variant's quantity is what sales, returns and the stock check
    // actually read (see INV-06/INV-15); inventory.quantity alone can lag behind it.
    return rows.map(({ inventory, baseQuantity }) => ({
      ...inventory,
      quantity: baseQuantity ?? inventory.quantity,
    }));
  }

  async getVariantsBySku(parentSku: string): Promise<schema.Variant[]> {
    return this.db
      .select()
      .from(schema.variants)
      .where(and(eq(schema.variants.parentSku, parentSku), eq(schema.variants.isActive, true)))
      .orderBy(asc(schema.variants.variantSku));
  }

  async hasVariants(parentSku: string): Promise<boolean> {
    const variants = await this.db
      .select({ count: count() })
      .from(schema.variants)
      .where(and(eq(schema.variants.parentSku, parentSku), eq(schema.variants.isActive, true)));

    return Number(variants[0]?.count ?? 0) > 0;
  }

  async findActive(): Promise<schema.Inventory[]> {
    return this.db
      .select()
      .from(schema.inventory)
      .where(eq(schema.inventory.isActive, true))
      .orderBy(asc(schema.inventory.sku));
  }

  /**
   * Reactivates an archived item. If it was archived (see archiveAndFreeSku)
   * and the original sku hasn't since been reused by a different part, the
   * original sku is restored so existing quotations/invoices lines (which
   * reference it by text, not FK) resolve again; otherwise it keeps the
   * archived sku rather than collide with the part that now owns that number.
   */
  async activate(id: number): Promise<schema.Inventory | null> {
    const item = await this.findById(id);
    if (!item) return null;

    if (!item.archivedFromSku) {
      return this.update(id, { isActive: true });
    }

    const restoredSku = item.archivedFromSku;
    const [existing] = await this.db
      .select({ id: schema.inventory.id })
      .from(schema.inventory)
      .where(eq(schema.inventory.sku, restoredSku))
      .limit(1);

    if (existing) {
      // The original number is now someone else's part - keep the archived
      // sku rather than collide, but still allow reactivating.
      return this.update(id, { isActive: true });
    }

    return this.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(schema.inventory)
        .set({ sku: restoredSku, archivedFromSku: null, isActive: true, updatedAt: new Date() })
        .where(eq(schema.inventory.id, id))
        .returning();

      await tx
        .update(schema.variants)
        .set({ variantSku: restoredSku, updatedAt: new Date() })
        .where(and(eq(schema.variants.parentSku, restoredSku), eq(schema.variants.isBase, true)));

      await tx
        .update(schema.inventoryImages)
        .set({ sku: restoredSku })
        .where(eq(schema.inventoryImages.sku, item.sku));

      return updated || null;
    });
  }

  async deactivate(id: number): Promise<schema.Inventory | null> {
    return this.update(id, { isActive: false });
  }

  /**
   * Checks whether an inventory item has records that would be lost (cascade-deleted
   * or orphaned) by a hard delete: stock transactions, receiving history, or
   * variants beyond the auto-created base variant.
   */
  async getDeletionImpact(sku: string): Promise<DeletionImpact> {
    const [transactionRows, receivingRows, variantRows] = await Promise.all([
      this.db
        .select({ count: count() })
        .from(schema.inventoryTransactions)
        .where(eq(schema.inventoryTransactions.sku, sku)),
      this.db
        .select({ count: count() })
        .from(schema.inventoryReceiving)
        .where(eq(schema.inventoryReceiving.sku, sku)),
      this.db
        .select({ count: count() })
        .from(schema.variants)
        .where(and(eq(schema.variants.parentSku, sku), eq(schema.variants.isBase, false))),
    ]);

    return {
      hasTransactions: Number(transactionRows[0]?.count ?? 0) > 0,
      hasReceiving: Number(receivingRows[0]?.count ?? 0) > 0,
      hasVariants: Number(variantRows[0]?.count ?? 0) > 0,
    };
  }

  /**
   * True if the product itself or any of its variants still carry stock.
   * Delete/archive is blocked while this holds, since removing the row would
   * make that stock unaccounted for.
   */
  private async hasStock(item: schema.Inventory): Promise<boolean> {
    if (item.quantity > 0) return true;

    const [row] = await this.db
      .select({ total: sql<number>`coalesce(sum(${schema.variants.quantity}), 0)` })
      .from(schema.variants)
      .where(eq(schema.variants.parentSku, item.sku));

    return Number(row?.total ?? 0) > 0;
  }

  /**
   * Deletes an inventory item if it has no history, otherwise archives it
   * (isActive = false) so its stock/receiving history and variants are preserved
   * instead of being cascade-deleted or orphaned.
   */
  async removeOrArchive(id: number): Promise<{ action: 'deleted' | 'archived' } | null> {
    const item = await this.findById(id);
    if (!item) return null;

    if (await this.hasStock(item)) {
      throw new Error(
        `Cannot delete ${item.sku}: it or one of its variants still has stock. Reduce all stock to zero before deleting.`
      );
    }

    const impact = await this.getDeletionImpact(item.sku);
    if (impact.hasTransactions || impact.hasReceiving || impact.hasVariants) {
      await this.archiveAndFreeSku(item);
      return { action: 'archived' };
    }

    await this.delete(id);
    return { action: 'deleted' };
  }

  /**
   * Appends an id-based suffix to a sku, truncating the original so the result
   * still fits the column's 50-char limit. The id is never reused, so the
   * result can't collide with another sku, archived or live.
   */
  private buildArchivedSku(sku: string, id: number): string {
    const suffix = `-ARCH${id}`;
    if (sku.length + suffix.length <= 50) return `${sku}${suffix}`;
    return `${sku.slice(0, 50 - suffix.length)}${suffix}`;
  }

  /**
   * Archives an item and renames its sku so the original number is immediately
   * free for a new part to reuse - otherwise create() would hit the sku unique
   * constraint forever, since archived rows are kept (not deleted) for their
   * history. variants.parent_sku, inventory_categories.sku, inventory_receiving
   * .sku/.variant_sku, inventory_transactions.sku/.variant_sku and
   * inventory_markup.sku are all ON UPDATE CASCADE, so they follow the rename
   * automatically; inventory_images has no FK (it's keyed by sku + isVariant)
   * so it's updated explicitly.
   */
  private async archiveAndFreeSku(item: schema.Inventory): Promise<void> {
    const oldSku = item.sku;
    const newSku = this.buildArchivedSku(oldSku, item.id);

    await this.db.transaction(async (tx) => {
      await tx
        .update(schema.inventory)
        .set({ sku: newSku, archivedFromSku: oldSku, isActive: false, updatedAt: new Date() })
        .where(eq(schema.inventory.id, item.id));

      // The base variant's sku mirrors the inventory sku by convention (see
      // createBaseVariant); keep it in sync so it's also free for reuse.
      await tx
        .update(schema.variants)
        .set({ variantSku: newSku, updatedAt: new Date() })
        .where(and(eq(schema.variants.parentSku, newSku), eq(schema.variants.isBase, true)));

      await tx
        .update(schema.inventoryImages)
        .set({ sku: newSku })
        .where(eq(schema.inventoryImages.sku, oldSku));
    });
  }

  async updateQuantity(sku: string, quantityChange: number): Promise<schema.Inventory | null> {
    const item = await this.findBySku(sku);
    if (!item) return null;

    const results = await this.db
      .update(schema.inventory)
      .set({ quantity: item.quantity + quantityChange, updatedAt: new Date() })
      .where(eq(schema.inventory.sku, sku))
      .returning();
    return results[0] || null;
  }

  async setQuantity(sku: string, quantity: number): Promise<schema.Inventory | null> {
    const results = await this.db
      .update(schema.inventory)
      .set({ quantity, updatedAt: new Date() })
      .where(eq(schema.inventory.sku, sku))
      .returning();
    return results[0] || null;
  }

  async updatePrice(sku: string, price: string): Promise<schema.Inventory | null> {
    const results = await this.db
      .update(schema.inventory)
      .set({ price, updatedAt: new Date() })
      .where(eq(schema.inventory.sku, sku))
      .returning();
    return results[0] || null;
  }

  /**
   * Writes inventory.quantity AND mirrors it onto the base variant, in one
   * transaction. Sales, returns and the stock check all read the variant
   * quantity, not inventory.quantity (see INV-06) - without this, Bulk Stock
   * Update and Mass Update (the only two callers that don't already target a
   * specific variant) would change a number nothing actually sells from.
   */
  async updateStock(id: number, quantity: number): Promise<schema.Inventory | null> {
    return this.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(schema.inventory)
        .set({ quantity, updatedAt: new Date() })
        .where(eq(schema.inventory.id, id))
        .returning();
      if (!updated) return null;

      await tx
        .update(schema.variants)
        .set({ quantity, updatedAt: new Date() })
        .where(and(eq(schema.variants.parentSku, updated.sku), eq(schema.variants.isBase, true)));

      return updated;
    });
  }

  async findLowStock(): Promise<schema.Inventory[]> {
    // Compare against the base variant's quantity, not inventory.quantity -
    // the latter can lag behind actual sellable stock (see INV-06).
    const rows = await this.db
      .select({ inventory: schema.inventory, baseQuantity: schema.variants.quantity })
      .from(schema.inventory)
      .leftJoin(
        schema.variants,
        and(eq(schema.variants.parentSku, schema.inventory.sku), eq(schema.variants.isBase, true))
      );

    return rows
      .map(({ inventory, baseQuantity }) => ({ ...inventory, quantity: baseQuantity ?? inventory.quantity }))
      .filter((item) => item.quantity <= item.minLevel);
  }

  /**
   * Search variants only, returning a unified result
   * All inventory items have base variants, so this covers all products
   * Useful for invoice line item selection
   */
  async searchWithVariants(
    query: string,
    limit = 20,
    filters: { category?: string; model?: string } = {}
  ): Promise<UnifiedSearchResult[]> {
    const results: UnifiedSearchResult[] = [];

    const trimmedQuery = query?.trim() ?? '';
    const category = filters.category?.trim() ?? '';
    const model = filters.model?.trim() ?? '';

    // Require at least one active filter - otherwise this would scan everything.
    if (!trimmedQuery && !category && !model) {
      return results;
    }

    // Build AND-combined conditions: free-text query (across sku/description/model)
    // plus optional category/model narrowing from the parent inventory record.
    const conditions = [eq(schema.variants.isActive, true), eq(schema.inventory.isActive, true)];

    if (trimmedQuery) {
      const condition = buildForgivingSearchCondition(trimmedQuery, [
        schema.variants.variantSku,
        schema.variants.variantName,
        schema.variants.description,
        schema.variants.parentSku,
        schema.inventory.description1,
        schema.inventory.model,
      ]);
      if (condition) conditions.push(condition);
    }

    if (category) {
      conditions.push(ilike(schema.inventory.category, `%${category}%`)!);
    }

    if (model) {
      conditions.push(ilike(schema.inventory.model, `%${model}%`)!);
    }

    // Search variants only (includes base variants for all inventory items)
    // Also search by parent inventory fields (sku, description1, model)
    const variantItems = await this.db
      .select({
        variant: schema.variants,
        parent: schema.inventory,
      })
      .from(schema.variants)
      .leftJoin(schema.inventory, eq(schema.variants.parentSku, schema.inventory.sku))
      .where(and(...conditions))
      .orderBy(asc(schema.variants.variantSku))
      .limit(limit);

    // Add variant items to results.
    // Note: description1/description2 are swapped relative to the inventory table -
    // description1 here is the variant's own name/description, description2 is the
    // parent product's name. Consumers combining base + variant names must read
    // description2 as the base name (see shared/utils/variantName.ts).
    for (const { variant, parent } of variantItems) {
      results.push({
        id: variant.id,
        sku: variant.variantSku,
        description1: variant.variantName || variant.description,
        description2: parent?.description1 || null,
        price: variant.price || parent?.price || '0',
        cost: variant.cost || parent?.cost || '0',
        wholesalePrice: variant.wholesalePrice || parent?.wholesalePrice || null,
        quantity: variant.quantity,
        isTaxable: parent?.isTaxable ?? true,
        isVariant: true,
        isBase: variant.isBase,
        parentSku: variant.parentSku,
        variantName: variant.variantName,
        category: parent?.category ?? null,
        model: parent?.model ?? null,
      });
    }

    // Exact SKU match first (only meaningful when a text query was given),
    // then ascending by part number (SKU)
    const lowerQuery = trimmedQuery.toLowerCase();
    results.sort((a, b) => {
      if (lowerQuery) {
        const aExact = a.sku.toLowerCase() === lowerQuery ? 0 : 1;
        const bExact = b.sku.toLowerCase() === lowerQuery ? 0 : 1;
        if (aExact !== bExact) return aExact - bExact;
      }
      return a.sku.localeCompare(b.sku, undefined, { numeric: true });
    });

    return results.slice(0, limit);
  }

  /**
   * Get distinct categories across all inventory items
   * Handles both legacy single values and JSON array values
   * @param search - Optional search query to filter categories
   * @param limit - Maximum number of results to return (default 20)
   */
  async getDistinctCategories(search?: string, limit = 20): Promise<string[]> {
    const results = await this.db
      .select({ category: schema.inventory.category })
      .from(schema.inventory)
      .where(sql`${schema.inventory.category} IS NOT NULL AND ${schema.inventory.category} != ''`);

    // Flatten all categories from JSON arrays and legacy strings
    const allCategories = new Set<string>();
    for (const row of results) {
      const cats = normalizeToArray(row.category);
      cats.forEach((c) => allCategories.add(c));
    }

    let sorted = Array.from(allCategories).sort();

    // Filter by search if provided
    if (search && search.trim()) {
      sorted = sorted.filter((c) => forgivingIncludes(c, search));
    }

    return sorted.slice(0, limit);
  }

  /**
   * Get distinct models across all inventory items
   * Handles both legacy single values and JSON array values
   * @param search - Optional search query to filter models
   * @param limit - Maximum number of results to return (default 20)
   */
  async getDistinctModels(search?: string, limit = 20): Promise<string[]> {
    const results = await this.db
      .select({ model: schema.inventory.model })
      .from(schema.inventory)
      .where(sql`${schema.inventory.model} IS NOT NULL AND ${schema.inventory.model} != ''`);

    // Flatten all models from JSON arrays and legacy strings
    const allModels = new Set<string>();
    for (const row of results) {
      const models = normalizeToArray(row.model);
      models.forEach((m) => allModels.add(m));
    }

    let sorted = Array.from(allModels).sort();

    // Filter by search if provided
    if (search && search.trim()) {
      sorted = sorted.filter((m) => forgivingIncludes(m, search));
    }

    return sorted.slice(0, limit);
  }
}
