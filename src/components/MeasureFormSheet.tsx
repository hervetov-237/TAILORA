import { useRef, useState, type FormEvent } from 'react';
import type {
  MeasureField,
  MeasureProfile,
  MeasureTemplate,
  MeasureTemplateCategory,
  PresetMeasureTemplate,
} from '../types/tailora';
import {
  createCustomTemplateCopyFromPreset,
  MEASURE_CATEGORY_LABELS,
  MEASURE_TEMPLATE_CATEGORIES,
  normalizeMeasureFieldKey,
  PRESET_MEASURE_TEMPLATES,
  reorderListItem,
} from '../utils/tailora';
import { BottomSheet } from './BottomSheet';

interface MeasureRowItem {
  key: number;
  label: string;
  value: string;
}

interface TemplateFieldItem {
  key: number;
  label: string;
}

interface TemplateDraft {
  id?: number;
  category: MeasureTemplateCategory;
  garment: string;
  fields: TemplateFieldItem[];
}

interface MeasureFormSheetProps {
  clientId: number;
  measure?: MeasureProfile;
  customTemplates: MeasureTemplate[];
  isBusy?: boolean;
  onClose: () => void;
  onSave: (
    clientId: number,
    name: string,
    fields: MeasureField[],
    measureId?: number
  ) => Promise<boolean>;
  onDelete: (measureId: number, clientId: number) => Promise<void>;
  onSaveTemplate: (
    input: {
      category: MeasureTemplateCategory;
      garment: string;
      fields: string[];
    },
    templateId?: number
  ) => Promise<MeasureTemplate | null>;
  onDeleteTemplate: (templateId: number) => Promise<boolean>;
}

const DEFAULT_PRESET = PRESET_MEASURE_TEMPLATES[0];

