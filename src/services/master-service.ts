/**
 * 基础档案服务：商品、往来单位、账套信息的保存与停用。
 * 校验规则集中在这里，页面表单与服务层共用同一套中文提示。
 */
import { db } from '../db/schema';
import { DEFAULT_COMPANY_ID } from '../db/seed';
import type { Company, Partner, PartnerType, Product } from '../domain/types';
import { isValidDateStr, nowIso } from '../utils/date';
import { newId } from '../utils/id';
import {
  checkOptionalText,
  checkRequiredText,
  isValidAmountCents,
  LIMITS,
} from '../utils/validation';
import { BizError, toFail, type Result } from './result';

function isNonNegativeQty(value: number): boolean {
  if (!Number.isFinite(value) || value < 0) return false;
  const milli = Math.round(value * 1000);
  return Math.abs(milli - value * 1000) < 1e-6;
}

export interface ProductInput {
  id?: string;
  code: string;
  name: string;
  spec?: string;
  unit: string;
  category?: string;
  purchasePrice?: number;
  salePrice?: number;
  safetyStock?: number;
  isActive: boolean;
  remark?: string;
}

export async function saveProduct(input: ProductInput): Promise<Result<{ id: string }>> {
  try {
    const id = await db.transaction('rw', [db.products], async () => {
      const code = input.code.trim();
      const name = input.name.trim();
      const unit = input.unit.trim();
      const spec = (input.spec ?? '').trim();
      const category = (input.category ?? '').trim();
      const remark = (input.remark ?? '').trim();

      const codeError = checkRequiredText(code, '商品编码', LIMITS.productCode);
      if (codeError) throw new BizError('E-VALIDATION', codeError);
      const nameError = checkRequiredText(name, '商品名称', LIMITS.productName);
      if (nameError) throw new BizError('E-VALIDATION', nameError);
      const unitError = checkRequiredText(unit, '计量单位', LIMITS.unit);
      if (unitError) throw new BizError('E-VALIDATION', unitError);
      const specError = checkOptionalText(spec, '规格', LIMITS.productSpec);
      if (specError) throw new BizError('E-VALIDATION', specError);
      const categoryError = checkOptionalText(category, '分类', LIMITS.category);
      if (categoryError) throw new BizError('E-VALIDATION', categoryError);
      const remarkError = checkOptionalText(remark, '备注', LIMITS.remark);
      if (remarkError) throw new BizError('E-VALIDATION', remarkError);

      if (input.purchasePrice !== undefined && !isValidAmountCents(input.purchasePrice)) {
        throw new BizError('E-VALIDATION', '参考进价须为非负金额，且最多 2 位小数');
      }
      if (input.salePrice !== undefined && !isValidAmountCents(input.salePrice)) {
        throw new BizError('E-VALIDATION', '参考售价须为非负金额，且最多 2 位小数');
      }
      if (input.safetyStock !== undefined && !isNonNegativeQty(input.safetyStock)) {
        throw new BizError('E-VALIDATION', '安全库存须为非负数字，且最多 3 位小数');
      }

      const duplicate = await db.products.where('code').equals(code).first();
      if (duplicate && duplicate.id !== input.id) {
        throw new BizError('E-VALIDATION', `商品编码「${code}」已存在，请更换`);
      }

      if (input.id) {
        const existing = await db.products.get(input.id);
        if (!existing) throw new BizError('E-VALIDATION', '商品不存在或已被清除');
        const updated: Product = {
          ...existing,
          code,
          name,
          spec,
          unit,
          category,
          purchasePrice: input.purchasePrice,
          salePrice: input.salePrice,
          safetyStock: input.safetyStock ?? 0,
          isActive: input.isActive,
          remark,
        };
        await db.products.put(updated);
        return existing.id;
      }

      const product: Product = {
        id: newId(),
        code,
        name,
        spec,
        unit,
        category,
        purchasePrice: input.purchasePrice,
        salePrice: input.salePrice,
        safetyStock: input.safetyStock ?? 0,
        isActive: input.isActive,
        remark,
        createdAt: nowIso(),
      };
      await db.products.add(product);
      return product.id;
    });
    return { ok: true, id };
  } catch (error) {
    return toFail(error, '保存商品失败');
  }
}

export async function setProductActive(id: string, active: boolean): Promise<Result<{ id: string }>> {
  try {
    const product = await db.products.get(id);
    if (!product) throw new BizError('E-VALIDATION', '商品不存在或已被清除');
    await db.products.update(id, { isActive: active });
    return { ok: true, id };
  } catch (error) {
    return toFail(error, '更新商品状态失败');
  }
}

export interface PartnerInput {
  id?: string;
  code: string;
  name: string;
  type: PartnerType;
  contact?: string;
  phone?: string;
  address?: string;
  openingReceivable?: number;
  openingPayable?: number;
  isActive: boolean;
  remark?: string;
}

