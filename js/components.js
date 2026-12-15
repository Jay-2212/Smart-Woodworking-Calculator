/**
 * ================================================================================
 * AMBICA WOODEN WORKS - SMART CFT CALCULATOR
 * UI COMPONENTS MODULE
 * ================================================================================
 * 
 * PURPOSE:
 * Contains all reusable React UI components for the calculator interface.
 * These components handle user input and display calculated values.
 * 
 * FILE LOCATION: js/components.js
 * 
 * DEPENDENCIES:
 * - React-compatible API from libs/react-simple.js (loaded locally by index.html)
 * - js/constants.js (must be loaded first)
 *   - Uses: Icons
 * - js/calculations.js (must be loaded first)
 *   - Uses: calculateLineCFT, getPurchasedFeet, getSizeDims, getEffectiveCrateDims
 * 
 * USED BY:
 * - js/app.js (main application renders these components)
 * 
 * EXPORTS (via window.AppComponents):
 * - NumberInput: Styled numeric input field
 * - CalculationRow: Row in the box components table
 * - SupportCard: Card for runner/support configuration
 * - BoxTypeSelector: Selector for box type (Simple/Bottom/Crate)
 * 
 * COMPONENT HIERARCHY:
 * App (js/app.js)
 * ├── BoxTypeSelector
 * │   └── (internal crate settings inputs)
 * ├── CalculationRow (multiple)
 * │   └── NumberInput (multiple)
 * ├── SupportCard (multiple)
 * │   └── NumberInput (multiple)
 * └── Extra Supports section
 *     └── NumberInput (multiple)
 * 
 * ================================================================================
 */

// ================================================================================
// DEPENDENCY CHECK
// ================================================================================

if (!window.AppConstants) {
    console.error('ERROR: js/constants.js must be loaded before js/components.js');
}

if (!window.AppCalculations) {
    console.error('ERROR: js/calculations.js must be loaded before js/components.js');
}

