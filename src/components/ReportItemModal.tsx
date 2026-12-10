import React, { useRef, useState } from 'react';
import { Camera, Loader2, MapPin, ShieldCheck, Upload, Wand2, X } from 'lucide-react';
import {
  FIELD_LIMITS,
  ITEM_CATEGORIES,
  PRESET_LOCATIONS,
  type ItemCategory,
  type ItemType,
  type LostFoundItem,
} from '../types/lostFound';
import { analyzeItemWithAI, uploadItemImage } from '../lib/api';

interface ReportItemModalProps {
  isOpen: boolean;
  defaultType?: ItemType;
  onClose: () => void;
  onSubmit: (
    data: {
      type: ItemType;
      title: string;
      category: ItemCategory;
      description: string;
      locationName: string;
      locationZone: string;
      lat: number;
      lng: number;
      occurredAt: string;
      imageUrl: string;
      brand: string;
      primaryColor: string;
      material: string;
      distinguishingMarks: string;
      condition: string;
      privateClues?: string;
    },
    autoScan: boolean
  ) => Promise<LostFoundItem | void>;
}

function toLocalDateTimeInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

async function compressImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read selected image.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.onload = () => {
        const maxDim = 1024;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function ReportItemModal({
  isOpen,
  defaultType = 'lost',
  onClose,
  onSubmit,
}: ReportItemModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [type, setType] = useState<ItemType>(defaultType);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<ItemCategory>('Electronics');
  const [description, setDescription] = useState('');
  const [presetId, setPresetId] = useState(PRESET_LOCATIONS[0].id);
  const [customLocation, setCustomLocation] = useState('');
  const [occurredAtLocal, setOccurredAtLocal] = useState(() => toLocalDateTimeInput(new Date()));
  const [brand, setBrand] = useState('');
  const [primaryColor, setPrimaryColor] = useState('');
  const [material, setMaterial] = useState('');
  const [distinguishingMarks, setDistinguishingMarks] = useState('');
  const [condition, setCondition] = useState('Good');
  const [privateClues, setPrivateClues] = useState('');
  const [suggestedClues, setSuggestedClues] = useState<string[]>([]);
  const [previewDataUrl, setPreviewDataUrl] = useState('');
  const [uploadedImageUrl, setUploadedImageUrl] = useState('');
  const [autoScan, setAutoScan] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  if (!isOpen) return null;

  const selectedPreset =
    PRESET_LOCATIONS.find((loc) => loc.id === presetId) || PRESET_LOCATIONS[0];

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setError('');
    try {
      const compressed = await compressImageFile(file);
      setPreviewDataUrl(compressed);
      setUploadedImageUrl('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to process image.');
    }
  };

  const handleAIAnalyze = async () => {
    if (!previewDataUrl && !description.trim() && !title.trim()) {
      setError('Upload a photo or enter a brief description first so AI can extract details.');
      return;
    }
    setError('');
    setAnalyzing(true);
    try {
      const analysis = await analyzeItemWithAI({
        imageDataUrl: previewDataUrl || undefined,
        imageUrl: uploadedImageUrl || undefined,
        notes: [title, description].filter(Boolean).join('. '),
        type,
      });
      if (analysis.title) setTitle(analysis.title.slice(0, FIELD_LIMITS.title));
      if (analysis.category) setCategory(analysis.category);
      if (analysis.description) setDescription(analysis.description.slice(0, FIELD_LIMITS.description));
      if (analysis.brand) setBrand(analysis.brand.slice(0, FIELD_LIMITS.brand));
      if (analysis.primaryColor) setPrimaryColor(analysis.primaryColor.slice(0, FIELD_LIMITS.primaryColor));
      if (analysis.material) setMaterial(analysis.material.slice(0, FIELD_LIMITS.material));
      if (analysis.distinguishingMarks) {
        setDistinguishingMarks(analysis.distinguishingMarks.slice(0, FIELD_LIMITS.distinguishingMarks));
      }
      if (analysis.condition) setCondition(analysis.condition.slice(0, FIELD_LIMITS.condition));
      if (Array.isArray(analysis.suggestedPrivateClues)) {
        setSuggestedClues(analysis.suggestedPrivateClues);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI intake analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (title.trim().length < 2) {
      setError('Enter a clear item title (at least 2 characters).');
      return;
    }
    if (description.trim().length < 5) {
      setError('Provide a short description so the matching agent can evaluate candidates.');
      return;
    }

    setSubmitting(true);
    try {
      let finalImageUrl = uploadedImageUrl;
      if (previewDataUrl && !finalImageUrl) {
        finalImageUrl = await uploadItemImage(previewDataUrl);
        setUploadedImageUrl(finalImageUrl);
      }

      const finalLocationName =
        presetId === 'custom' ? customLocation.trim() || 'Unspecified Location' : selectedPreset.name;
      const finalZone = presetId === 'custom' ? 'Custom Area' : selectedPreset.zone;
      const parsedTime = Date.parse(occurredAtLocal);
      const isoTime = Number.isNaN(parsedTime) ? new Date().toISOString() : new Date(parsedTime).toISOString();

      await onSubmit(
        {
          type,
          title: title.trim(),
          category,
          description: description.trim(),
          locationName: finalLocationName,
          locationZone: finalZone,
          lat: selectedPreset.lat,
          lng: selectedPreset.lng,
          occurredAt: isoTime,
          imageUrl: finalImageUrl,
          brand: brand.trim() || 'Unknown',
          primaryColor: primaryColor.trim() || 'Unspecified',
          material: material.trim() || 'Unspecified',
          distinguishingMarks: distinguishingMarks.trim(),
          condition: condition.trim() || 'Good',
          privateClues: type === 'found' ? privateClues.trim() : '',
        },
        autoScan
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit report.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-modal-title"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden my-auto">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div>
            <h2 id="report-modal-title" className="font-display text-lg font-semibold text-slate-900">
              Log a Lost or Found Item
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Attach a photo to extract visual attributes automatically and scan for matches.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleFormSubmit} className="overflow-y-auto p-6 space-y-6">
          {/* Report Type Segmented Control */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setType('lost')}
                className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  type === 'lost'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                I Lost an Item
              </button>
              <button
                type="button"
                onClick={() => setType('found')}
                className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  type === 'found'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                I Found an Item
              </button>
            </div>

            <button
              type="button"
              onClick={handleAIAnalyze}
              disabled={analyzing}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              {analyzing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
              {analyzing ? 'Analyzing photo...' : 'Auto-fill from photo'}
            </button>
          </div>

          {error && (
            <div className="p-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">
              {error}
            </div>
          )}

          {/* Photo Upload + Primary Fields */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
            <div className="md:col-span-5">
              <label className="block text-xs font-medium text-slate-700 mb-2">
                Item photograph
              </label>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleFileChange}
                className="hidden"
              />
              <div
                onClick={() => fileInputRef.current?.click()}
                className="group relative border border-dashed border-slate-300 hover:border-blue-500 rounded-lg aspect-[4/3] bg-slate-50 flex flex-col items-center justify-center cursor-pointer overflow-hidden transition-colors"
              >
                {previewDataUrl ? (
                  <>
                    <img
                      src={previewDataUrl}
                      alt="Uploaded item preview"
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-x-0 bottom-0 bg-slate-900/70 text-white text-xs py-1.5 px-3 flex items-center justify-center gap-1.5 opacity-0 group-hover:opacity-100 transition-opacity">
                      <Camera className="w-3.5 h-3.5" />
                      Replace photo
                    </div>
                  </>
                ) : (
                  <div className="text-center p-4">
                    <Upload className="w-6 h-6 text-slate-400 mx-auto mb-2" />
                    <p className="text-xs font-medium text-slate-700">Click to upload photo</p>
                    <p className="text-[11px] text-slate-500 mt-1">JPG, PNG, or WebP up to 5 MB</p>
                  </div>
                )}
              </div>
              <p className="text-[11px] text-slate-500 mt-2 leading-relaxed">
                Photos let the matching agent compare textures, wear patterns, and hardware across reports.
              </p>
            </div>

            <div className="md:col-span-7 space-y-4">
              <div>
                <label htmlFor="item-title" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Item title
                </label>
                <input
                  id="item-title"
                  type="text"
                  required
                  maxLength={FIELD_LIMITS.title}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={
                    type === 'lost'
                      ? 'e.g., Charcoal Waxed Canvas Commuter Backpack'
                      : 'e.g., Silver Wireless Headphones in Fabric Case'
                  }
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="item-category" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Category
                  </label>
                  <select
                    id="item-category"
                    value={category}
                    onChange={(e) => setCategory(e.target.value as ItemCategory)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  >
                    {ITEM_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="item-time" className="block text-xs font-medium text-slate-700 mb-1.5">
                    {type === 'lost' ? 'Approximate time lost' : 'Time found'}
                  </label>
                  <input
                    id="item-time"
                    type="datetime-local"
                    required
                    value={occurredAtLocal}
                    onChange={(e) => setOccurredAtLocal(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="item-desc" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Description
                </label>
                <textarea
                  id="item-desc"
                  required
                  rows={3}
                  maxLength={FIELD_LIMITS.description}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe size, contents, accessories, or where it was last seen..."
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
            </div>
          </div>

          {/* Location & Spatial Details */}
          <div className="pt-4 border-t border-slate-200 space-y-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
              <MapPin className="w-3.5 h-3.5 text-slate-500" />
              Location and structured attributes
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="item-location" className="block text-xs font-medium text-slate-700 mb-1.5">
                  {type === 'lost' ? 'Location last seen' : 'Location found / turned in'}
                </label>
                <select
                  id="item-location"
                  value={presetId}
                  onChange={(e) => setPresetId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                >
                  {PRESET_LOCATIONS.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.name}
                    </option>
                  ))}
                  <option value="custom">Other / Custom location...</option>
                </select>
              </div>

              {presetId === 'custom' ? (
                <div>
                  <label htmlFor="custom-location" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Custom location name
                  </label>
                  <input
                    id="custom-location"
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.locationName}
                    value={customLocation}
                    onChange={(e) => setCustomLocation(e.target.value)}
                    placeholder="e.g., Ferry Building · South Pier Bench"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
              ) : (
                <div className="flex flex-col justify-end pb-1">
                  <span className="text-xs text-slate-500">
                    Zone: <span className="text-slate-800 font-medium">{selectedPreset.zone}</span>
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-slate-400 mt-0.5">
                    {selectedPreset.lat.toFixed(4)}, {selectedPreset.lng.toFixed(4)}
                  </span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label htmlFor="item-color" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Primary color
                </label>
                <input
                  id="item-color"
                  type="text"
                  maxLength={FIELD_LIMITS.primaryColor}
                  value={primaryColor}
                  onChange={(e) => setPrimaryColor(e.target.value)}
                  placeholder="e.g., Charcoal & Tan"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
              <div>
                <label htmlFor="item-brand" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Brand / Make
                </label>
                <input
                  id="item-brand"
                  type="text"
                  maxLength={FIELD_LIMITS.brand}
                  value={brand}
                  onChange={(e) => setBrand(e.target.value)}
                  placeholder="e.g., Unknown"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
              <div>
                <label htmlFor="item-material" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Material
                </label>
                <input
                  id="item-material"
                  type="text"
                  maxLength={FIELD_LIMITS.material}
                  value={material}
                  onChange={(e) => setMaterial(e.target.value)}
                  placeholder="e.g., Waxed canvas"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="sm:col-span-2">
                <label htmlFor="item-marks" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Distinguishing marks or wear
                </label>
                <input
                  id="item-marks"
                  type="text"
                  maxLength={FIELD_LIMITS.distinguishingMarks}
                  value={distinguishingMarks}
                  onChange={(e) => setDistinguishingMarks(e.target.value)}
                  placeholder="e.g., Brass buckles, scuff near left corner, woven tag"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
              <div>
                <label htmlFor="item-condition" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Condition
                </label>
                <input
                  id="item-condition"
                  type="text"
                  maxLength={FIELD_LIMITS.condition}
                  value={condition}
                  onChange={(e) => setCondition(e.target.value)}
                  placeholder="e.g., Gently used"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
            </div>
          </div>

          {/* Private Ownership Verification Clues (Found Items Only) */}
          {type === 'found' && (
            <div className="pt-4 border-t border-slate-200 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <ShieldCheck className="w-4 h-4 text-emerald-700" />
                Private verification clues (hidden from public catalog)
              </div>
              <p className="text-xs text-slate-500">
                Record details only the true owner would know (contents inside a pocket, engraving, lockscreen, or serial digits). Stored privately for AI ownership adjudication.
              </p>
              <textarea
                rows={2}
                maxLength={FIELD_LIMITS.privateClues}
                value={privateClues}
                onChange={(e) => setPrivateClues(e.target.value)}
                placeholder="e.g., Blue notebook with black gel pen inside front pocket; caseback engraved Nov 2021..."
                className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
              {suggestedClues.length > 0 && (
                <div className="text-xs text-slate-600 space-y-1">
                  <span className="font-medium text-slate-700">Suggested checks to note:</span>
                  <ul className="list-disc pl-4 space-y-0.5 text-slate-500">
                    {suggestedClues.map((clue, idx) => (
                      <li key={idx}>{clue}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* Footer Controls */}
          <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoScan}
                onChange={(e) => setAutoScan(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
              Run autonomous AI match scan immediately after posting
            </label>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-2 px-5 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {submitting
                  ? autoScan
                    ? 'Saving & scanning...'
                    : 'Saving report...'
                  : type === 'lost'
                    ? 'Submit Lost Report'
                    : 'Submit Found Report'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