export function MeasureFormSheet({
  clientId,
  measure,
  customTemplates,
  isBusy = false,
  onClose,
  onSave,
  onDelete,
  onSaveTemplate,
  onDeleteTemplate,
}: MeasureFormSheetProps) {
  const nextKeyRef = useRef(1);
  const nextTplKeyRef = useRef(1);

  const initialFields: MeasureField[] = measure
    ? measure.f
    : DEFAULT_PRESET.fields.map((label) => [label, '']);

  const [view, setView] = useState<'form' | 'templates'>('form');
  const [showTemplatePicker, setShowTemplatePicker] = useState(!measure);
  const [category, setCategory] = useState<MeasureTemplateCategory>('femme');
  const [selectedTemplateKey, setSelectedTemplateKey] = useState<string>(
    measure ? '' : `preset:${DEFAULT_PRESET.presetId}`
  );

  const [name, setName] = useState(
    measure ? measure.name : DEFAULT_PRESET.garment
  );
  const [rows, setRows] = useState<MeasureRowItem[]>(() =>
    initialFields.map(([label, value]) => ({
      key: nextKeyRef.current++,
      label,
      value,
    }))
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [templateDraft, setTemplateDraft] = useState<TemplateDraft | null>(null);

  const categoryPresets = PRESET_MEASURE_TEMPLATES.filter(
    (p) => p.category === category
  );
  const categoryCustomTemplates = customTemplates.filter(
    (t) => t.category === category
  );

  const applyTemplateToForm = (
    tpl: PresetMeasureTemplate | MeasureTemplate,
    key: string
  ) => {
    const typedValuesByField = new Map<string, string>();
    for (const r of rows) {
      const k = normalizeMeasureFieldKey(r.label);
      if (k && r.value.trim()) {
        typedValuesByField.set(k, r.value);
      }
    }

    setCategory(tpl.category);
    setSelectedTemplateKey(key);
    setName(tpl.garment);
    setRows(
      tpl.fields.map((fieldLabel) => ({
        key: nextKeyRef.current++,
        label: fieldLabel,
        value: typedValuesByField.get(normalizeMeasureFieldKey(fieldLabel)) ?? '',
      }))
    );
  };

  const addRow = () => {
    setRows((prev) => [
      ...prev,
      { key: nextKeyRef.current++, label: '', value: '' },
    ]);
  };

  const removeRow = (key: number) => {
    setRows((prev) => prev.filter((r) => r.key !== key));
  };

  const updateRow = (key: number, field: 'label' | 'value', val: string) => {
    setRows((prev) =>
      prev.map((r) => (r.key === key ? { ...r, [field]: val } : r))
    );
  };

  const moveRow = (fromIndex: number, toIndex: number) => {
    setRows((prev) => reorderListItem(prev, fromIndex, toIndex));
  };

  const openNewTemplateDraft = (
    draftCategory: MeasureTemplateCategory = category,
    garment = '',
    fields: string[] = ['']
  ) => {
    setTemplateDraft({
      category: draftCategory,
      garment,
      fields: fields.map((label) => ({
        key: nextTplKeyRef.current++,
        label,
      })),
    });
    setView('templates');
  };

  const openEditTemplateDraft = (tpl: MeasureTemplate) => {
    setTemplateDraft({
      id: tpl.id,
      category: tpl.category,
      garment: tpl.garment,
      fields: tpl.fields.map((label) => ({
        key: nextTplKeyRef.current++,
        label,
      })),
    });
    setView('templates');
  };

  const openCopyFromPreset = (preset: PresetMeasureTemplate) => {
    const copy = createCustomTemplateCopyFromPreset(preset);
    openNewTemplateDraft(copy.category, copy.garment, copy.fields);
  };

  const saveCurrentFormAsTemplate = () => {
    const labels = rows.map((r) => r.label.trim()).filter(Boolean);
    openNewTemplateDraft(
      category,
      name.trim() ? `${name.trim()} (perso)` : '',
      labels.length > 0 ? labels : ['']
    );
  };

  const handleSubmitMeasure = async (e: FormEvent) => {
    e.preventDefault();
    if (isSubmitting || isBusy) return;
    const cleaned: MeasureField[] = rows
      .map((r): MeasureField => [r.label.trim(), r.value.trim()])
      .filter((x) => Boolean(x[0]));
    setIsSubmitting(true);
    try {
      await onSave(clientId, name, cleaned, measure?.id);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitTemplate = async (e: FormEvent) => {
    e.preventDefault();
    if (!templateDraft || isSubmitting || isBusy) return;
    setIsSubmitting(true);
    try {
      const saved = await onSaveTemplate(
        {
          category: templateDraft.category,
          garment: templateDraft.garment,
          fields: templateDraft.fields.map((f) => f.label),
        },
        templateDraft.id
      );
      if (saved) {
        setCategory(saved.category);
        if (saved.id != null) {
          applyTemplateToForm(saved, `custom:${saved.id}`);
        }
        setTemplateDraft(null);
        setView('form');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRemoveTemplate = async (tpl: MeasureTemplate) => {
    if (tpl.id == null || isSubmitting || isBusy) return;
    setIsSubmitting(true);
    try {
      const deleted = await onDeleteTemplate(tpl.id);
      if (deleted && selectedTemplateKey === `custom:${tpl.id}`) {
        setSelectedTemplateKey('');
      }
      if (deleted && templateDraft?.id === tpl.id) {
        setTemplateDraft(null);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const selectedCustomTemplate = selectedTemplateKey.startsWith('custom:')
    ? customTemplates.find((t) => `custom:${t.id}` === selectedTemplateKey)
    : undefined;
  const selectedPresetTemplate = selectedTemplateKey.startsWith('preset:')
    ? PRESET_MEASURE_TEMPLATES.find(
        (p) => `preset:${p.presetId}` === selectedTemplateKey
      )
    : undefined;

  if (view === 'templates') {
    return (
      <BottomSheet onClose={onClose} isBusy={isBusy || isSubmitting}>
        <div className="section-head">
          <h2 style={{ margin: 0 }}>
            {templateDraft
              ? templateDraft.id != null
                ? 'Modifier le modèle'
                : 'Nouveau modèle personnalisé'
              : 'Modèles de mesures'}
          </h2>
          <button
            type="button"
            className="link-btn"
            disabled={isBusy || isSubmitting}
            onClick={() => {
              if (templateDraft) {
                setTemplateDraft(null);
              } else {
                setView('form');
              }
            }}
          >
            {templateDraft ? '← Liste des modèles' : '← Retour à la fiche'}
          </button>
        </div>

        {templateDraft ? (
          <form onSubmit={(e) => void handleSubmitTemplate(e)}>
            <label>Catégorie</label>
            <div className="cat-tabs">
              {MEASURE_TEMPLATE_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`cat-tab${templateDraft.category === cat ? ' on' : ''}`}
                  onClick={() =>
                    setTemplateDraft((prev) =>
                      prev ? { ...prev, category: cat } : prev
                    )
                  }
                >
                  {MEASURE_CATEGORY_LABELS[cat]}
                </button>
              ))}
            </div>

            <label>Nom du vêtement</label>
            <input
              name="templateGarment"
              type="text"
              value={templateDraft.garment}
              onChange={(e) =>
                setTemplateDraft((prev) =>
                  prev ? { ...prev, garment: e.target.value } : prev
                )
              }
              placeholder="Ex : Robe sirène, Costume 3 pièces"
              required
            />

            <label>Mesures du modèle (ordre et noms modifiables)</label>
            <div style={{ marginTop: '6px' }}>
              {templateDraft.fields.map((item, idx) => (
                <div key={item.key} className="measure-row">
                  <div className="measure-row-top">
                    <input
                      type="text"
                      value={item.label}
                      placeholder="Nom de la mesure (ex : Tour de poitrine)"
                      onChange={(e) => {
                        const val = e.target.value;
                        setTemplateDraft((prev) =>
                          prev
                            ? {
                                ...prev,
                                fields: prev.fields.map((f) =>
                                  f.key === item.key ? { ...f, label: val } : f
                                ),
                              }
                            : prev
                        );
                      }}
                    />
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="Monter"
                      disabled={idx === 0}
                      onClick={() =>
                        setTemplateDraft((prev) =>
                          prev
                            ? {
                                ...prev,
                                fields: reorderListItem(prev.fields, idx, idx - 1),
                              }
                            : prev
                        )
                      }
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="Descendre"
                      disabled={idx === templateDraft.fields.length - 1}
                      onClick={() =>
                        setTemplateDraft((prev) =>
                          prev
                            ? {
                                ...prev,
                                fields: reorderListItem(prev.fields, idx, idx + 1),
                              }
                            : prev
                        )
                      }
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="icon-btn danger"
                      aria-label="Supprimer la mesure"
                      onClick={() =>
                        setTemplateDraft((prev) =>
                          prev
                            ? {
                                ...prev,
                                fields: prev.fields.filter(
                                  (f) => f.key !== item.key
                                ),
                              }
                            : prev
                        )
                      }
                    >
                      ×
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <button
              type="button"
              className="btn s"
              style={{ margin: '4px 0 12px' }}
              onClick={() =>
                setTemplateDraft((prev) =>
                  prev
                    ? {
                        ...prev,
                        fields: [
                          ...prev.fields,
                          { key: nextTplKeyRef.current++, label: '' },
                        ],
                      }
                    : prev
                )
              }
            >
              + Ajouter une mesure
            </button>

            <button
              type="submit"
              className="btn"
              disabled={isBusy || isSubmitting}
            >
              Enregistrer le modèle
            </button>
          </form>
        ) : (
          <div>
            <div className="cat-tabs">
              {MEASURE_TEMPLATE_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`cat-tab${category === cat ? ' on' : ''}`}
                  onClick={() => setCategory(cat)}
                >
                  {MEASURE_CATEGORY_LABELS[cat]}
                </button>
              ))}
            </div>

            <button
              type="button"
              className="btn"
              style={{ marginBottom: '12px' }}
              onClick={() => openNewTemplateDraft(category, '', [''])}
            >
              + Créer un modèle personnalisé ({MEASURE_CATEGORY_LABELS[category]})
            </button>

            <h2>Mes modèles personnalisés</h2>
            {categoryCustomTemplates.length > 0 ? (
              categoryCustomTemplates.map((tpl) => (
                <div key={tpl.id} className="tpl-card">
                  <div className="tpl-card-head">
                    <b>{tpl.garment}</b>
                    <span className="tpl-badge">Perso</span>
                  </div>
                  <small style={{ display: 'block', marginBottom: '8px' }}>
                    {tpl.fields.join(' · ')}
                  </small>
                  <div className="tpl-actions" style={{ margin: 0 }}>
                    <button
                      type="button"
                      className="btn s"
                      onClick={() => {
                        applyTemplateToForm(tpl, `custom:${tpl.id}`);
                        setShowTemplatePicker(true);
                        setView('form');
                      }}
                    >
                      Utiliser
                    </button>
                    <button
                      type="button"
                      className="btn s"
                      onClick={() => openEditTemplateDraft(tpl)}
                    >
                      Modifier
                    </button>
                    <button
                      type="button"
                      className="btn d"
                      disabled={isBusy || isSubmitting}
                      onClick={() => void handleRemoveTemplate(tpl)}
                    >
                      Supprimer
                    </button>
                  </div>
                </div>
              ))
            ) : (
              <small style={{ display: 'block', marginBottom: '12px' }}>
                Aucun modèle personnalisé en {MEASURE_CATEGORY_LABELS[category]}.
              </small>
            )}

            <h2>Modèles prédéfinis (référence)</h2>
            {categoryPresets.map((preset) => (
              <div key={preset.presetId} className="tpl-card">
                <div className="tpl-card-head">
                  <b>{preset.garment}</b>
                  <small>Modèle de base</small>
                </div>
                <small style={{ display: 'block', marginBottom: '8px' }}>
                  {preset.fields.join(' · ')}
                </small>
                <div className="tpl-actions" style={{ margin: 0 }}>
                  <button
                    type="button"
                    className="btn s"
                    onClick={() => {
                      applyTemplateToForm(preset, `preset:${preset.presetId}`);
                      setShowTemplatePicker(true);
                      setView('form');
                    }}
                  >
                    Utiliser
                  </button>
                  <button
                    type="button"
                    className="btn s"
                    onClick={() => openCopyFromPreset(preset)}
                  >
                    Adapter (copie perso)
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </BottomSheet>
    );
  }

  return (
    <BottomSheet onClose={onClose} isBusy={isBusy || isSubmitting}>
      <div className="section-head">
        <h2 style={{ margin: 0 }}>
          {measure?.id ? 'Modifier le profil' : 'Nouveau profil de mesures'}
        </h2>
        <button
          type="button"
          className="link-btn"
          disabled={isBusy || isSubmitting}
          onClick={() => {
            setTemplateDraft(null);
            setView('templates');
          }}
        >
          Gérer les modèles
        </button>
      </div>

      {measure?.id && !showTemplatePicker && (
        <button
          type="button"
          className="btn s"
          style={{ marginBottom: '10px' }}
          onClick={() => setShowTemplatePicker(true)}
        >
          Charger un modèle prédéfini ou personnalisé
        </button>
      )}

      {showTemplatePicker && (
        <div>
          <label>1. Catégorie</label>
          <div className="cat-tabs">
            {MEASURE_TEMPLATE_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                className={`cat-tab${category === cat ? ' on' : ''}`}
                onClick={() => setCategory(cat)}
              >
                {MEASURE_CATEGORY_LABELS[cat]}
              </button>
            ))}
          </div>

          <label>2. Vêtement / Modèle</label>
          <div className="tpl-grid">
            {categoryCustomTemplates.map((tpl) => {
              const key = `custom:${tpl.id}`;
              return (
                <button
                  key={key}
                  type="button"
                  className={`tpl-chip${selectedTemplateKey === key ? ' on' : ''}`}
                  onClick={() => applyTemplateToForm(tpl, key)}
                >
                  <span>{tpl.garment}</span>
                  <span className="tpl-badge">Perso</span>
                </button>
              );
            })}
            {categoryPresets.map((preset) => {
              const key = `preset:${preset.presetId}`;
              return (
                <button
                  key={key}
                  type="button"
                  className={`tpl-chip${selectedTemplateKey === key ? ' on' : ''}`}
                  onClick={() => applyTemplateToForm(preset, key)}
                >
                  <span>{preset.garment}</span>
                </button>
              );
            })}
          </div>

          <div className="tpl-actions">
            {selectedPresetTemplate && (
              <button
                type="button"
                className="btn s"
                onClick={() => openCopyFromPreset(selectedPresetTemplate)}
              >
                Adapter ce modèle
              </button>
            )}
            {selectedCustomTemplate && (
              <button
                type="button"
                className="btn s"
                onClick={() => openEditTemplateDraft(selectedCustomTemplate)}
              >
                Modifier ce modèle
              </button>
            )}
            <button
              type="button"
              className="btn s"
              onClick={() => openNewTemplateDraft(category, '', [''])}
            >
              + Nouveau modèle perso
            </button>
          </div>
        </div>
      )}

      <form onSubmit={(e) => void handleSubmitMeasure(e)}>
        <label>Vêtement concerné</label>
        <input
          name="name"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          placeholder="Ex : robe, costume, boubou"
        />

        <label>Mesures en centimètres (cm)</label>
        <div id="fl" style={{ marginTop: '6px' }}>
          {rows.map((r, idx) => (
            <div key={r.key} className="measure-row">
              <div className="measure-row-top">
                <input
                  name="l"
                  placeholder="Nom de la mesure"
                  value={r.label}
                  onChange={(e) => updateRow(r.key, 'label', e.target.value)}
                />
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Monter la mesure"
                  disabled={idx === 0}
                  onClick={() => moveRow(idx, idx - 1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Descendre la mesure"
                  disabled={idx === rows.length - 1}
                  onClick={() => moveRow(idx, idx + 1)}
                >
                  ↓
                </button>
                <button
                  type="button"
                  className="icon-btn danger"
                  aria-label="Retirer"
                  onClick={() => removeRow(r.key)}
                >
                  ×
                </button>
              </div>
              <div className="cm-wrap">
                <input
                  name="v"
                  type="text"
                  inputMode="decimal"
                  placeholder="Valeur facultative"
                  aria-label={`${r.label || 'Mesure'} en centimètres`}
                  value={r.value}
                  onChange={(e) => updateRow(r.key, 'value', e.target.value)}
                />
                <span className="cm-unit">cm</span>
              </div>
            </div>
          ))}
        </div>

        <div className="tpl-actions" style={{ marginTop: '4px' }}>
          <button type="button" className="btn s" onClick={addRow}>
            + Ajouter une mesure
          </button>
          <button
            type="button"
            className="btn s"
            onClick={saveCurrentFormAsTemplate}
          >
            Sauver comme modèle
          </button>
        </div>

        <button type="submit" className="btn" disabled={isSubmitting || isBusy}>
          Enregistrer
        </button>

        {measure?.id != null && (
          <button
            type="button"
            className="btn d"
            style={{ marginTop: '8px' }}
            disabled={isSubmitting || isBusy}
            onClick={() => void onDelete(measure.id!, clientId)}
          >
            Supprimer ce profil
          </button>
        )}
      </form>
    </BottomSheet>
  );
}