export async function savePartner(input: PartnerInput): Promise<Result<{ id: string }>> {
  try {
    const id = await db.transaction('rw', [db.partners], async () => {
      const code = input.code.trim();
      const name = input.name.trim();
      const contact = (input.contact ?? '').trim();
      const phone = (input.phone ?? '').trim();
      const address = (input.address ?? '').trim();
      const remark = (input.remark ?? '').trim();

      const codeError = checkRequiredText(code, '单位编码', LIMITS.partnerCode);
      if (codeError) throw new BizError('E-VALIDATION', codeError);
      const nameError = checkRequiredText(name, '单位名称', LIMITS.partnerName);
      if (nameError) throw new BizError('E-VALIDATION', nameError);
      if (input.type !== 'customer' && input.type !== 'supplier' && input.type !== 'both') {
        throw new BizError('E-VALIDATION', '请选择单位类型');
      }
      const contactError = checkOptionalText(contact, '联系人', LIMITS.contact);
      if (contactError) throw new BizError('E-VALIDATION', contactError);
      const phoneError = checkOptionalText(phone, '联系电话', LIMITS.phone);
      if (phoneError) throw new BizError('E-VALIDATION', phoneError);
      const addressError = checkOptionalText(address, '地址', LIMITS.address);
      if (addressError) throw new BizError('E-VALIDATION', addressError);
      const remarkError = checkOptionalText(remark, '备注', LIMITS.remark);
      if (remarkError) throw new BizError('E-VALIDATION', remarkError);

      const openingReceivable = input.openingReceivable ?? 0;
      const openingPayable = input.openingPayable ?? 0;
      if (!isValidAmountCents(openingReceivable)) {
        throw new BizError('E-VALIDATION', '期初应收须为非负金额，且最多 2 位小数');
      }
      if (!isValidAmountCents(openingPayable)) {
        throw new BizError('E-VALIDATION', '期初应付须为非负金额，且最多 2 位小数');
      }

      const duplicate = await db.partners.where('code').equals(code).first();
      if (duplicate && duplicate.id !== input.id) {
        throw new BizError('E-VALIDATION', `单位编码「${code}」已存在，请更换`);
      }

      if (input.id) {
        const existing = await db.partners.get(input.id);
        if (!existing) throw new BizError('E-VALIDATION', '往来单位不存在或已被清除');
        const updated: Partner = {
          ...existing,
          code,
          name,
          type: input.type,
          contact,
          phone,
          address,
          openingReceivable,
          openingPayable,
          isActive: input.isActive,
          remark,
        };
        await db.partners.put(updated);
        return existing.id;
      }

      const partner: Partner = {
        id: newId(),
        code,
        name,
        type: input.type,
        contact,
        phone,
        address,
        openingReceivable,
        openingPayable,
        isActive: input.isActive,
        remark,
        createdAt: nowIso(),
      };
      await db.partners.add(partner);
      return partner.id;
    });
    return { ok: true, id };
  } catch (error) {
    return toFail(error, '保存往来单位失败');
  }
}

export async function setPartnerActive(id: string, active: boolean): Promise<Result<{ id: string }>> {
  try {
    const partner = await db.partners.get(id);
    if (!partner) throw new BizError('E-VALIDATION', '往来单位不存在或已被清除');
    await db.partners.update(id, { isActive: active });
    return { ok: true, id };
  } catch (error) {
    return toFail(error, '更新往来单位状态失败');
  }
}

export interface CompanyInput {
  name: string;
  taxNo?: string;
  startDate: string;
}

export async function updateCompanyInfo(input: CompanyInput): Promise<Result<{ company: Company }>> {
  try {
    const company = await db.transaction('rw', [db.companies], async () => {
      const existing = await db.companies.get(DEFAULT_COMPANY_ID);
      if (!existing) throw new BizError('E-VALIDATION', '账套尚未初始化');
      const name = input.name.trim();
      const taxNo = (input.taxNo ?? '').trim();
      const nameError = checkRequiredText(name, '企业名称', LIMITS.productName);
      if (nameError) throw new BizError('E-VALIDATION', nameError);
      const taxError = checkOptionalText(taxNo, '税号', LIMITS.partnerCode);
      if (taxError) throw new BizError('E-VALIDATION', taxError);
      if (!isValidDateStr(input.startDate)) throw new BizError('E-VALIDATION', '请选择有效的建账日期');
      const updated: Company = { ...existing, name, taxNo, startDate: input.startDate };
      await db.companies.put(updated);
      return updated;
    });
    return { ok: true, company };
  } catch (error) {
    return toFail(error, '保存账套信息失败');
  }
}

export const masterService = {
  saveProduct,
  setProductActive,
  savePartner,
  setPartnerActive,
  updateCompanyInfo,
};
