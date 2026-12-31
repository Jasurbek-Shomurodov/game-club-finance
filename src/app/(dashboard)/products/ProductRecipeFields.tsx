'use client';

import { Plus, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { Button, Card, IconButton, InlineAlert, Input, SectionHeading, Select } from '@/components/PresentationFoundation';
import { recipeUnitCost, unitsFromStock } from '@/lib/calculations/recipes';
import { cleanQuantityInput, formatNumber, formatUnitCurrency } from '@/lib/formatters';
import { productDisplayName } from '@/lib/productNames';
import { completeRecipeLines, type RecipeFormLine } from '@/lib/productRecipeForm';
import type { Product } from '@/types';

export interface ProductRecipeFieldsProps {
  lines: RecipeFormLine[];
  /** The club's ingredients; an inactive one is offered only where the card already has it. */
  ingredients: Product[];
  /** Only the owner changes a card; everyone else reads it. */
  isOwner: boolean;
  disabled?: boolean;
  /** The saved card could not be read: showing an empty one would invite saving over it. */
  loadFailed: boolean;
  onChange: (lines: RecipeFormLine[]) => void;
}

/**
 * A made-to-order product's tech card (migration 263) inside its form: what
 * one unit takes of each ingredient, with the cost that gives now and how many
 * units the stock on hand can make. Saved with the product.
 */
export function ProductRecipeFields({ lines, ingredients, isOwner, disabled = false, loadFailed, onChange }: ProductRecipeFieldsProps) {
  const t = useTranslations('products.recipe');
  const tc = useTranslations('common');
  const locale = useLocale();
  const byId = new Map(ingredients.map((product) => [product.id, product]));
  const locked = disabled || !isOwner;
  const complete = completeRecipeLines(lines);
  const enough = unitsFromStock(complete, (id) => byId.get(id)?.current_stock);
  const taken = new Set(lines.map((line) => line.ingredientId));
  const change = (index: number, patch: Partial<RecipeFormLine>) => onChange(lines.map((line, at) => (at === index ? { ...line, ...patch } : line)));

  return (
    <Card tone="muted" padding="sm" className="space-y-3">
      <SectionHeading size="sm" title={t('title')} description={t('hint')} />
      {loadFailed ? (
        <InlineAlert variant="warning" size="sm">{t('loadFailed')}</InlineAlert>
      ) : ingredients.length === 0 ? (
        <p className="text-sm text-gray-500">{t('noIngredients')}</p>
      ) : (
        <>
          {lines.length === 0 && <p className="text-sm text-gray-500">{t('empty')}</p>}
          {lines.length > 0 && (
            <ul className="space-y-2">
              {lines.map((line, index) => {
                const ingredient = byId.get(line.ingredientId);
                const name = ingredient ? productDisplayName(ingredient, locale) : t('ingredient');
                return (
                  <li key={line.key} className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <Select
                        aria-label={`${t('ingredient')} ${index + 1}`}
                        value={line.ingredientId}
                        disabled={locked}
                        onChange={(event) => change(index, { ingredientId: event.target.value })}
                      >
                        <option value="">{t('choose')}</option>
                        {ingredients
                          .filter((product) => product.id === line.ingredientId || (product.is_active && !taken.has(product.id)))
                          .map((product) => <option key={product.id} value={product.id}>{productDisplayName(product, locale)}</option>)}
                      </Select>
                    </div>
                    <div className="w-28 shrink-0 sm:w-32">
                      <Input
                        type="text"
                        inputMode="numeric"
                        aria-label={`${t('amount')} · ${name}`}
                        trailingAddon={tc(`productUnits.${ingredient?.unit ?? 'pcs'}`)}
                        value={line.quantity}
                        disabled={locked}
                        onChange={(event) => change(index, { quantity: cleanQuantityInput(event.target.value) })}
                      />
                    </div>
                    {isOwner && (
                      <IconButton
                        size="sm"
                        variant="ghost"
                        label={t('remove', { name })}
                        icon={<Trash2 size={15} aria-hidden="true" />}
                        disabled={disabled}
                        onClick={() => onChange(lines.filter((_, at) => at !== index))}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {complete.length > 0 && (
            <p className="text-sm text-gray-600">
              {t('cost')}: <span className="font-semibold tabular-nums text-gray-900">{formatUnitCurrency(recipeUnitCost(complete, (id) => byId.get(id)?.cost_price))} {tc('currency')}</span>
              {enough !== null && <> · {t('enough', { count: formatNumber(enough) })}</>}
            </p>
          )}
          {isOwner && (
            <Button
              variant="outline"
              size="sm"
              icon={<Plus size={15} aria-hidden="true" />}
              disabled={disabled || !ingredients.some((product) => product.is_active && !taken.has(product.id))}
              onClick={() => onChange([...lines, { key: crypto.randomUUID(), ingredientId: '', quantity: '' }])}
            >
              {t('add')}
            </Button>
          )}
        </>
      )}
      {!isOwner && <p className="text-xs text-gray-500">{t('ownerOnly')}</p>}
    </Card>
  );
}
