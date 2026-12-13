import {MigrationInterface,QueryRunner} from 'typeorm';
import {DEFAULT_ROLE_PERMISSIONS} from '../rbac/permission-catalog';
export class OrderHandoffs1780000000000 implements MigrationInterface{
 async up(q:QueryRunner){
 if(!await q.hasColumn('orders','handoff'))await q.query('ALTER TABLE orders ADD handoff JSON NULL');
 if(!await q.hasColumn('proforma_invoices','approvedBy'))await q.query('ALTER TABLE proforma_invoices ADD approvedBy VARCHAR(36) NULL');
 await q.query("ALTER TABLE user MODIFY roles ENUM('USER','ADMIN','RECEPTION','GRAPHIC_DESIGNER','OPERATOR','FINANCE','STORE_REPRESENTATIVE','PURCHASER','SUPERVISOR') NOT NULL DEFAULT 'USER'");
 await q.query("INSERT IGNORE INTO rbac_role(id,code,name,description,isSystem,isActive) VALUES(UUID(),'SUPERVISOR','Supervisor','Order approvals and handover',1,1)");
 for(const code of DEFAULT_ROLE_PERMISSIONS.SUPERVISOR)await q.query("INSERT IGNORE INTO rbac_role_permission(id,roleId,permissionId) SELECT UUID(),r.id,p.id FROM rbac_role r JOIN rbac_permission p ON p.code=? WHERE r.code='SUPERVISOR'",[code]);
 }
 async down(){throw new Error('Restore the backup to retain the approval history')}
}