// Guard against multiple loads
if (!window.AppComponents) {

// Get needed functions and components from other modules
const { Icons } = window.AppConstants;
const { 
    calculateLineCFT, 
    getPurchasedFeet, 
    getSizeDims, 
    getEffectiveCrateDims 
} = window.AppCalculations;

// Named constant for CFT divisor (used in SupportCard)
const CUBIC_INCH_TO_CFT_DIVISOR = window.AppConstants.CUBIC_INCH_TO_CFT_DIVISOR;

// ================================================================================
// NUMBER INPUT COMPONENT
// ================================================================================

/**
 * NumberInput Component
 * 
 * A styled number input with step control.
 * Used throughout the app for dimension and quantity inputs.
 * 
 * STYLING:
 * - Monospace font for numeric alignment
 * - High contrast (white bg, black text/border)
 * - Amber focus ring for visibility
 * 
 * @param {object} props - Component props
 * @param {number|string} props.value - Current input value
 * @param {function} props.onChange - Callback when value changes
 * @param {string} props.className - Additional CSS classes
 * @param {number} props.step - Step increment (default: 0.125 for 1/8" precision)
 * 
 * USED IN:
 * - CalculationRow (Length, Width, Thickness, Qty inputs)
 * - SupportCard (Quantity input)
 * - Extra supports section (all inputs)
 */
const NumberInput = ({
    id,
    value,
    onChange,
    className = "",
    step = 0.125,
    inputLabel,
    invalid = false,
    min
}) => {
    const inputProps = {
        type: "number",
        id,
        value,
        onInput: (e) => {
            const val = e.target.value;
            onChange(val === '' ? '' : parseFloat(val));
        },
        step,
        'aria-invalid': invalid ? 'true' : 'false',
        className: `w-full bg-white border-2 border-slate-900 rounded-lg px-2 py-3 text-center font-mono font-black text-xl text-black focus:ring-4 focus:ring-amber-400 focus:border-amber-700 outline-none transition-all shadow-sm ${invalid ? 'input-invalid' : ''} ${className}`
    };

    if (inputLabel) inputProps['aria-label'] = inputLabel;
    if (invalid && id) inputProps['aria-describedby'] = `${id}-error`;
    if (min !== undefined) inputProps.min = min;

    return React.createElement('input', inputProps);
};

// ================================================================================
// CALCULATION ROW COMPONENT
// ================================================================================

/**
 * CalculationRow Component
 * 
 * Displays one row in the main calculation table.
 * Shows: Label, Length, Width, Thickness, Qty, and calculated CFT.
 * 
 * For crates, applies gap adjustments and shows the effective wood dimensions.
 * 
 * @param {object} props - Component props
 * @param {string} props.label - Row label (e.g., "Top & Bottom", "Sides", "Kara")
 * @param {object} props.data - {l, w, t, qty} - Dimension data
 * @param {function} props.onChange - Callback when a value changes (field, value)
 * @param {boolean} props.isCrate - Whether this is a crate type
 * @param {object} props.crateSettings - {plank, gap} - Crate configuration
 * @param {string} props.boxType - 'crateSimple' or 'crateBottom'
 * 
 * LAYOUT (12-column grid):
 * - Part label: 3 columns
 * - Length input: 2 columns
 * - Width input: 2 columns
 * - Thickness input: 2 columns
 * - Quantity input: 1 column
 * - CFT result: 2 columns
 * 
 * CONNECTED TO:
 * - js/calculations.js → getEffectiveCrateDims() for crate gap adjustments
 * - js/calculations.js → calculateLineCFT() for CFT calculation
 */
const CalculationRow = ({ label, data, onChange, isCrate, crateSettings, boxType, invalidFields = {} }) => {
    let effL = data.l || 0;
    let effW = data.w || 0;
    let note = null;
    const rowId = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

    // Apply crate gap adjustments if applicable
    if (isCrate) {
        let partName = '';
        if (label.includes('Sides')) partName = 'Sides';
        else if (label.includes('Kara')) partName = 'Kara';
        else if (label.includes('Top')) partName = 'Top';

        if (partName) {
            const res = getEffectiveCrateDims(partName, data.l, data.w, boxType, crateSettings);
            effL = res.l;
            effW = res.w;
            note = res.note;
        }
    }

    // Calculate CFT using effective dimensions
    const cft = calculateLineCFT(effL, effW, data.t || 0, data.qty || 0);
    const rowIncomplete = Object.values(invalidFields).some(Boolean);
    const fields = [
        { key: 'l', label: 'Length, inches', inputLabel: `${label} length, inches`, step: 0.125 },
        { key: 'w', label: 'Width, inches', inputLabel: `${label} width, inches`, step: 0.125 },
        { key: 't', label: 'Thickness, inches', inputLabel: `${label} thickness, inches`, step: 0.25 },
        { key: 'qty', label: 'Quantity', inputLabel: `${label} quantity`, step: 1, min: 0 }
    ];

    return React.createElement('div', {
        className: `calculation-row border-b-2 border-slate-300 py-4 last:border-0 ${isCrate && note ? 'bg-amber-100/50' : ''}`
    },
        // Part Label (with GAP indicator for crates)
        React.createElement('div', { className: "calculation-row__part" },
            React.createElement('div', { 
                className: "text-sm font-black text-black uppercase tracking-tight leading-tight" 
            }, label),
            isCrate && note && React.createElement('div', {
                className: "text-[10px] font-bold text-amber-800 uppercase tracking-wider bg-amber-200 inline-block px-1 rounded mt-1"
            }, "GAP ACTIVE")
        ),
        fields.map(field => {
            const inputId = `panel-${rowId}-${field.key}`;
            const error = invalidFields[field.key];
            const effectiveWood = field.key === 'l' && isCrate && note && note.includes("Length")
                ? `Wood: ${effL}`
                : field.key === 'w' && isCrate && note && (note.includes("Height") || note.includes("Width"))
                    ? `Wood: ${effW}`
                    : null;

            return React.createElement('div', {
                key: field.key,
                className: "calculation-row__field"
            },
                React.createElement('label', {
                    for: inputId,
                    className: "calculation-row__field-label text-xs text-black font-black uppercase mb-1 block"
                }, field.label),
                React.createElement(NumberInput, {
                    id: inputId,
                    value: data[field.key],
                    onChange: (v) => onChange(field.key, v),
                    step: field.step,
                    min: field.min,
                    inputLabel: field.inputLabel,
                    invalid: Boolean(error),
                    className: "text-lg py-2"
                }),
                error && React.createElement('span', {
                    id: `${inputId}-error`,
                    className: "field-error"
                }, error),
                effectiveWood && React.createElement('div', {
                    className: "calculation-row__wood-note"
                }, effectiveWood)
            );
        }),
        
        // CFT Result
        React.createElement('div', { 
            className: "calculation-row__result text-right font-mono font-black text-amber-800 text-lg",
            'aria-label': `${label} CFT`
        }, rowIncomplete ? '—' : cft.toFixed(2))
    );
};

// ================================================================================
// SUPPORT CARD COMPONENT
// ================================================================================

/**
 * SupportCard Component
 * 
 * Displays a card for one type of support runner.
 * Shows size selector, length, quantity controls, and calculated CFT.
 * 
 * FEATURES:
 * - Size dropdown (e.g., 3x1, 4x2)
 * - Auto-calculated length (based on box dimensions)
 * - Quantity +/- buttons and direct input
 * - "Purchase" value showing feet to buy (0.5 increments)
 * - CFT calculation for this support type
 * - Optional direction toggle (vertical/horizontal) with dimension display
 * 
 * @param {object} props - Component props
 * @param {string} props.label - Card title (e.g., "Bottom Supports")
 * @param {string[]} props.sizeOptions - Available size codes
 * @param {number} props.dimValue - Dimension value (length)
 * @param {object} props.settings - {size, dim, count} - Current settings
 * @param {function} props.onUpdate - Callback when settings change (field, value)
 * @param {string} props.colorClass - CSS class for card color
 * @param {string} props.configKey - Key for runner config ('bottomDir' or 'sideDir')
 * @param {object} props.runnerConfig - Current runner configuration
 * @param {function} props.onConfigChange - Callback for config changes
 * @param {string} props.fixedDir - If set, shows fixed direction instead of toggle
 * @param {number} props.widthDim - Dimension value for width-wise/vertical option
 * @param {number} props.lengthDim - Dimension value for horizontal option
 * 
 * CONNECTED TO:
 * - js/calculations.js → getSizeDims() for dimension lookup
 * - js/calculations.js → getPurchasedFeet() for purchase calculation
 */
const SupportCard = ({ 
    label, 
    sizeOptions, 
    dimValue, 
    settings, 
    onUpdate, 
    colorClass = "bg-white", 
    configKey, 
    runnerConfig, 
    onConfigChange, 
    fixedDir,
    widthDim,
    lengthDim,
    invalidCount = ''
}) => {
    // Get dimensions from size code and calculate CFT
    const sDims = getSizeDims(settings.size);
    const feet = getPurchasedFeet(settings.dim);
    const cft = ((feet * sDims.w * sDims.t) / CUBIC_INCH_TO_CFT_DIVISOR) * settings.count;
    const cardId = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    const sizeSelectId = `${cardId}-size`;
    const quantityInputId = `${cardId}-quantity`;
    const firstDirection = configKey === 'bottomDir' ? 'width' : 'vertical';
    const secondDirection = configKey === 'bottomDir' ? 'length' : 'horizontal';
    const firstDirectionLabel = configKey === 'bottomDir' ? 'Width-wise' : 'Vertical';
    const safeCount = Number.isFinite(Number(settings.count)) ? Number(settings.count) : 0;

    return React.createElement('div', {
        className: `rounded-xl shadow-[4px_4px_0px_0px_rgba(0,0,0,0.2)] border-2 border-slate-900 overflow-hidden ${colorClass}`
    },
        // Header with label and CFT
        React.createElement('div', {
            className: "p-3 border-b-2 border-slate-900 flex justify-between items-center bg-slate-200"
        },
            React.createElement('span', { 
                className: "text-sm font-black text-black uppercase tracking-wide" 
            }, label),
            React.createElement('span', { 
                className: "font-mono font-black text-xl text-amber-800" 
            }, 
                invalidCount ? '—' : cft.toFixed(2),
                React.createElement('span', { className: "text-xs text-black" }, " CFT")
            )
        ),
        
        // Card body
        React.createElement('div', { className: "p-4 space-y-4" },
            // Size and Length row
            React.createElement('div', { className: "grid grid-cols-2 gap-4" },
                // Size dropdown
                React.createElement('div', null,
                    React.createElement('label', { 
                        for: sizeSelectId,
                        className: "text-xs text-black font-black mb-1 uppercase block tracking-wider" 
                    }, "Size"),
                    React.createElement('select', {
                        id: sizeSelectId,
                        'aria-label': `${label} size`,
                        value: settings.size,
                        onChange: (e) => onUpdate('size', e.target.value),
                        className: "w-full bg-white border-2 border-slate-900 rounded-lg py-2 px-2 text-xl font-black text-black focus:ring-4 focus:ring-amber-400 outline-none appearance-none"
                    },
                        sizeOptions.map(s => React.createElement('option', { key: s, value: s }, s))
                    )
                ),
                // Length display (read-only)
                React.createElement('div', { role: 'group', 'aria-label': `${label} length` },
                    React.createElement('span', {
                        className: "text-xs text-black font-black mb-1 uppercase block tracking-wider" 
                    }, "Length"),
                    React.createElement('div', {
                        className: "w-full bg-slate-100 border-2 border-slate-400 rounded-lg py-2 px-2 text-xl font-black text-slate-600 text-center"
                    }, `${settings.dim}"`)
                )
            ),

            // Direction toggle (if configurable and not fixed)
            // Shows actual dimensions instead of labels for better clarity
            !fixedDir && configKey && React.createElement('div', {
                className: "flex gap-2"
            },
                // First option button (Width-wise or Vertical)
                React.createElement('button', {
                    type: 'button',
                    onClick: () => onConfigChange(configKey, firstDirection),
                    'aria-pressed': runnerConfig[configKey] === firstDirection ? 'true' : 'false',
                    'aria-label': `${label} direction: ${firstDirectionLabel}`,
                    className: `flex-1 py-2 px-3 text-sm font-black rounded-lg transition-all border-2 ${
                        runnerConfig[configKey] === firstDirection
                            ? 'bg-amber-500 border-amber-700 text-white shadow-md' 
                            : 'bg-slate-100 border-slate-300 text-slate-600 hover:bg-slate-200 hover:border-slate-400'
                    }`
                },
                    React.createElement('div', { className: "flex flex-col items-center" },
                        React.createElement('span', { className: "text-[10px] uppercase tracking-wide opacity-80" }, 
                            firstDirectionLabel
                        ),
                        React.createElement('span', { className: "text-lg font-black" }, 
                            widthDim ? `${widthDim}"` : (configKey === 'bottomDir' ? 'Width' : 'Vert')
                        )
                    )
                ),
                // Second option button (Horizontal)
                React.createElement('button', {
                    type: 'button',
                    onClick: () => onConfigChange(configKey, secondDirection),
                    'aria-pressed': runnerConfig[configKey] === secondDirection ? 'true' : 'false',
                    'aria-label': `${label} direction: Horizontal`,
                    className: `flex-1 py-2 px-3 text-sm font-black rounded-lg transition-all border-2 ${
                        runnerConfig[configKey] === secondDirection
                            ? 'bg-amber-500 border-amber-700 text-white shadow-md' 
                            : 'bg-slate-100 border-slate-300 text-slate-600 hover:bg-slate-200 hover:border-slate-400'
                    }`
                },
                    React.createElement('div', { className: "flex flex-col items-center" },
                        React.createElement('span', { className: "text-[10px] uppercase tracking-wide opacity-80" }, 
                            'Horizontal'
                        ),
                        React.createElement('span', { className: "text-lg font-black" }, 
                            lengthDim ? `${lengthDim}"` : 'Horiz'
                        )
                    )
                )
            ),
            
            // Fixed direction indicator
            fixedDir && React.createElement('div', {
                className: "text-[10px] text-center font-black uppercase text-slate-600 bg-slate-100 py-1 rounded border border-slate-200"
            }, `Fixed: ${fixedDir}`),

            // Quantity controls and Purchase display
            React.createElement('div', { className: "support-card__quantity-row" },
                // Quantity control section
                React.createElement('div', { className: "support-card__quantity" },
                    React.createElement('label', { 
                        for: quantityInputId,
                        className: "text-xs text-black font-black mb-1 uppercase block tracking-wider" 
                    }, "Quantity"),
                    React.createElement('div', { className: "support-card__quantity-controls" },
                        // Minus button
                        React.createElement('button', {
                            type: 'button',
                            onClick: () => onUpdate('count', Math.max(0, safeCount - 1)),
                            'aria-label': `Decrease quantity for ${label}`,
                            className: "bg-slate-200 w-12 h-12 flex items-center justify-center rounded-lg border-2 border-slate-900 font-bold hover:bg-slate-300 active:bg-slate-400 text-xl"
                        }, "-"),
                        // Number input
                        React.createElement(NumberInput, {
                            id: quantityInputId,
                            value: settings.count,
                            onChange: (v) => onUpdate('count', v),
                            step: 1,
                            min: 0,
                            inputLabel: `${label} quantity`,
                            invalid: Boolean(invalidCount),
                            className: "py-2 text-2xl font-black bg-white"
                        }),
                        // Plus button
                        React.createElement('button', {
                            type: 'button',
                            onClick: () => onUpdate('count', safeCount + 1),
                            'aria-label': `Increase quantity for ${label}`,
                            className: "bg-slate-200 w-12 h-12 flex items-center justify-center rounded-lg border-2 border-slate-900 font-bold hover:bg-slate-300 active:bg-slate-400 text-xl"
                        }, "+")
                    ),
                    invalidCount && React.createElement('span', {
                        id: `${quantityInputId}-error`,
                        className: "field-error"
                    }, invalidCount)
                ),
                // Purchase display (feet to buy)
                React.createElement('div', { className: "support-card__purchase", role: 'group', 'aria-label': `${label} purchase length` },
                    React.createElement('span', {
                        className: "text-xs text-black font-black mb-1 uppercase block text-right tracking-wider" 
                    }, "Purchase"),
                    React.createElement('div', {
                        className: "bg-amber-100 border-2 border-amber-800 rounded-lg py-2 px-2 text-right"
                    },
                        React.createElement('span', { 
                            className: "text-2xl font-black text-amber-900" 
                        }, feet.toFixed(1)),
                        React.createElement('span', { 
                            className: "text-xs text-black ml-1 font-bold" 
                        }, "ft")
                    )
                )
            )
        )
    );
};

// ================================================================================
// BOX TYPE SELECTOR COMPONENT
// ================================================================================

/**
 * BoxTypeSelector Component
 * 
 * Allows user to select box type: Simple, Bottom, or Crate.
 * For crates, shows additional configuration for plank width and gap size.
 * 
 * BOX TYPES:
 * - Simple: Standard box, panels sit on top of base
 * - Bottom: Heavy-duty, runners integrated into bottom structure
 * - Crate: Ventilated, with configurable gaps between planks
 * 
 * CRATE SUB-TYPES:
 * - Simple Crate: Crate with simple construction
 * - Bottom Crate: Crate with bottom-type construction
 * 
 * @param {object} props - Component props
 * @param {string} props.type - Current box type
 * @param {function} props.setType - Callback to change box type
 * @param {string} props.subType - Current crate sub-type
 * @param {function} props.setSubType - Callback to change crate sub-type
 * @param {object} props.crateSettings - {plank, gap} configuration
 * @param {function} props.setCrateSettings - Callback to change crate settings
 * 
 * CONNECTED TO:
 * - js/app.js → State management for box type
 * - js/calculations.js → getEffectiveCrateDims() uses crateSettings
 */
const BoxTypeSelector = ({ type, setType, subType, setSubType, crateSettings, setCrateSettings }) => {
    return React.createElement('div', {
        className: "bg-white p-4 rounded-xl shadow-[4px_4px_0px_0px_rgba(0,0,0,0.2)] border-2 border-black mb-6"
    },
        React.createElement('fieldset', { className: "box-type-selector__fieldset" },
            React.createElement('legend', {
                className: "text-sm text-black font-black uppercase tracking-wide block mb-3 border-b-2 border-slate-100 pb-2"
            }, "Select Box Type"),

            // Box type buttons
            React.createElement('div', { className: "grid grid-cols-3 gap-3" },
                ['simple', 'bottom', 'crate'].map(t =>
                    React.createElement('button', {
                        key: t,
                        type: 'button',
                        onClick: () => setType(t),
                        'aria-pressed': type === t ? 'true' : 'false',
                        className: `py-4 px-2 rounded-xl text-base font-black uppercase tracking-wider transition-all border-2 ${
                            type === t
                                ? 'bg-amber-600 border-black text-white shadow-inner transform scale-105'
                                : 'bg-white border-slate-300 text-slate-900 hover:border-black hover:bg-slate-100'
                        }`
                    }, t)
                )
            )
        ),

        // Crate-specific configuration (shown only when crate is selected)
        type === 'crate' && React.createElement('fieldset', {
            className: "box-type-selector__fieldset mt-4 pt-4 border-t-2 border-slate-200 animate-fade-in bg-amber-50 -mx-4 px-4 pb-4 rounded-b-lg"
        },
            React.createElement('legend', {
                className: "text-xs text-amber-900 font-black uppercase mb-2 block"
            }, "Crate Configuration"),
            
            // Crate sub-type buttons
            React.createElement('div', { className: "grid grid-cols-2 gap-3 mb-4" },
                React.createElement('button', {
                    type: 'button',
                    onClick: () => setSubType('simple'),
                    'aria-pressed': subType === 'simple' ? 'true' : 'false',
                    className: `py-3 text-sm font-black uppercase rounded-lg border-2 shadow-sm ${
                        subType === 'simple' ? 'bg-blue-600 border-black text-white' : 'bg-white border-slate-400 text-slate-800'
                    }`
                }, "Simple Crate"),
                React.createElement('button', {
                    type: 'button',
                    onClick: () => setSubType('bottom'),
                    'aria-pressed': subType === 'bottom' ? 'true' : 'false',
                    className: `py-3 text-sm font-black uppercase rounded-lg border-2 shadow-sm ${
                        subType === 'bottom' ? 'bg-blue-600 border-black text-white' : 'bg-white border-slate-400 text-slate-800'
                    }`
                }, "Bottom Crate")
            ),

            // Plank and Gap settings deliberately retain their existing crate behavior.
            React.createElement('div', {
                className: "grid grid-cols-2 gap-4 bg-white p-4 rounded-xl border-2 border-amber-200 shadow-sm"
            },
                // Plank Width input
                React.createElement('div', null,
                    React.createElement('label', {
                        for: 'crate-plank-width',
                        className: "text-[11px] text-amber-900 font-black uppercase block mb-1"
                    }, "Plank Width (Inch)"),
                    React.createElement('div', {
                        className: "flex items-center bg-white border-2 border-amber-300 rounded-lg overflow-hidden"
                    },
                        React.createElement('input', {
                            id: 'crate-plank-width',
                            'aria-label': 'Crate plank width, inches',
                            type: "number",
                            value: crateSettings.plank,
                            onChange: (e) => setCrateSettings({ 
                                ...crateSettings, 
                                plank: parseFloat(e.target.value) || 0 
                            }),
                            className: "w-full py-2 text-center font-black text-xl text-black outline-none"
                        })
                    )
                ),
                // Gap Size input
                React.createElement('div', null,
                    React.createElement('label', {
                        for: 'crate-gap-size',
                        className: "text-[11px] text-amber-900 font-black uppercase block mb-1"
                    }, "Gap Size (Inch)"),
                    React.createElement('div', {
                        className: "flex items-center bg-white border-2 border-amber-300 rounded-lg overflow-hidden"
                    },
                        React.createElement('input', {
                            id: 'crate-gap-size',
                            'aria-label': 'Crate gap size, inches',
                            type: "number",
                            value: crateSettings.gap,
                            onChange: (e) => setCrateSettings({ 
                                ...crateSettings, 
                                gap: parseFloat(e.target.value) || 0 
                            }),
                            className: "w-full py-2 text-center font-black text-xl text-black outline-none"
                        })
                    )
                )
            )
        )
    );
};

// ================================================================================
// EXPORTS
// Make components available globally for other modules
// ================================================================================

window.AppComponents = {
    NumberInput,
    CalculationRow,
    SupportCard,
    BoxTypeSelector
};

} // End guard
