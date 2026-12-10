import { Role } from '../enums/role.enum';

/** Full system access */
export const ADMIN_ONLY = [Role.ADMIN] as const;

/** Sales desk + finance visibility */
export const SALES_READ = [
  Role.ADMIN,
  Role.RECEPTION,
  Role.FINANCE,
  Role.GRAPHIC_DESIGNER,
  Role.OPERATOR,
] as const;

/** Create / edit orders and proformas */
export const SALES_WRITE = [Role.ADMIN, Role.RECEPTION] as const;

/** Customers & sales partners */
export const CRM_ACCESS = [
  Role.ADMIN,
  Role.RECEPTION,
  Role.FINANCE,
] as const;

/** Purchasing workflow */
export const PURCHASE_ACCESS = [
  Role.ADMIN,
  Role.PURCHASER,
  Role.FINANCE,
  Role.STORE_REPRESENTATIVE,
] as const;

/** Stock / store / operator production */
export const INVENTORY_OPS = [
  Role.ADMIN,
  Role.OPERATOR,
  Role.STORE_REPRESENTATIVE,
] as const;

/** Catalog masters (items, machines, services, BOM, UOM) — writes */
export const INVENTORY_MASTER = [Role.ADMIN] as const;

/** Catalog / pricing reads used while creating orders & purchases */
export const CATALOG_READ = [
  Role.ADMIN,
  Role.RECEPTION,
  Role.FINANCE,
  Role.GRAPHIC_DESIGNER,
  Role.OPERATOR,
  Role.STORE_REPRESENTATIVE,
  Role.PURCHASER,
] as const;

/** Pricing / discounts / site / file paths / assign machines */
export const SETTINGS_ACCESS = [Role.ADMIN] as const;

/** Expenses + financial reports + commissions */
export const FINANCE_ACCESS = [Role.ADMIN, Role.FINANCE] as const;

/** User administration */
export const USERS_ACCESS = [Role.ADMIN] as const;

export type RoleList = readonly Role[];

export const asRoles = (roles: RoleList): Role[] => [...roles];
